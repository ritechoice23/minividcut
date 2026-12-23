// The Clips screen: everything that cuts a long video into clips, wired together. App calls it
// once and places the parts it returns (the workspace, its dialogs, the folder view) in the window.
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { AudioLines, Clapperboard, Crop, FolderOpen, Layers, LoaderCircle, Music2, Palette, Scissors, Split, Subtitles, WandSparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { setAppTab, setPreferences, useApp } from '../app-store'
import { effectiveBookends } from '../bookends'
import { clipsNeedingCaptions, type CaptionCue } from '../captions'
import { clipSegments, keptParts, MAX_CLIPS, segmentAt, type Range } from '../clip'
import { clipKeyLabel } from '../clip-actions'
import { clipColorCss, withColor, type ClipColor } from '../clip-color'
import type { Draft } from '../clip-draft'
import { clipRate, withRate } from '../clip-speed'
import { CommandPalette } from '../CommandPalette'
import { ContextMenu } from '../ContextMenu'
import { DesignPreview } from '../DesignPreview'
import { editorStep, splitOutcome } from '../editor-guidance'
import { useEditor } from '../editor-store'
import type { EditAsk } from '../EditsView'
import { shotsToClips } from '../folder-shots'
import { FolderProject, type FolderTarget } from '../FolderProject'
import { readLibraries, type LibraryMeta } from '../library'
import { effectiveMusic, musicTrackKey } from '../music'
import { readEditorGuidance, RECENT_COMMAND_LIMIT, writeEditorGuidance, type AgentId } from '../preferences'
import { StudioVoice } from '../recording/StudioVoice'
import { useSequenceCompositor } from '../sequence-compositor'
import { useShortcuts } from '../shortcuts'
import { visiblePieces } from '../timeline-axis'
import type { AppUpdate } from '../useAppUpdate'
import { usePublisher } from '../usePublisher'
import type { AppTab } from '../workspace'
import { ClipsExportDialog } from './ClipsExportDialog'
import { ClipsRail } from './ClipsRail'
import { ClipsTimeline } from './ClipsTimeline'
import { ClipsViewer } from './ClipsViewer'
import { useCanSaveRange, useDisabled, useExportSummary, useHasKeptEdit, useOutputFormat, useOutputFraming, useOutputPosition, useSelectedLocked, useTimelineScale, useTrimDisabled } from './derived'
import { useClipDocument } from './document-store'
import { recordEdit } from './edit-actions'
import { EXPORT_FOLDER_KEY, message, musicTrackName, setClips, type Panel } from './editor-shared'
import { exportLock, setExportFolder, useExportState } from './export-store'
import { sequenceHandle, stopSequence } from './playback-actions'
import { activeProjectId, fileDialog, importLock, nextId, selectLinkPercent, setVoiceSource, sourceRequest, useSession, videoElement } from './session-store'
import { ShortcutsDialog } from './ShortcutsDialog'
import { cancelSpeech, withSpeech } from './speech-queue'
import { momentCache, setSpeakerProgress, speakerJob, useSpeech } from './speech-store'
import { selectClip } from './timeline-actions'
import { closeContextMenu, setClipPreview, setMomentsOpen, setNotice, setPaletteOpen, setPanel, setPlaying, setShortcuts, setTimelineStart, setTimelineZoom, setVisibleHint, timelineBody, timelinePanned, useUi } from './ui-store'
import { useClipCaptions } from './useClipCaptions'
import { useClipCommands } from './useClipCommands'
import { useClipDesign } from './useClipDesign'
import { useClipExport } from './useClipExport'
import { clipsActivity, clipsStatusLine, exportResultText } from './activity'
import { useClipList } from './useClipList'
import { useClipMenus } from './useClipMenus'
import { useClipMusic } from './useClipMusic'
import { useClipPlayback } from './useClipPlayback'
import { useClipShortcuts } from './useClipShortcuts'
import { useClipsProject } from './useClipsProject'
import { useClipTitles } from './useClipTitles'
import { useClipTranscript } from './useClipTranscript'
import { useFindClips } from './useFindClips'
import { useTimelineEditing } from './useTimelineEditing'
import { useClipPictures } from './useTimelinePictures'
import { useTimelineWheel } from './useTimelineWheel'
import { FORMATS } from './ViewerParts'
import { useTimelineView } from './useTimelineView'
import { setFolderSearch, useFind } from './find-store'
import { registerClipActions } from './action-registry'
import { ClipsFindPanel } from './ClipsFindPanel'
import { setFolderCount, setFolderDock, setWholeFolder, useFolder } from './folder-store'
import { ClipsDesignPanel } from './ClipsDesignPanel'
import { ClipsBookendsPanel } from './ClipsBookendsPanel'
import { ClipsMusicPanel } from './ClipsMusicPanel'
import { ClipsColorPanel } from './ClipsColorPanel'
import { ClipsFramePanel } from './ClipsFramePanel'
import { ClipsTranscriptPanel } from './ClipsTranscriptPanel'
import { ClipsCaptionsPanel } from './ClipsCaptionsPanel'
import { ClipsListPanel } from './ClipsListPanel'

export type ClipsScreenContext = {
  agentIssue: AgentId | null
  askEdits: (ask: EditAsk, show?: boolean) => void
  folderTarget: FolderTarget | null
  openAiSettings: () => void
  recovery: Draft | null
  refreshProjects: () => void
  setAgentIssue: Dispatch<SetStateAction<AgentId | null>>
  setFolders: Dispatch<SetStateAction<LibraryMeta[]>>
  setFolderTarget: Dispatch<SetStateAction<FolderTarget | null>>
  setRecordRename: Dispatch<SetStateAction<number>>
  setRecovery: Dispatch<SetStateAction<Draft | null>>
  setRenameSignal: Dispatch<SetStateAction<number>>
  showRecord: () => void
  TABS: AppTab[]
  updates: AppUpdate
}

export function useClipsScreen(context: ClipsScreenContext) {
  const {
    agentIssue, askEdits, folderTarget, openAiSettings, recovery, refreshProjects, setAgentIssue, setFolders,
    setFolderTarget, setRecordRename, setRecovery, setRenameSignal, showRecord, TABS, updates,
  } = context
  registerClipActions({ askEdits, showRecord })
  const appTab = useApp(state => state.appTab)
  const settingsOpen = useApp(state => state.settingsOpen)
  const recordingNow = useApp(state => state.recordingNow)
  const folderCount = useFolder(state => state.folderCount)
  const folderResults = useFolder(state => state.folderResults)
  const wholeFolder = useFolder(state => state.wholeFolder)
  const folderSearch = useFind(state => state.folderSearch)
  const multipleVideos = Boolean(folderTarget) && folderCount > 1
  const searchFolder = multipleVideos && wholeFolder
  const folderDock = useFolder(state => state.folderDock)
  useEffect(() => {
    if (!folderTarget) {
      setFolderCount(0)
      setWholeFolder(true)
      setFolderSearch(null)
    }
  }, [folderTarget])
  const cancelingExport = useExportState(state => state.cancelingExport)
  const preparingExportArtwork = useExportState(state => state.preparingExportArtwork)
  const source = useSession(state => state.source)
  const voiceSource = useSession(state => state.voiceSource)
  const previewPath = useSession(state => state.previewPath)
  const preview = useSession(state => state.preview)
  // The scrollLeft we last wrote ourselves, so the scroll event it causes isn't mistaken for the user dragging the bar.
  const loading = useSession(state => state.loading)
  const linkProgress = useSession(state => state.linkProgress)
  const range = useClipDocument(state => state.range)
  const clips = useClipDocument(state => state.clips)
  const clipReviewOpen = useUi(state => state.clipReviewOpen)
  const selectedId = useClipDocument(state => state.selectedId)
  const timelineZoom = useUi(state => state.timelineZoom)
  const previewVolume = useUi(state => state.previewVolume)
  const projectMusic = useClipDocument(state => state.projectMusic)
  const projectBookends = useClipDocument(state => state.projectBookends)
  const preferences = useApp(state => state.preferences)
  const SHORTCUTS = useShortcuts(preferences.clipKeys)
  /** The keys an action answers to now, for menus and the palette. */
  const ck = (id: string) => clipKeyLabel(id, preferences.clipKeys) || undefined
  registerClipActions({ ck })
  const [guidance, setGuidance] = useState(() => readEditorGuidance(localStorage))
  const seenHints = useRef(new Set(guidance.seenEditorHints))
  const visibleHint = useUi(state => state.visibleHint)
  useEffect(() => { writeEditorGuidance(localStorage, guidance) }, [guidance])
  const rememberCommand = (id: string) => setGuidance(current => ({
    ...current,
    recentCommandIds: [id, ...current.recentCommandIds.filter(recent => recent !== id)].slice(0, RECENT_COMMAND_LIMIT),
  }))
  const speakerProgress = useSpeech(state => state.speakerProgress)
  const exportOpen = useExportState(state => state.exportOpen)
  const paletteOpen = useUi(state => state.paletteOpen)
  const editStatus = useUi(state => state.editStatus)
  const sendSpeakerCancellation = useCallback((jobId: string) => {
    void invoke('cancel_speaker_search', { jobId }).catch(error => setNotice(message(error)))
  }, [])
  const cancelSpeakerSearch = useCallback(() => {
    const job = speakerJob.current
    if (!job || job.canceled) return
    job.canceled = true
    setSpeakerProgress(current => current && { ...current, canceling: true })
    if (job.ready) sendSpeakerCancellation(job.id)
  }, [sendSpeakerCancellation])
  const autoTitles = useSpeech(state => state.autoTitles)
  const titleProgress = useSpeech(state => state.titleProgress)
  const titleError = useSpeech(state => state.titleError)
  const exportBatch = useExportState(state => state.exportBatch)
  // Uploads exported clips to YouTube while later clips are still encoding.
  const publisher = usePublisher({ active: exportOpen, preferences, onPreferences: setPreferences })
  const interruptedUploads = publisher.interrupted?.count ?? 0
  useEffect(() => {
    if (interruptedUploads > 0) setNotice(`${interruptedUploads} upload${interruptedUploads === 1 ? '' : 's'} from last time didn’t finish. Open Export to resume ${interruptedUploads === 1 ? 'it' : 'them'}.`)
  }, [interruptedUploads])
  // Speech recognition follows the same "Use my graphics card" setting.
  useEffect(() => {
    void invoke('set_speech_gpu', { enabled: preferences.aiUseGpu }).catch(() => {})
  }, [preferences.aiUseGpu])
  const exportFolder = useExportState(state => state.exportFolder)
  const shortcuts = useUi(state => state.shortcuts)
  const splitMode = useUi(state => state.splitMode)
  const sections = useClipDocument(state => state.sections)
  const keptRanges = useClipDocument(state => state.keptRanges)
  const momentsOpen = useUi(state => state.momentsOpen)
  // The tools column always shows one panel, chosen from the left rail.
  // The clips list lives in its own column on the right.
  const panel = useUi(state => state.panel)
  const contextMenu = useUi(state => state.contextMenu)
  const transcriptRevision = useSpeech(state => state.transcriptRevision)
  const listening = useSpeech(state => state.listening)
  const listeningCanceling = useSpeech(state => state.listeningCanceling)
  const sourceHasNoAudio = useSession(state => state.sourceHasNoAudio)
  const clipActions = useUi(state => state.clipActions)
  const toolbarMenu = useUi(state => state.toolbarMenu)
  const clipPreview = useUi(state => state.clipPreview)
  useEffect(() => {
    if (folderCount === 1 && !loading) {
      setPanel(current => current === 'videos' ? 'captions' : current)
    }
  }, [folderCount, loading, setPanel])

  const captionsOpen = panel === 'captions'
  const draftCaptions = useClipDocument(state => state.draftCaptions)
  // Picture guides on the preview (safe area, short-video app zones, thirds, centre). A view setting, never saved in a project.
  const video = videoElement
  const handoff = useExportState(state => state.handoff)
  const duration = source?.duration ?? 0
  const hasSource = Boolean(source)
  const busy = exportBatch?.running ?? false
  const batchIndices = new Map(exportBatch?.ranges.map((clip, index) => [clip.id, index]))
  const clipLocked = (id: number) => busy && batchIndices.has(id)
  const selectedLocked = useSelectedLocked()
  const format = useOutputFormat()
  const framing = useOutputFraming()
  const activeFormat = FORMATS[format]
  const position = useOutputPosition()
  const objectPosition = `${position.x}% ${position.y}%`
  const { joined, compact, toView } = useTimelineScale()
  const { wheelView, soundPeaks, timelinePeaks, filmTiles, overviewTiles, overlaps, labelRowOf, labelRowCount, frames, clearFilmstrip } = useTimelineView()

  useEffect(() => {
    if (!isTauri()) return
    const timer = window.setTimeout(() => { void invoke('warm_encoders').catch(() => {}) }, 1500)
    return () => window.clearTimeout(timer)
  }, [])

  const resetWheelZoom = useTimelineWheel(timelineBody, wheelView, timelinePanned, setTimelineZoom, setTimelineStart)
  const selectedClip = clips.find(clip => clip.id === selectedId)
  // The selected clip's speed. The preview plays at it while the playhead is inside that clip, and the export is made at it.
  const previewRate = clipRate(selectedClip)

  const canUndo = useClipDocument(state => state.past.length > 0)
  const canRedo = useClipDocument(state => state.future.length > 0)
  const {
    musicCacheRevision, importedTracks, importMusicRef, activeMusic, musicTrack, musicPath,
    refreshKainoTrack, syncMusic, musicSourceRevision, changeMusic, changeMusicMix, importMusic,
    removeImportedMusic, changeBookend,
  } = useClipMusic({ previewRate })
  const hasKeptEdit = useHasKeptEdit()
  const {
    captionModel, captionProgress,
    captionJob, reviewed, activeCaptions, captionsRunning, refreshCaptionModel,
    openCaptions, saveCaptions, saveCaptionStyle, runCaptionJob, generateCaptions,
    cancelCaptions, captionLabel, importCaptionFile, saveCaptionFile,
  } = useClipCaptions({})
  const {
    setSharedAddTarget, recordDesignTyping, localDesign, activeDesign, designImages, selectedLayerId,
    addDesignKey, addSharedDesign, designEntries, projectDesignEntries, updateDesign, changeDesign,
    importImageDesign, shareDesign, copyTextDesign, jumpToDesign,
  } = useClipDesign({ musicSourceRevision })
  const {
    askInput,
    setFindTab, moments, momentRunning, momentProgress, momentStopping,
    stopMomentSearch, momentMessage,
  } = useFindClips({
    confirmSpeechDownload: (...args: Parameters<typeof confirmSpeechDownload>) => confirmSpeechDownload(...args),
    confirmTitleDownload: (...args: Parameters<typeof confirmTitleDownload>) => confirmTitleDownload(...args),
    searchFolder, setAgentIssue,
  })
  const bookends = useMemo(() => effectiveBookends(projectBookends, selectedClip?.bookends), [projectBookends, selectedClip?.bookends])
  const deletedRanges = useMemo(() => {
    const gaps: Range[] = []
    let previous = 0
    for (const kept of keptRanges) {
      if (kept.start > previous + 0.000001) gaps.push({ start: previous, end: kept.start })
      previous = Math.max(previous, kept.end)
    }
    if (previous < duration - 0.000001) gaps.push({ start: previous, end: duration })
    return gaps
  }, [keptRanges, duration])
  const playingSavedClip = clipPreview !== null && clipPreview.id === selectedId
  const previewEditedClip = Boolean(selectedClip && (compact || selectedClip.transcriptEdited || clipSegments(selectedClip).length > 1))
  const joinedPreview = compact && !selectedClip && !reviewed && !momentsOpen
  const previewSegments = useMemo(() => {
    if (joinedPreview) return joined
    if ((playingSavedClip || previewEditedClip) && selectedClip && hasKeptEdit) return keptParts(selectedClip, keptRanges, duration)
    if (playingSavedClip && selectedId === 0) return keptRanges
    if (hasKeptEdit) return keptRanges
    return selectedClip ? clipSegments(selectedClip) : [{ start: range.start, end: range.end }]
  }, [joinedPreview, joined, playingSavedClip, previewEditedClip, selectedId, hasKeptEdit, keptRanges, selectedClip, range, duration])
  const musicStructure = activeMusic ? musicTrackKey(activeMusic.track) : ''
  const sequenceKey = useMemo(() => source && (joinedPreview || playingSavedClip || previewEditedClip || hasKeptEdit || bookends.intro || bookends.outro)
    ? JSON.stringify([musicSourceRevision, selectedId, previewSegments, format, framing, position, activeCaptions, musicStructure, bookends, musicCacheRevision])
    : '', [source, joinedPreview, playingSavedClip, previewEditedClip, hasKeptEdit, musicSourceRevision, selectedId, previewSegments, format, framing, position, activeCaptions, musicStructure, bookends, musicCacheRevision])
  const sequence = useSequenceCompositor(sequenceKey, setNotice, activeDesign.length > 0
    ? <DesignPreview layers={activeDesign} images={designImages.images} format={format} /> : null,
    useCallback((at: number) => clipColorCss(selectedClip ?? (joinedPreview ? clips.find(clip => segmentAt(clip, at)) : undefined)), [selectedClip, joinedPreview, clips]))
  sequenceHandle.current = sequence
  const sequenceActive = Boolean(sequence.path || sequence.preparing)
  useEffect(() => { useEditor.getState().setSequenceActive(sequenceActive) }, [sequenceActive])
  const sequenceShown = Boolean(sequence.path)
  useEffect(() => { useEditor.getState().setSequenceShown(sequenceShown) }, [sequenceShown])
  useEffect(() => {
    if (loading || settingsOpen) {
      setClipPreview(null)
      stopSequence()
    }
  }, [loading, settingsOpen, stopSequence])
  useEffect(() => {
    if (video.current) video.current.volume = previewVolume / 100
    if (sequence.player.current) sequence.player.current.volume = previewVolume / 100
  }, [previewVolume, previewPath, sequence.path, sequence.player])
  // Volume, fade and start offset apply to the running composite immediately.
  // They are deliberately absent from sequenceKey so the timeline keeps playing.
  useEffect(() => {
    if (!sequence.path) return
    sequence.player.current.updateMusic(activeMusic)
  }, [sequence.path, activeMusic?.volume, activeMusic?.start, activeMusic?.fade, musicPath])

  const {
    cancelingLink, setCancelingLink, savingLinkedVideo, resumeAfterSourceSwap, saveActiveProject, loadVideo,
    importVideoLink, saveLinkedVideo, chooseVideo, projectBusy, openProject, openFolderVideo, showFolderTranscript,
    goHome, renameProject, duplicateProject, deleteProject, useProxy,
  } = useClipsProject({
    cancelSpeakerSearch,
    clearClipPictures: (...args: Parameters<typeof clearClipPictures>) => clearClipPictures(...args), clearFilmstrip,
    importMusicRef, recovery, refreshProjects, setFolderTarget, setRecovery, setSharedAddTarget,
  })

  // The whole video and the current range are exported too, so they need a picture as well.
  const wholeStart = hasKeptEdit ? keptRanges[0]?.start ?? 0 : range.start
  const clipStarts = [...new Set([...clips.flatMap(clip => clipSegments(clip).map(segment => segment.start)),
    ...moments.map(moment => moment.start), ...(source ? [wholeStart] : [])])].join(',')
  const { pictures: clipFrames, clear: clearClipPictures } = useClipPictures(source, clipStarts)

  const chooseExportFolder = useCallback(async () => {
    if (fileDialog.current || exportLock.current) return
    if (!isTauri()) {
      setNotice('Open MiniVidCut as a desktop app to choose a folder.')
      return
    }
    fileDialog.current = true
    try {
      const folder = await open({ directory: true, title: 'Choose where to save exports',
        defaultPath: exportFolder || undefined })
      if (typeof folder === 'string' && folder) {
        setExportFolder(folder)
        localStorage.setItem(EXPORT_FOLDER_KEY, folder)
        setNotice('')
      }
    } catch (error) {
      setNotice(message(error))
    } finally {
      fileDialog.current = false
    }
  }, [exportFolder])
  registerClipActions({ chooseExportFolder })

  const clearExportFolder = useCallback(() => {
    setExportFolder('')
    localStorage.removeItem(EXPORT_FOLDER_KEY)
  }, [])

  const {
    captionSeek, captionPlayhead, playSequence, playMusicMix,
  } = useClipPlayback({ bookends, previewSegments, sequenceActive, sequenceKey })

  const {
    confirmTitleDownload, confirmSpeechDownload, toggleAutoTitles,
  } = useClipTitles({})
  const setClipSpeed = (rate: number) => {
    if (!selectedClip || selectedLocked || exportLock.current || importLock.current || previewRate === rate) return
    recordEdit()
    setClips(items => items.map(item => item.id === selectedId ? withRate(item, rate) : item))
  }
  const setClipColor = (color: ClipColor | undefined, all: boolean, typing?: string) => {
    if (busy || exportLock.current || importLock.current) return
    typing ? recordDesignTyping(typing) : recordEdit()
    setClips(items => items.map(item => all || item.id === selectedId ? withColor(item, color) : item))
  }

  const disabled = useDisabled()
  const trimDisabled = useTrimDisabled()
  const canSaveRange = useCanSaveRange()
    && (range.start > 0 || range.end < duration)

  // Every transcribed word we know about, for the timeline's Words lane.
  // The speech engine's own transcript can run to tens of thousands of cues, and
  // it only changes when more of the video has been heard. Keep it sorted once so
  // editing a clip (which changes `clips` on every pointer move while dragging an
  // edge) only has to fold the small, user-edited part into it.
  const heardCues = useMemo(() => {
    void transcriptRevision
    void source
    if (momentCache.current.revision !== sourceRequest.current) return []
    const heard = new Map<string, CaptionCue>()
    for (const batch of momentCache.current.batches) {
      for (const cue of batch.cues) if (cue.text.trim()) heard.set(`${cue.start}:${cue.end}`, cue)
    }
    return [...heard.values()].sort((a, b) => a.start - b.start)
  }, [transcriptRevision, source])
  const transcript = useMemo(() => {
    const edited = new Map<string, CaptionCue>()
    const add = (items?: CaptionCue[]) => items?.forEach(cue => {
      if (cue.text.trim()) edited.set(`${cue.start}:${cue.end}`, cue)
    })
    Object.values(draftCaptions).forEach(track => add(track?.cues))
    clips.forEach(clip => add(clip.captions?.cues))
    if (!edited.size) return heardCues
    // Edited captions win over the same words heard by the engine.
    const merged = heardCues.filter(cue => !edited.has(`${cue.start}:${cue.end}`))
    merged.push(...edited.values())
    return merged.sort((a, b) => a.start - b.start)
  }, [clips, draftCaptions, heardCues])

  const {
    startPan, movePan, endPan,
    renameMark, tightenClips,
    renameClip, startClipEdgeDrag, moveClipEdgeDrag, scrub, startScrub,
    startPlayheadDrag, startTrackDrag, moveTrackDrag, finishTrackDrag, seekFromRuler,
  } = useTimelineEditing({ activeFormat, localDesign, resetWheelZoom, sendSpeakerCancellation, transcript })

  // Links inside the window open in the person's own browser. The window itself cannot show other sites.
  useEffect(() => {
    const open = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a[href]')
      const address = link?.getAttribute('href') ?? ''
      if (!link || !address.startsWith('https://')) return
      event.preventDefault()
      void invoke('open_external', { url: address }).catch(() => {})
    }
    document.addEventListener('click', open)
    return () => document.removeEventListener('click', open)
  }, [])

  useClipShortcuts({})

  const summary = useExportSummary()
  const singleExport = busy ? exportBatch?.ranges.find(clip => clip.id === 0) : undefined
  const displayedClips = singleExport ? [singleExport, ...clips] : clips
  const showCaptionEditor = captionsOpen && !trimDisabled && canSaveRange
  const togglePanel = (next: Exclude<Panel, null>) => {
    setMomentsOpen(false)
    if (next === 'captions' && panel !== 'captions') {
      openCaptions()
      return
    }
    setPanel(next)
  }
  registerClipActions({ togglePanel })
  // Every clip is captioned in the background once the speech model is on this device
  // (the Captions panel offers the one-time download). Each clip is attempted once per source.
  const autoCaptioned = useRef(new Set<string>())
  useEffect(() => {
    if (!source || settingsOpen || loading || captionsRunning || recordingNow || !captionModel?.installed ||
      captionJob.current || importLock.current) return
    const revision = sourceRequest.current
    const clip = clipsNeedingCaptions(clips).find(item => !clipLocked(item.id) && !autoCaptioned.current.has(`${revision}:${item.id}:${item.start}:${item.end}`))
    if (!clip) return
    autoCaptioned.current.add(`${revision}:${clip.id}:${clip.start}:${clip.end}`)
    void runCaptionJob([{ key: `clip-${clip.id}`, range: clip, clip, track: clip.captions }], 'clip')
  })

  // Settings → Updates: start downloading a new version in the background.
  // Installing still waits for the restart prompt.
  const autoDownloaded = useRef('')
  useEffect(() => {
    if (!preferences.backgroundUpdates || updates.status.phase !== 'available') return
    const version = updates.status.info.version
    if (autoDownloaded.current === version) return
    autoDownloaded.current = version
    void updates.download(true)
  }, [preferences.backgroundUpdates, updates])

  const {
    timelineCues, seekTimeline, canTighten, transcriptSegments, transcriptLocked, unheard, previewTranscriptCut,
    applyTranscriptEdit, listenToVideo, cancelListening, listenToVideoStable, transcribeMedia,
  } = useClipTranscript({ folderTarget, transcript })

  // Leaving Clips stops its video, so it never plays on in the background.
  useEffect(() => { if (appTab !== 'clips') video.current?.pause() }, [appTab])

  // Previous and next saved clips around the selection (or the playhead), shown
  // faded beside the preview so the stack of shorts stays in view.
  const ordered = useMemo(() => [...clips].sort((a, b) => a.start - b.start || a.id - b.id), [clips])
  // Opening Captions with nothing selected shows the first clip's captions. This runs when
  // the panel opens or clips first appear, not on every change, so you can still deselect.
  useEffect(() => {
    if (panel === 'captions' && selectedId === null && !reviewed && ordered.length && !disabled) selectClip(ordered[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, ordered.length > 0])
  const neighborAt = selectedClip ? ordered.indexOf(selectedClip) : ordered.findIndex(clip => clip.start > range.start)
  const previousClip = selectedClip ? ordered[neighborAt - 1] : neighborAt < 0 ? ordered[ordered.length - 1] : ordered[neighborAt - 1]
  const nextClip = selectedClip ? ordered[neighborAt + 1] : neighborAt < 0 ? undefined : ordered[neighborAt]
  const {
    cancelClipExport, cancelExport, exportItems, checkedExports, exportIsCurrent, openExport, startExport,
  } = useClipExport({ clipFrames, publisher })

  const totalClipSeconds = clips.reduce((sum, clip) => sum + clipSegments(clip).reduce((part, segment) => part + segment.end - segment.start, 0), 0)
  const captionStyle = activeCaptions?.style
  // Music lane: one mark under every clip that has music, in the clip's
  // colour, so it is clear which clip each track belongs to.
  const musicMarks = clips.flatMap(clip => {
    const music = effectiveMusic(projectMusic, clip.music)
    if (!music) return []
    return visiblePieces(clip, toView).map((segment, index) => ({
      key: `${clip.id}-${index}`, clip, start: segment.start, end: segment.end, first: index === 0,
      own: clip.music !== undefined, name: musicTrackName(music.track),
    }))
  })
  const hint = hasSource ? 'Drag edges to trim · I / O mark in and out · Space plays · Ctrl K for every action' : 'Open a video to start'
  const linkPercent = useSession(selectLinkPercent)
  const activityJobs = clipsActivity({
    export: busy ? { cancel: cancelExport, canceling: cancelingExport, preparingArtwork: preparingExportArtwork, percent: summary?.percent } : null,
    uploads: publisher.busy ? { counts: publisher.counts, batch: publisher.batch, cancel: publisher.cancel } : null,
    loading,
    link: linkProgress ? {
      percent: linkPercent, canceling: cancelingLink, cancel: () => {
        setCancelingLink(true)
        void invoke('cancel_link_video').catch(error => { setCancelingLink(false); setNotice(message(error)) })
      },
    } : null,
    preparingPreview: preview === 'preparing',
    captions: captionProgress ? { progress: captionProgress, cancel: cancelCaptions } : null,
    listening: listening !== null ? { fraction: listening, cancel: cancelListening, canceling: listeningCanceling } : null,
    titles: titleProgress,
    speaker: speakerProgress ? { percent: speakerProgress.percent, canceling: speakerProgress.canceling, cancel: cancelSpeakerSearch } : null,
    find: momentRunning ? { message: momentMessage, progress: momentProgress, cancel: stopMomentSearch, canceling: momentStopping } : null,
  })
  const activeJob = activityJobs[0]
  const status = clipsStatusLine(editStatus, activityJobs, exportResultText(summary), hint)
  const footerRedo = editStatus === 'Undone.' && canRedo
  const footerUndo = Boolean(editStatus) && !footerRedo && canUndo

  const {
    playAllClips, clearClipsDisabled, clearAllClips, clipReviewIndex, keptIds, reviewAt, markReviewed,
    exportKept, cancelHandoff, addCaptionsFor, rowActions,
  } = useClipList({ bookends, clipPreview, heardCues, previewSegments, renameClip })

  const {
    openContextMenu,
  } = useClipMenus({ projectBusy, TABS })

  const RAIL: { id: Exclude<Panel, null>; label: string; icon: ReactNode; badge?: number; busy?: boolean }[] = [
    { id: 'captions', label: 'Captions', icon: <Subtitles size={19} />, busy: captionsRunning },
    { id: 'transcript', label: 'Transcript', icon: <AudioLines size={19} />, busy: listening !== null },
    { id: 'design', label: 'Design', icon: <Layers size={19} />, badge: activeDesign.length || undefined },
    { id: 'music', label: 'Music', icon: <Music2 size={19} /> },
    { id: 'bookends', label: 'Intro/Outro', icon: <Clapperboard size={19} /> },
    { id: 'frame', label: 'Frame', icon: <Crop size={19} /> },
    { id: 'color', label: 'Color', icon: <Palette size={19} /> },
  ]

  const canExport = hasSource && !loading && (clips.length > 0 || !sections.length || hasKeptEdit)
  const nextStep = busy || publisher.busy ? 'export' : editorStep({
    hasSource,
    readyToSplit: sourceHasNoAudio || transcript.length > 0 || sections.length > 0 ||
      (momentCache.current.revision === sourceRequest.current && momentCache.current.batches.length > 0),
    canExportEdits: clips.length > 0 || hasKeptEdit,
    canTighten: canTighten && !captionsRunning,
  })
  const showHint = !(folderTarget && nextStep === 'transcribe') && !settingsOpen && !loading && !busy && visibleHint === nextStep
  useEffect(() => {
    if (settingsOpen || loading || busy || publisher.busy) return
    if (seenHints.current.has(nextStep)) {
      setVisibleHint(null)
      return
    }
    seenHints.current.add(nextStep)
    setVisibleHint(nextStep)
    setGuidance(current => ({ ...current, seenEditorHints: [...current.seenEditorHints, nextStep] }))
  }, [nextStep, settingsOpen, loading, busy, publisher.busy])
  const splitDetail = splitOutcome(splitMode, Boolean(selectedClip))
  const showSplit = (tab: 'find' | 'time' = 'find') => {
    setFindTab(tab)
    setMomentsOpen(true)
    if (tab === 'find') requestAnimationFrame(() => askInput.current?.focus())
  }
  registerClipActions({ showSplit })
  const stepButton = nextStep === 'export' || (folderTarget && nextStep === 'transcribe') ? null : {
    import: { label: 'Import', icon: <FolderOpen size={15} />, run: () => void chooseVideo(), disabled: loading },
    transcribe: { label: listening === null ? 'Transcribe' : 'Transcribing…', icon: listening === null ? <AudioLines size={15} /> : <LoaderCircle size={15} className="spin" />,
      run: () => void listenToVideo(), disabled: loading || listening !== null },
    split: { label: 'Split', icon: <Split size={15} />, run: () => showSplit(sourceHasNoAudio ? 'time' : 'find'), disabled: loading },
    tighten: { label: 'Tighten', icon: <WandSparkles size={15} />, run: () => tightenClips(clips), disabled: loading },
  }[nextStep]
  const {
    commands,
  } = useClipCommands({ captionStyle, projectBusy, setRecordRename, setRenameSignal, splitDetail, TABS, updates })

  const voiceStudio = voiceSource && <StudioVoice source={voiceSource} close={() => setVoiceSource(null)} />
  const folderView = appTab === 'clips' && folderTarget && <FolderProject target={folderTarget} busy={projectBusy} dock={folderDock}
    activeId={activeProjectId.current} onCount={setFolderCount} results={folderResults}
    search={folderSearch} onSearchDone={() => setFolderSearch(null)}
    confirmLocal={() => confirmTitleDownload(false, true, true)} onShowVideos={() => togglePanel('videos')}
    withSpeech={withSpeech} onStop={() => cancelSpeech('folder')} onTranscript={showFolderTranscript}
    onBeforeRename={saveActiveProject}
    onActiveShots={item => {
      const fresh = (item.shots ?? []).filter(shot => !clips.some(clip => shot.start < clip.end && shot.end > clip.start))
      const added = shotsToClips(fresh, nextId.current, duration)
      if (clips.length + added.length > MAX_CLIPS) throw new Error('Remove some clips before adding these clips.')
      if (added.length) {
        recordEdit()
        nextId.current += added.length
        setClips(items => [...items, ...added])
      }
    }}
    onPlay={() => void video.current?.play().catch(() => setPlaying(false))}
    onOpenVideo={openFolderVideo} onOpenAiSettings={openAiSettings}
    onClose={() => {
      if (hasSource) { void goHome(); return }
      setFolders(readLibraries(localStorage))
      setFolderTarget(null)
      setAppTab('projects')
      setPanel(current => current === 'videos' ? 'captions' : current)
    }} />
  const emptyClips = appTab === 'clips' && !hasSource && !settingsOpen && !folderTarget && <section className="tab-empty" aria-label="Clips">
    <Scissors size={30} aria-hidden="true" />
    <h2>No video open</h2>
    <p>Open a video to cut it into clips, or pick a project you worked on before.</p>
    <div className="tab-empty-actions">
      <button type="button" className="button primary" disabled={projectBusy} onClick={() => { setVisibleHint(null); void chooseVideo() }}>Open a video</button>
      <button type="button" className="button outline" onClick={() => setAppTab('projects')}>Go home</button>
    </div>
  </section>
  const handoffDialog = handoff && <dialog role="dialog" className="shortcut-dialog edit-handoff" aria-label="Opening in Edits"
    ref={node => { if (node && !node.open) node.showModal() }}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); cancelHandoff() }}>
    <h2 className="display-title">Opening in Edits</h2>
    <p>Saving a separate copy of “{handoff.name}”</p>
    <progress aria-label="Preparing short" max={100} value={handoff.percent} />
    <button className="button outline small" disabled={handoff.stopping || handoff.percent === undefined}
      onClick={cancelHandoff}>{handoff.stopping ? 'Canceling…' : 'Cancel'}</button>
  </dialog>
  const workspace = (
  <main hidden={settingsOpen || !hasSource || appTab !== 'clips'} className={`workspace${timelineZoom > 1 ? ' timeline-zoomed' : ''}${sections.length ? ' reviewing' : ''}${hasSource ? ' docked' : ''}${momentsOpen && hasSource ? ' finding' : ''}`}>
    <ClipsRail
      multipleVideos={multipleVideos} items={RAIL}
    />

    <ClipsFindPanel
      agentIssue={agentIssue} clipFrames={clipFrames} multipleVideos={multipleVideos} openAiSettings={openAiSettings}
      setAgentIssue={setAgentIssue}
    />

    <ClipsViewer
      activeDesign={activeDesign} addDesignKey={addDesignKey} changeDesign={changeDesign} clipFrames={clipFrames}
      designEntries={designEntries} designImages={designImages} endPan={endPan} movePan={movePan} nextClip={nextClip}
      objectPosition={objectPosition} previousClip={previousClip} resumeAfterSourceSwap={resumeAfterSourceSwap}
      saveCaptionStyle={saveCaptionStyle} selectedLayerId={selectedLayerId} sequence={sequence}
      sequenceActive={sequenceActive} sequenceKey={sequenceKey} showCaptionEditor={showCaptionEditor}
      startPan={startPan} syncMusic={syncMusic} useProxy={useProxy}
    />

    {hasSource && folderTarget && <div ref={setFolderDock} className="sheet right folder-dock"
      hidden={panel !== 'videos'} />}

    <ClipsListPanel
      autoTitles={autoTitles} batchIndices={batchIndices} clearAllClips={clearAllClips}
      clearClipsDisabled={clearClipsDisabled} clipActions={clipActions} clipFrames={clipFrames} clipLocked={clipLocked}
      clipReviewIndex={clipReviewIndex} clipReviewOpen={clipReviewOpen} displayedClips={displayedClips}
      exportKept={exportKept} keptIds={keptIds} markReviewed={markReviewed} playAllClips={playAllClips}
      reviewAt={reviewAt} rowActions={rowActions} saveLinkedVideo={saveLinkedVideo}
      savingLinkedVideo={savingLinkedVideo} titleError={titleError} titleProgress={titleProgress}
      toolbarMenu={toolbarMenu} totalClipSeconds={totalClipSeconds}
    />

    <ClipsCaptionsPanel
      cancelCaptions={cancelCaptions} captionLabel={captionLabel} captionPlayhead={captionPlayhead}
      captionSeek={captionSeek} generateCaptions={generateCaptions} importCaptionFile={importCaptionFile}
      saveCaptionFile={saveCaptionFile} saveCaptions={saveCaptions} saveCaptionStyle={saveCaptionStyle}
      showCaptionEditor={showCaptionEditor} titleProgress={titleProgress}
    />

    <ClipsTranscriptPanel
      applyTranscriptEdit={applyTranscriptEdit} listening={listening} listenToVideoStable={listenToVideoStable}
      musicSourceRevision={musicSourceRevision} previewTranscriptCut={previewTranscriptCut} transcript={transcript}
      transcriptLocked={transcriptLocked} transcriptSegments={transcriptSegments} unheard={unheard}
    />
    <ClipsFramePanel
      sequenceActive={sequenceActive} setClipSpeed={setClipSpeed}
    />

    <ClipsColorPanel
      clipFrames={clipFrames} setClipColor={setClipColor}
    />
    <ClipsMusicPanel
      changeMusic={changeMusic} changeMusicMix={changeMusicMix} importedTracks={importedTracks}
      importMusic={importMusic} musicSourceRevision={musicSourceRevision} playMusicMix={playMusicMix}
      refreshKainoTrack={refreshKainoTrack} removeImportedMusic={removeImportedMusic}
    />
    <ClipsBookendsPanel
      changeBookend={changeBookend} musicSourceRevision={musicSourceRevision} playSequence={playSequence}
      sequenceKey={sequenceKey}
    />
    <ClipsDesignPanel
      addDesignKey={addDesignKey} addSharedDesign={addSharedDesign} changeDesign={changeDesign}
      copyTextDesign={copyTextDesign} designEntries={designEntries} designImages={designImages}
      importImageDesign={importImageDesign} jumpToDesign={jumpToDesign} musicSourceRevision={musicSourceRevision}
      projectDesignEntries={projectDesignEntries} selectedLayerId={selectedLayerId}
      setSharedAddTarget={setSharedAddTarget} shareDesign={shareDesign} updateDesign={updateDesign}
    />

    <ClipsTimeline
      activeJob={activeJob} activityJobs={activityJobs} deletedRanges={deletedRanges} filmTiles={filmTiles}
      finishTrackDrag={finishTrackDrag} footerRedo={footerRedo} footerUndo={footerUndo} frames={frames}
      labelRowCount={labelRowCount} labelRowOf={labelRowOf} linkPercent={linkPercent}
      listenToVideoStable={listenToVideoStable} moveClipEdgeDrag={moveClipEdgeDrag} moveTrackDrag={moveTrackDrag}
      musicMarks={musicMarks} musicTrack={musicTrack} nextStep={nextStep} overlaps={overlaps}
      overviewTiles={overviewTiles} renameMark={renameMark} scrub={scrub} seekFromRuler={seekFromRuler}
      seekTimeline={seekTimeline} showHint={showHint} soundPeaks={soundPeaks} startClipEdgeDrag={startClipEdgeDrag}
      startPlayheadDrag={startPlayheadDrag} startScrub={startScrub} startTrackDrag={startTrackDrag} status={status}
      timelineCues={timelineCues} timelinePeaks={timelinePeaks}
    />
  </main>
  )
  const clipsDialogs = (
    <>
    <ContextMenu menu={contextMenu} onClose={closeContextMenu} />
    <CommandPalette open={paletteOpen} commands={commands} recentIds={guidance.recentCommandIds} onRun={rememberCommand} onClose={() => setPaletteOpen(false)} />
    <ClipsExportDialog
      addCaptionsFor={addCaptionsFor} cancelClipExport={cancelClipExport} checkedExports={checkedExports}
      exportIsCurrent={exportIsCurrent} exportItems={exportItems} publisher={publisher} startExport={startExport}
    />
    <ShortcutsDialog open={shortcuts} onClose={() => setShortcuts(false)} shortcuts={SHORTCUTS} />
    </>
  )
  return {
    multipleVideos, cancelSpeech, refreshCaptionModel, loadVideo, importVideoLink, chooseVideo, projectBusy,
    openProject, renameProject, duplicateProject, deleteProject, chooseExportFolder, clearExportFolder,
    toggleAutoTitles, transcript, togglePanel, transcribeMedia, openExport, openContextMenu, canExport, nextStep,
    showHint, stepButton, voiceStudio, folderView, emptyClips, handoffDialog, workspace, clipsDialogs,
  }
}
