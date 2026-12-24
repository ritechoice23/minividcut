// The transcript in Clips: the Words lane, listening to the video for missing words, editing
// clips through their transcript, and transcribing files for Edits.
import { Channel, invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { CaptionProgress } from '../CaptionEditor'
import { captionsForKept, captionSlice, DEFAULT_CAPTION_STYLE, type CaptionCue } from '../captions'
import { clipSegments, keptParts, withSegments, type Range } from '../clip'
import type { FolderTarget } from '../FolderProject'
import { replaceInCues, type FindOptions } from '../replace-words'
import { missingTranscriptRanges } from '../moments'
import { findCuts } from '../tighten'
import { setClips, setDraftCaptions, setKeptRanges, setRange, setReviewIndex } from './editor-shared'
import { listenToVideo as listenToVideoFor } from './listen'
import { importLock, selectDuration, setSourceHasNoAudio, sourceRequest, useSession, videoElement } from './session-store'
import { setClipPreview, setEditStatus, setNotice, useUi } from './ui-store'
import { exportLock, selectBusy, useExportState } from './export-store'
import { listenJob, momentCache, setListening, setListeningCanceling, setTranscriptRevision, useSpeech } from './speech-store'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useApp } from '../app-store'
import { recordEdit } from './edit-actions'
import { useDisabled, useOutputFormat, useOutputFraming, useOutputPosition, useTimelineScale } from './derived'
import { seek, sequenceNow, stopSequence } from './playback-actions'
import { closeClipPreview } from './timeline-actions'
import { cancelSpeech, withSpeech } from './speech-queue'
import { captionJob, refreshCaptionModel, useCaptionsRunning, useCurrentCaptions } from './caption-store'
import { musicPlayer, useCanMixPreview } from './music-store'
import { registerClipActions } from './action-registry'

export type ClipTranscriptContext = {
  folderTarget: FolderTarget | null
  transcript: CaptionCue[]
}

