// Exporting clips: running the export, canceling all or part of it, and which clips the
// export window offers and has checked.
import { Channel, invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { effectiveBookends, type Bookends } from '../bookends'
import { prepareCaptionOverlay, prepareDesignOverlay } from '../caption-export'
import { captionSlice, clipsNeedingCaptions, type CaptionCue, type CaptionStyle, type CaptionTrack } from '../captions'
import { clipSegments, keptDuration, type Clip, type Range } from '../clip'
import type { VideoInfo } from '../clip-draft'
import { prepareClipExport } from '../clip-export'
import { clipRate, outputSeconds, scaleCaptions } from '../clip-speed'
import { designLayersFor, designVisible, type DesignLayer } from '../design-layers'
import { footageOf, type Duplicate, type Footage, type PlannedClip } from '../duplicates'
import { groupExportStates, type ExportProgress, type ExportState } from '../export-progress'
import { exportChoice, resultIsCurrent } from '../export-selection'
import type { ExportItem } from '../ExportDialog'
import type { FramePosition, Framing } from '../framing'
import type { MetaAccount } from '../meta'
import type { Music } from '../music'
import type { Destination, Format, Preferences, Privacy, Quality } from '../preferences'
import { defaultPublishTitle, type ClipEdit, type ClipPublishInfo, type PublishBatch } from '../publish'
import type { ScheduleSettings } from '../schedule'
import type { TikTokAccount } from '../tiktok'
import type { PublishAccount, usePublisher } from '../usePublisher'
import type { YouTubeChannel } from '../youtube'
import { message, setSelectedId, type ExportBatch, type Panel } from './editor-shared'
import { planExportBatch, prepareExportClip, skippedNotice } from './export-batch'
import type { PreparedClip } from './prepared-clip'

export type ClipExportContext = {
  activeCaptions: { cues: CaptionCue[]; style: CaptionStyle; } | undefined
  baseName: string
  busy: boolean
  cancelRequested: RefObject<boolean>
  clipFrames: Record<number, string>
  clipName: (clip: Clip) => string
  clips: Clip[]
  draftCaptions: Record<string, CaptionTrack | undefined>
  draftDesign: DesignLayer[]
  draftFormat: Format
  draftFraming: Framing
  draftQuality: Quality
  duration: number
  exportBatch: ExportBatch | null
  exportChecked: Set<number> | null
  exportClipIds: RefObject<number[]>
  exportFolder: string
  exportLock: RefObject<boolean>
  exportOwners: RefObject<number[]>
  exportReady: RefObject<string | null>
  exportRequest: RefObject<number>
  fileDialog: RefObject<boolean>
  hasKeptEdit: boolean
  hasSource: boolean
  importLock: RefObject<boolean>
  keptRanges: Range[]
  pendingFileCancels: RefObject<number[]>
  positions: Record<Format, FramePosition>
  preferences: Preferences
  projectBookends: Bookends
  projectMusic: Music | null
  publisher: ReturnType<typeof usePublisher>
  range: Range
  sections: Range[]
  selectedClip: Clip | undefined
  setCancelingExport: Dispatch<SetStateAction<boolean>>
  setEditStatus: Dispatch<SetStateAction<string>>
  setExportBatch: Dispatch<SetStateAction<ExportBatch | null>>
  setExportChecked: Dispatch<SetStateAction<Set<number> | null>>
  setExportOpen: Dispatch<SetStateAction<boolean>>
  setMomentsOpen: Dispatch<SetStateAction<boolean>>
  setNotice: Dispatch<SetStateAction<string>>
  setPanel: (next: Panel | ((current: Panel) => Panel)) => void
  setPreparingExportArtwork: Dispatch<SetStateAction<boolean>>
  sharedDesign: DesignLayer[]
  source: VideoInfo | null
}

export function useClipExport(context: ClipExportContext) {
  const {
    activeCaptions, baseName, busy, cancelRequested, clipFrames, clipName, clips, draftCaptions, draftDesign,
    draftFormat, draftFraming, draftQuality, duration, exportBatch, exportChecked, exportClipIds, exportFolder,
    exportLock, exportOwners, exportReady, exportRequest, fileDialog, hasKeptEdit, hasSource, importLock, keptRanges,
    pendingFileCancels, positions, preferences, projectBookends, projectMusic, publisher, range, sections, selectedClip,
    setCancelingExport, setEditStatus, setExportBatch, setExportChecked, setExportOpen, setMomentsOpen, setNotice,
    setPanel, setPreparingExportArtwork, sharedDesign, source,
  } = context
  const exportVideos = async (includeWhole: boolean, picked: Clip[]) => {
    if (!source || exportLock.current || importLock.current || fileDialog.current) return
    if (!clips.length && sections.length) return
    const plan = planExportBatch({ clips, picked, includeWhole, keptRanges, hasKeptEdit, duration, range,
      activeCaptions, rangeCaptions: draftCaptions.range, design: draftDesign })
    if (!plan) return
    const { batch, joined: isJoined } = plan
    const options = { format: draftFormat, framing: draftFraming, position: positions[draftFormat], quality: draftQuality, levelAudio: preferences.levelAudio }
    exportLock.current = true
    setNotice(skippedNotice(plan.skipped))
    setEditStatus('')
    cancelRequested.current = false
    exportReady.current = null
    pendingFileCancels.current = []
    const request = ++exportRequest.current
    let started = false
    // True when this export's files are also being uploaded to YouTube.
    let publishing = false
    // The files exist only to be uploaded (and deleted afterwards), not to be kept.
    const stagedOnly = publisher.publishOnly
    const streamed = publisher.streams
    const overlays: string[] = []
    try {
      // Clips made only to be uploaded go to a temporary folder, so nobody is asked where to save them.
      const folder = publisher.publishOnly ? await invoke<string>('youtube_stage_folder')
        : exportFolder || await open({ directory: true, title: 'Choose where to save your clips' })
      if (!folder) return
      started = true
      // Each source segment becomes one FFmpeg file, but the UI keeps one
      // status and one lock per clip (see groupExportStates).
      // Each selected clip owns one file and one upload per destination.
      const owners = batch.map((_, index) => index)
      // summarizeExport pairs one weight with one displayed clip status.
      const weights: Range[] = batch.map(clip => ({ start: 0,
        end: clipSegments(clip).reduce((total, segment) => total + segment.end - segment.start, 0) }))
      let unitStates: ExportState[] = owners.map(() => ({ status: 'queued' }))
      const syncStates = () => setExportBatch(current => current && {
        ...current, states: groupExportStates(unitStates, owners, batch.length),
      })
      exportOwners.current = owners
      exportClipIds.current = batch.map(clip => clip.id)
      setExportBatch({ ranges: batch, states: batch.map(() => ({ status: 'queued' })), weights, running: true, options })
      publishing = publisher.begin({
        owners, clipIds: batch.map(clip => clip.id),
        clipFootage: batch.map(clip => footageOf(source, clipSegments(clip))),
        episodeUrl: options.format === 'portrait' ? source.episodeUrl : undefined,
        episodeProjectId: source.episodeProjectId,
        // The same default titles the export window shows. Anything edited there wins.
        clipTitles: batch.map(clip => defaultPublishTitle(
          { title: clip.title, whole: clip.id === 0 }, baseName, Math.max(0, clips.findIndex(item => item.id === clip.id)) + 1)),
        clipSuggestions: batch.map(clip => clip.description ?? ''),
      })
      if (!publishing) {
        publisher.reset()
        // Nothing would upload them and they are not kept, so stop before encoding anything.
        if (stagedOnly) throw new Error('Could not start publishing, so nothing was exported.')
      }
      const hasArtwork = batch.some(clip => clip.captions?.cues.some(cue => cue.text.trim())
        || clip.design?.some(designVisible)) || sharedDesign.some(designVisible)
      if (hasArtwork) setPreparingExportArtwork(true)
      const jobId = crypto.randomUUID()
      const channel = new Channel<ExportProgress | null>()
      channel.onmessage = event => {
        if (request !== exportRequest.current || !exportLock.current) return
        if (event === null) {
          exportReady.current = jobId
          if (cancelRequested.current) void sendExportCancellation(jobId)
          else if (pendingFileCancels.current.length) void sendExportCancellation(jobId, pendingFileCancels.current)
          return
        }
        const { index, ...state } = event
        if (index < 0 || index >= unitStates.length) return
        // This clip can be uploaded while it is still being made. It is not a progress update.
        if (state.status === 'streaming') {
          if (publishing) publisher.streamReady(index, state.id)
          return
        }
        const previous = unitStates[index]
        if (previous.status === 'saved' || previous.status === 'failed' || previous.status === 'canceled') return
        if (state.status === 'encoding' && previous.status === 'encoding' && previous.fraction >= state.fraction) return
        unitStates[index] = state
        syncStates()
        // The file exists now, so its upload can start while the other clips encode.
        if (publishing && state.status === 'saved' && state.path) publisher.saved(index, state.path)
      }
      const prepared: PreparedClip[] = []
      const designs = new Map<string, Promise<string | undefined>>()
      const canceled = () => cancelRequested.current
      const trackOverlay = (id: string | undefined) => {
        if (id) overlays.push(id)
        return id
      }
      const OVERLAY_CONCURRENCY = 3
      for (let index = 0; index < batch.length; index += OVERLAY_CONCURRENCY) {
        if (cancelRequested.current) break
        const chunk = batch.slice(index, index + OVERLAY_CONCURRENCY)
        const rendered = await Promise.allSettled(chunk.map(async clip => {
          const rate = clipRate(clip)
          const captions = scaleCaptions(captionSlice(clip.captions, clip, true), rate)
          const captionOverlay = captions ? trackOverlay(await prepareCaptionOverlay(captions, options.format,
            outputSeconds(clip, clip), canceled)) : undefined
          const local = clip.design?.filter(designVisible) ?? []
          const key = JSON.stringify(local)
          let design = designs.get(key)
          if (!design) {
            design = prepareDesignOverlay(designLayersFor(sharedDesign, local), options.format, canceled).then(trackOverlay)
            designs.set(key, design)
          }
          return { captionOverlay, designOverlay: await design }
        }))
        rendered.forEach((result, offset) => {
          if (result.status === 'rejected') throw result.reason
          const clip = chunk[offset]
          prepared.push(prepareExportClip(clip, result.value, isJoined(clip),
            { clips, projectMusic, projectBookends, fileNameParts: preferences.fileNameParts, baseName }))
        })
      }
      if (hasArtwork) setPreparingExportArtwork(false)
      const rawStates = cancelRequested.current
        ? batch.map(() => ({ status: 'canceled' as const }))
        : await invoke<ExportState[]>('export_clips', {
          path: source.path, folder, clips: prepared,
          options, progress: channel, jobId, duration: source.duration,
          // Clips made only to be uploaded are sent while they are still being encoded (not for TikTok, which needs the whole file).
          stream: stagedOnly && publishing && streamed,
        })
      unitStates = rawStates
      // Progress messages can be missed, so the final answer also hands over every saved file.
      if (publishing) rawStates.forEach((state, index) => { if (state.status === 'saved' && state.path) publisher.saved(index, state.path) })
      const states = groupExportStates(rawStates, owners, batch.length)
      setExportBatch({ ranges: batch, states, weights, running: false, options })
      const failure = states.find(state => state.status === 'failed')
      if (failure) setNotice(failure.error)
      if (!stagedOnly && preferences.openFolderAfterExport && states.some(state => state.status === 'saved')) {
        void invoke('open_export_folder').catch(() => {})
      }
    } catch (error) {
      const details = message(error)
      setNotice(details)
      if (started) setExportBatch(current => current && ({
        ...current,
        running: false,
        states: current.states.map(state => state.status === 'saved' || state.status === 'failed'
          ? state : { status: 'failed', error: details }),
      }))
    } finally {
      // Clips that never got a file (failed or canceled) have nothing to upload.
      if (publishing) publisher.exportEnded()
      if (overlays.length) void invoke('discard_caption_overlays', { ids: overlays }).catch(() => {})
      if (started) setSelectedId(current => current === 0 ? null : current)
      exportReady.current = null
      setCancelingExport(false)
      setPreparingExportArtwork(false)
      exportLock.current = false
    }
  }

  /** Stops the whole export, or only the given files (positions in the exported list). */
  const sendExportCancellation = async (jobId: string, files?: number[]) => {
    try {
      await invoke('cancel_export', { jobId, indices: files })
    } catch (error) {
      setNotice(message(error))
      if (!files) setCancelingExport(false)
    }
  }

  /** Stops one clip's export while the others carry on. */
  const cancelClipExport = (clipId: number) => {
    const clip = exportClipIds.current.indexOf(clipId)
    const files = exportOwners.current.flatMap((owner, index) => owner === clip ? [index] : [])
    if (clip < 0 || !files.length) return
    if (exportReady.current) void sendExportCancellation(exportReady.current, files)
    else pendingFileCancels.current = [...pendingFileCancels.current, ...files]
  }

  const cancelExport = () => {
    cancelRequested.current = true
    setCancelingExport(true)
    if (exportReady.current) void sendExportCancellation(exportReady.current)
    // One Cancel stops everything, including clips already on their way to YouTube.
    publisher.cancel()
  }

  // Export window contents: one row per clip, or one for the edited video.
  /** What the upload of a clip will hold: its footage, and its length when that can be told now. */
  const uploadShape = (clip: Clip) => {
    const parts = clipSegments(prepareClipExport(clip, keptRanges, duration, hasKeptEdit && clip.id !== 0)?.clip ?? clip)
    const ends = effectiveBookends(projectBookends, clip.bookends)
    return {
      footage: source ? footageOf(source, parts) : null,
      // An intro or outro adds a length that is only known once the file is made.
      uploadSeconds: ends.intro || ends.outro ? null : parts.reduce((sum, part) => sum + outputSeconds(part, clip), 0),
    }
  }
  const exportItems: ExportItem[] = (() => {
    const states = new Map(exportBatch?.ranges.map((clip, index) => [clip.id, exportBatch.states[index]]))
    const clipRows = clips.map((clip, index) => ({
      id: clip.id, title: clipName(clip), number: index + 1,
      duration: clipSegments(clip).reduce((sum, part) => sum + part.end - part.start, 0),
      thumbnail: clipFrames[clip.start], needsCaptions: clipsNeedingCaptions([clip]).length > 0,
      state: states.get(clip.id), publish: publisher.byClip.get(clip.id),
      publishTitle: defaultPublishTitle({ title: clip.title, whole: false }, baseName, index + 1),
      publishDescription: clip.description ?? '',
      ...uploadShape(clip),
    }))
    // Clips are what gets exported. With no clips at all there is one row for the whole thing: the
    // edited video (what is left after deleting parts) or the current range.
    if (!clips.length) {
      const length = hasKeptEdit ? keptDuration(keptRanges) : Math.max(0, range.end - range.start)
      const whole: ExportItem[] = hasSource ? [{ id: 0, title: hasKeptEdit ? 'Edited video' : selectedClip ? clipName(selectedClip) : 'Current range', number: 1,
        duration: length, thumbnail: clipFrames[hasKeptEdit ? keptRanges[0]?.start ?? 0 : range.start],
        needsCaptions: !activeCaptions?.cues.length, state: states.get(0), publish: publisher.byClip.get(0),
        publishTitle: defaultPublishTitle({ whole: true }, baseName, 1),
        ...uploadShape(hasKeptEdit ? { id: 0, start: 0, end: length, segments: keptRanges } : { ...range, id: 0 }) }] : []
      return whole
    }
    return clipRows
  })()
  const checkedExports = exportChecked ?? new Set(exportItems.map(item => item.id))
  // The last result only describes the selection it was made for.
  const fingerprint = (clip: Clip) => `${clip.start}-${clip.end}:${JSON.stringify(clipSegments(clip))}`
  const exportedRanges = new Map((exportBatch?.ranges ?? []).map(clip => [clip.id, fingerprint(clip)]))
  // The whole-video row (id 0) has no clip to compare with, so it counts as unchanged.
  const currentRanges = new Map([...clips.map(clip => [clip.id, fingerprint(clip)] as const), ...[...exportedRanges].filter(([id]) => id === 0)])
  const exportIsCurrent = exportBatch !== null && resultIsCurrent(exportedRanges, currentRanges, checkedExports)
  const openExport = () => {
    if (!busy) setExportChecked(null)
    setPanel(null)
    setMomentsOpen(false)
    setExportOpen(true)
  }
  const startExport = () => {
    const chosen = exportItems.filter(item => checkedExports.has(item.id))
    if (!chosen.length) return
    if (publisher.enabled && publisher.accounts.length === 0) {
      setNotice('Connect an account first, or turn off publishing.')
      return
    }
    const scheduleIssue = publisher.enabled ? publisher.scheduleIssue(chosen.length) : null
    if (scheduleIssue) {
      setNotice(scheduleIssue)
      return
    }
    if (publisher.ready && publisher.interrupted) {
      setNotice('Resume or discard the uploads from last time first. Open Export to choose.')
      return
    }
    if (publisher.ready && publisher.busy) {
      setNotice('Wait for the current uploads to finish, or cancel them first.')
      return
    }
    // Exactly what is ticked is exported: each ticked clip, or the whole thing when there are no clips.
    const choice = exportChoice({ clipIds: clips.map(clip => clip.id), checked: checkedExports })
    void exportVideos(choice.includeWhole, clips.filter(clip => choice.clipIds.includes(clip.id)))
  }
  return { cancelClipExport, cancelExport, exportItems, checkedExports, exportIsCurrent, openExport, startExport }
}
