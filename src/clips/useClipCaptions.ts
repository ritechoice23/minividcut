// Captions in the Clips editor: which captions show, the speech model, generating and canceling
// captions, editing and styling them, and caption files.
import { invoke, isTauri } from '@tauri-apps/api/core'
import { confirm, open, save } from '@tauri-apps/plugin-dialog'
import { useCallback, useMemo, useRef, useState } from 'react'
import type { CaptionModel, CaptionProgress } from '../CaptionEditor'
import { captionSlice, DEFAULT_CAPTION_STYLE, restyleCaptionedClip, type CaptionStyle, type CaptionTrack } from '../captions'
import type { Clip } from '../clip'
import { captionFileName, exportedCues, placeCues } from '../clip-subtitles'
import { parseSubtitles, toAss, toSrt, toVtt } from '../subtitles'
import { runCaptionJob as runCaptionJobFor, type CaptionAction, type CaptionJob, type CaptionTarget } from './caption-job'
import type { CaptionTab } from './CaptionsSheet'
import { message, setClips, setDraftCaptions } from './editor-shared'
import type { SpeechQueue } from './speech-queue'
import { importLock, selectDuration, sourceRequest, useSession } from './session-store'
import { setCaptionsOpen, setEditStatus, setRenaming } from './ui-store'
import { exportLock, selectBusy, useExportState } from './export-store'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useApp } from '../app-store'
import { recordEdit, recordRapidEdit } from './edit-actions'
import { useHasKeptEdit } from './derived'
import { selectClip } from './timeline-actions'

export type ClipCaptionsContext = {
  speech: SpeechQueue
  withSpeech: <T>(owner: string, work: () => Promise<T>) => Promise<T>
}