export function useClipTranscript(context: ClipTranscriptContext) {
  const { folderTarget, transcript } = context
  const canMixPreview = useCanMixPreview()
  const captionsRunning = useCaptionsRunning()
  const currentCaptions = useCurrentCaptions()
  const { toSource, joined, compact } = useTimelineScale()
  const disabled = useDisabled()
  const format = useOutputFormat()
  const framing = useOutputFraming()
  const position = useOutputPosition()
  const preferences = useApp(state => state.preferences)
  const settingsOpen = useApp(state => state.settingsOpen)
  const recordingNow = useApp(state => state.recordingNow)
  const clips = useClipDocument(state => state.clips)
  const keptRanges = useClipDocument(state => state.keptRanges)
  const selectedClip = useClipDocument(selectSelectedClip)
  const transcriptRevision = useSpeech(state => state.transcriptRevision)
  const busy = useExportState(selectBusy)
  const panel = useUi(state => state.panel)
  const muted = useUi(state => state.muted)
  const source = useSession(state => state.source)
  const previewPath = useSession(state => state.previewPath)
  const loading = useSession(state => state.loading)
  const sourceHasNoAudio = useSession(state => state.sourceHasNoAudio)
  const duration = useSession(selectDuration)
  const video = videoElement
  const timelineCues = useMemo(() => compact
    ? captionsForKept({ cues: transcript, style: DEFAULT_CAPTION_STYLE }, joined)?.cues ?? []
    : transcript, [compact, transcript, joined])
  const seekTimeline = useCallback((time: number) => seek(toSource(time)), [seek, toSource])
  const canTighten = useMemo(() => Boolean(transcript.length && clips.some(clip =>
    clipSegments(clip).some(segment => findCuts(transcript, segment).length))), [clips, transcript])

  const transcriptSegments = useMemo(() => selectedClip ? keptParts(selectedClip, keptRanges, duration) : keptRanges,
    [selectedClip, keptRanges, duration])
  const transcriptLocked = disabled || busy || captionsRunning
  const unheard = useMemo(() => panel === 'transcript' && source ? missingTranscriptRanges({ start: 0, end: source.duration }, [
    ...transcript, ...(momentCache.current.revision === sourceRequest.current ? momentCache.current.batches.map(batch => batch.range) : []),
  ]).length > 0 : false, [panel, source, transcript, transcriptRevision])
  const previewTranscriptCut = (segments: Range[]) => {
    if (!source || transcriptLocked || !canMixPreview || !segments.length) return
    video.current?.pause()
    musicPlayer.current?.pause()
    setClipPreview(null)
    setNotice('')
    void sequenceNow().play({ path: previewPath, range: { start: segments[0].start, end: segments[segments.length - 1].end },
      segments, captions: currentCaptions, music: null, musicPath: '', muted, bookends: {}, options: { format, framing, position },
      onEnded: () => stopSequence() })
  }
  const applyTranscriptEdit = (segments: Range[]) => {
    if (transcriptLocked || exportLock.current || importLock.current || captionJob.current || !segments.length) return
    const nextClip = selectedClip && withSegments(selectedClip, segments, duration)
    if (selectedClip && !nextClip) return
    recordEdit()
    closeClipPreview()
    video.current?.pause()
    const bounds = { start: segments[0].start, end: segments[segments.length - 1].end }
    if (nextClip) {
      setClips(items => items.map(clip => clip.id === nextClip.id ? {
        ...nextClip, transcriptEdited: true, captions: captionSlice(nextClip.captions, bounds),
      } : clip))
    } else {
      setKeptRanges(segments)
      setReviewIndex(null)
    }
    setRange(bounds)
    seek(bounds.start, false)
    setNotice('')
    setEditStatus('Transcript edit applied. Undo brings back the removed footage.')
  }

  /** Corrects words in everything that shows them: what was heard, and the captions of every clip. */
  const replaceTranscriptWords = (find: string, text: string, options: FindOptions, at?: number) => {
    if (transcriptLocked || exportLock.current || importLock.current || captionJob.current) return 0
    const count = replaceInCues(transcript, find, text, { ...options, at }).count
    if (!count) return 0
    recordEdit(false, true)
    const write = <T extends { cues: CaptionCue[] }>(track: T): T => {
      const done = replaceInCues(track.cues, find, text, { ...options, at })
      return done.count ? { ...track, cues: done.cues } : track
    }
    setClips(items => items.map(clip => clip.captions ? { ...clip, captions: write(clip.captions) } : clip))
    setDraftCaptions(tracks => Object.fromEntries(Object.entries(tracks).map(([key, track]) => [key, track && write(track)])))
    if (momentCache.current.revision === sourceRequest.current) {
      momentCache.current = { ...momentCache.current, batches: momentCache.current.batches.map(write), matches: new Map() }
      setTranscriptRevision(revision => revision + 1)
    }
    setEditStatus(text ? `Replaced “${find.trim()}” with “${text}” in ${count} place${count === 1 ? '' : 's'}.` : `Took “${find.trim()}” out of the captions in ${count} place${count === 1 ? '' : 's'}.`)
    return count
  }

  // Listen to the parts of the video without a transcript so the Words lane
  // can show what is said everywhere. Reuses the clip search transcript cache.
  // `auto` is the background run that starts when a video opens: it never shows a download
  // prompt more than once per session and never interrupts with a dialog for a model that is ready.
  const autoListenAsked = useRef(false)
  const listenToVideo = (auto = false) => listenToVideoFor({
    source, sourceRequest, importLock, listenJob, momentCache, transcript, autoListenAsked, refreshCaptionModel, withSpeech,
    setNotice, setListening, setListeningCanceling, setSourceHasNoAudio, setTranscriptRevision,
  }, auto)

  const cancelListening = () => {
    const job = listenJob.current
    if (!job || job.canceled) return
    job.canceled = true
    setListeningCanceling(true)
    cancelSpeech('listen')
  }

  // A stable handle on the latest listenToVideo, so the memoized Words lane is
  // not re-rendered just because this component rebuilt its closure.
  const listenToVideoRef = useRef(listenToVideo)
  listenToVideoRef.current = listenToVideo
  const listenToVideoStable = useCallback(() => void listenToVideoRef.current(), [])

  // The Edits tab transcribes any file it holds, one at a time with the other speech work.
  const transcribeMedia = useCallback(async (file: { path: string; duration: number }, onProgress: (fraction: number) => void, job: { canceled: boolean }) => {
    const model = await refreshCaptionModel()
    if (!model.installed && !await confirm(
      `Download the ${Math.round(model.bytes / 1_000_000)} MB speech model to transcribe this file? It downloads once and runs on this PC.`,
      { title: 'Download the speech model?', okLabel: 'Download & transcribe', cancelLabel: 'Not now' })) return null
    const progress = new Channel<CaptionProgress>()
    progress.onmessage = update => { if (!job.canceled && update.stage === 'transcribing') onProgress(update.fraction) }
    const cues = await withSpeech('edits', () => job.canceled ? Promise.resolve([] as CaptionCue[])
      : invoke<CaptionCue[]>('generate_captions', { request: { path: file.path, range: { start: 0, end: file.duration }, duration: file.duration, allowDownload: true }, progress }))
    void refreshCaptionModel().catch(() => {})
    return cues
  }, [refreshCaptionModel, withSpeech])

  // Transcribe each video once, in the background, as soon as it opens. A video still
  // downloading waits for its complete footage; canceling stops it for that video.
  const autoListened = useRef(new Set<number>())
  useEffect(() => {
    if (folderTarget || !preferences.autoTranscribe || !source || source.partial || settingsOpen || loading || busy || recordingNow ||
      sourceHasNoAudio || listenJob.current || importLock.current || exportLock.current) return
    const revision = sourceRequest.current
    if (autoListened.current.has(revision)) return
    autoListened.current.add(revision)
    void listenToVideoRef.current(true)
  })
  registerClipActions({
    applyTranscriptEdit, listenToVideo, listenToVideoStable, previewTranscriptCut, replaceTranscriptWords, seekTimeline, transcribeMedia
  })
  return {
    timelineCues, seekTimeline, canTighten, transcriptSegments, transcriptLocked, unheard, previewTranscriptCut,
    applyTranscriptEdit, replaceTranscriptWords, listenToVideo, cancelListening, listenToVideoStable, transcribeMedia,
  }
}
