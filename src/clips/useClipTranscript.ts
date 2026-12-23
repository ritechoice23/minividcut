// The transcript in Clips: the Words lane, listening to the video for missing words, editing
// clips through their transcript, and transcribing files for Edits.
import { Channel, invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import {
  useCallback, useEffect, useMemo, useRef, type Dispatch, type JSXElementConstructor, type ReactElement, type RefObject,
  type SetStateAction,
} from 'react'
import type { CaptionModel, CaptionProgress } from '../CaptionEditor'
import { captionsForKept, captionSlice, DEFAULT_CAPTION_STYLE, type CaptionCue, type CaptionTrack } from '../captions'
import { clipSegments, keptParts, withSegments, type Clip, type Range } from '../clip'
import type { VideoInfo } from '../clip-draft'
import type { FolderTarget } from '../FolderProject'
import type { FramePosition, Framing } from '../framing'
import { missingTranscriptRanges } from '../moments'
import type { Format, Preferences } from '../preferences'
import type { Sequence, SequenceController, useSequenceCompositor } from '../sequence-compositor'
import { findCuts } from '../tighten'
import type { CaptionJob } from './caption-job'
import { setClips, setKeptRanges, setRange, setReviewIndex } from './editor-shared'
import { listenToVideo as listenToVideoFor, type ListenJob } from './listen'
import type { MomentCache } from './moment-search'

export type ClipTranscriptContext = {
  busy: boolean
  cancelSpeech: (owner: string) => void
  canMixPreview: boolean
  captionJob: RefObject<CaptionJob | null>
  captionsRunning: boolean
  clips: Clip[]
  closeClipPreview: () => void
  compact: boolean
  currentCaptions: CaptionTrack | undefined
  disabled: boolean
  duration: number
  exportLock: RefObject<boolean>
  folderTarget: FolderTarget | null
  format: Format
  framing: Framing
  importLock: RefObject<boolean>
  joined: Range[]
  keptRanges: Range[]
  listenJob: RefObject<ListenJob | null>
  loading: boolean
  momentCache: RefObject<MomentCache>
  musicPlayer: RefObject<HTMLAudioElement | null>
  muted: boolean
  panel: "frame" | "captions" | "design" | "music" | "bookends" | "color" | "videos" | "transcript"
  position: FramePosition
  preferences: Preferences
  previewPath: string
  recordEdit: (includeFrame?: boolean) => void
  recordingNow: boolean
  refreshCaptionModel: () => Promise<CaptionModel>
  seek: (position: number, keepSequence?: boolean) => void
  selectedClip: Clip | undefined
  sequence: ReturnType<typeof useSequenceCompositor>
  setClipPreview: Dispatch<SetStateAction<{ id: number; remaining: number[]; } | null>>
  setEditStatus: Dispatch<SetStateAction<string>>
  setListening: Dispatch<SetStateAction<number | null>>
  setListeningCanceling: Dispatch<SetStateAction<boolean>>
  setNotice: Dispatch<SetStateAction<string>>
  setSourceHasNoAudio: Dispatch<SetStateAction<boolean>>
  settingsOpen: boolean
  setTranscriptRevision: Dispatch<SetStateAction<number>>
  source: VideoInfo | null
  sourceHasNoAudio: boolean
  sourceRequest: RefObject<number>
  stopSequence: () => void
  toSource: (time: number) => number
  transcript: CaptionCue[]
  transcriptRevision: number
  video: RefObject<HTMLVideoElement | null>
  withSpeech: <T>(owner: string, work: () => Promise<T>) => Promise<T>
}

export function useClipTranscript(context: ClipTranscriptContext) {
  const {
    busy, cancelSpeech, canMixPreview, captionJob, captionsRunning, clips, closeClipPreview, compact, currentCaptions,
    disabled, duration, exportLock, folderTarget, format, framing, importLock, joined, keptRanges, listenJob, loading,
    momentCache, musicPlayer, muted, panel, position, preferences, previewPath, recordEdit, recordingNow,
    refreshCaptionModel, seek, selectedClip, sequence, setClipPreview, setEditStatus, setListening,
    setListeningCanceling, setNotice, setSourceHasNoAudio, settingsOpen, setTranscriptRevision, source,
    sourceHasNoAudio, sourceRequest, stopSequence, toSource, transcript, transcriptRevision, video, withSpeech,
  } = context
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
    void sequence.play({ path: previewPath, range: { start: segments[0].start, end: segments[segments.length - 1].end },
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
  return {
    timelineCues, seekTimeline, canTighten, transcriptSegments, transcriptLocked, unheard, previewTranscriptCut,
    applyTranscriptEdit, listenToVideo, cancelListening, listenToVideoStable, transcribeMedia,
  }
}