export function useClipCaptions(context: ClipCaptionsContext) {
  const { speech, withSpeech } = context
  const hasKeptEdit = useHasKeptEdit()
  const draftFormat = useApp(state => state.draftFormat)
  const range = useClipDocument(state => state.range)
  const clips = useClipDocument(state => state.clips)
  const selectedId = useClipDocument(state => state.selectedId)
  const sections = useClipDocument(state => state.sections)
  const keptRanges = useClipDocument(state => state.keptRanges)
  const reviewIndex = useClipDocument(state => state.reviewIndex)
  const draftCaptions = useClipDocument(state => state.draftCaptions)
  const selectedClip = useClipDocument(selectSelectedClip)
  const busy = useExportState(selectBusy)
  const source = useSession(state => state.source)
  const duration = useSession(selectDuration)
  // The Captions panel has two tabs: the words themselves, and how they look.
  const [captionTab, setCaptionTab] = useState<CaptionTab>('captions')
  const [captionModel, setCaptionModel] = useState<CaptionModel | null>(null)
  const [captionProgress, setCaptionProgress] = useState<CaptionProgress | null>(null)
  const [captionStatus, setCaptionStatus] = useState<{ key: string; text: string } | null>(null)
  const sharedCaptionStyle = useRef<CaptionStyle | null>(null)
  const captionJob = useRef<CaptionJob | null>(null)
  const reviewed = reviewIndex === null ? undefined : sections[reviewIndex]
  const captionKey = selectedClip ? `clip-${selectedClip.id}` : reviewed ? `section-${reviewed.start}-${reviewed.end}` : 'range'
  const currentCaptions = selectedClip ? selectedClip.captions : draftCaptions[captionKey]
  const activeCaptions = useMemo(() => captionSlice(currentCaptions, range), [currentCaptions, range])
  const captionsRunning = captionProgress !== null
  const hasDraftCaptions = Object.values(draftCaptions).some(track => track?.cues.length)

  const refreshCaptionModel = useCallback(async () => {
    const info = await invoke<CaptionModel>('caption_model')
    setCaptionModel(info)
    return info
  }, [])

  const openCaptions = (key = captionKey) => {
    setRenaming(null)
    setCaptionsOpen(true)
    void refreshCaptionModel().catch(error => setCaptionStatus({ key, text: message(error) }))
  }

  const closeCaptions = useCallback(() => {
    setCaptionsOpen(false)
    requestAnimationFrame(() => document.getElementById('rail-captions')?.focus())
  }, [])

  const saveCaptions = useCallback((track: CaptionTrack) => {
    recordRapidEdit()
    if (selectedId === null) setDraftCaptions(current => ({ ...current, [captionKey]: track }))
    else setClips(items => items.map(clip => clip.id === selectedId ? { ...clip, captions: track } : clip))
    setCaptionStatus(current => current?.key === captionKey ? null : current)
  }, [selectedId, captionKey])

  const saveCaptionStyle = useCallback((style: CaptionStyle) => {
    if (currentCaptions) saveCaptions({ ...currentCaptions, style })
  }, [currentCaptions, saveCaptions])

  const applyCaptionStyle = useCallback((style: CaptionStyle) => {
    if (exportLock.current || importLock.current) return false
    recordEdit()
    sharedCaptionStyle.current = style
    setClips(items => items.map(clip => restyleCaptionedClip(clip, style)))
    setDraftCaptions(items => Object.fromEntries(Object.entries(items).map(([key, track]) =>
      [key, track && { ...track, style }])))
    return true
  }, [])

  const runCaptionJob = (targets: CaptionTarget[], action: CaptionAction) => runCaptionJobFor({
    source, duration, sourceRequest, importLock, captionJob, captionModel, refreshCaptionModel, sharedCaptionStyle, withSpeech,
    setCaptionStatus, setCaptionProgress,
  }, targets, action)

  const generateCaptions = () => void runCaptionJob([{ key: captionKey, range, clip: selectedClip, track: activeCaptions }], 'editor')

  const cancelCaptions = useCallback(() => {
    const job = captionJob.current
    if (!job) return
    job.cancelled = true
    setCaptionProgress(current => current && { stage: 'canceling', index: current.index, total: current.total })
    if (speech.owner() === 'captions') void invoke('cancel_captions').catch(() => {})
  }, [])

  // Captions are written automatically; this only opens them for editing, where the one
  // Regenerate action lives.
  const captionClip = (clip: Clip) => {
    selectClip(clip)
    openCaptions(`clip-${clip.id}`)
  }
  const editingCaptionJob = captionsRunning && Boolean(captionJob.current?.keys.has(captionKey))
  const captionLabel = selectedClip ? selectedClip.title || `Clip ${String(clips.indexOf(selectedClip) + 1).padStart(2, '0')}`
    : reviewed ? `Section ${(reviewIndex ?? 0) + 1}` : 'Current range'
  // Caption files: read one onto the clip, or write the clip's captions as the export shows them.
  const importCaptionFile = async (mode: 'clip' | 'video') => {
    if (!isTauri() || !source || busy || editingCaptionJob) return
    try {
      const path = await open({ title: 'Choose a subtitle file', multiple: false, filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa'] }] })
      if (typeof path !== 'string') return
      const cues = parseSubtitles(path, await invoke<string>('edit_read_subtitles', { path }))
      if (!cues.length) { setEditStatus('No subtitles were found in that file.'); return }
      const placed = placeCues(cues, selectedClip ?? range, mode)
      if (!placed.cues.length) { setEditStatus('None of those captions fall inside this clip.'); return }
      if (activeCaptions?.cues.length && !await confirm(`Replace the captions on ${captionLabel} with the ${placed.cues.length} from this file?`, { title: 'Import captions', kind: 'warning' })) return
      saveCaptions({ cues: placed.cues, style: currentCaptions?.style ?? sharedCaptionStyle.current ?? DEFAULT_CAPTION_STYLE })
      setEditStatus(`Loaded ${placed.cues.length} caption lines` + (placed.dropped ? `; ${placed.dropped} outside the clip were left out.` : '.'))
    } catch (error) { setEditStatus(error instanceof Error ? error.message : String(error)) }
  }
  const saveCaptionFile = async (format: 'srt' | 'vtt' | 'ass') => {
    if (!isTauri() || !source) return
    try {
      const cues = selectedClip ? exportedCues(selectedClip, keptRanges, duration, hasKeptEdit) : captionSlice(activeCaptions, range, true)?.cues.filter(cue => cue.text.trim()) ?? []
      if (!cues.length) { setEditStatus('There are no captions to save.'); return }
      const names = { srt: 'SubRip', vtt: 'WebVTT', ass: 'Advanced SubStation' }
      const path = await save({ title: 'Save captions', defaultPath: captionFileName(captionLabel, format), filters: [{ name: names[format], extensions: [format] }] })
      if (!path) return
      await invoke('edit_subtitles', { path, text: format === 'srt' ? toSrt(cues) : format === 'vtt' ? toVtt(cues) : toAss(cues, draftFormat) })
      setEditStatus(`Saved ${cues.length} caption lines.`)
    } catch (error) { setEditStatus(error instanceof Error ? error.message : String(error)) }
  }
  return {
    captionTab, setCaptionTab, captionModel, captionProgress, captionStatus, setCaptionStatus, sharedCaptionStyle,
    captionJob, reviewed, captionKey, currentCaptions, activeCaptions, captionsRunning, refreshCaptionModel,
    openCaptions, closeCaptions, saveCaptions, saveCaptionStyle, applyCaptionStyle, runCaptionJob, generateCaptions,
    cancelCaptions, captionClip, editingCaptionJob, captionLabel, importCaptionFile, saveCaptionFile,
  }
}
