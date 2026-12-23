// The Clips project being edited: saving drafts and the project file, opening a video, a link,
// a saved project or a folder video, and going home, renaming, duplicating or deleting projects.
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { confirm, open, save } from '@tauri-apps/plugin-dialog'
import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { Bookends } from '../bookends'
import type { CaptionCue, CaptionStyle, CaptionTrack } from '../captions'
import { MAX_CLIPS, validRange, type Clip, type Range } from '../clip'
import { parseDraft, type Draft, type VideoInfo } from '../clip-draft'
import type { EditSnapshot } from '../clip-history'
import type { DesignLayer } from '../design-layers'
import { playbackClock } from '../editor-store'
import { shotsToClips } from '../folder-shots'
import type { FolderTarget } from '../FolderProject'
import type { FramePosition, Framing } from '../framing'
import type { LibraryVideo } from '../library'
import type { Moment, MomentSearchStatus } from '../moments'
import type { Music } from '../music'
import type { Format, Preferences, Quality } from '../preferences'
import {
  cleanProjectName, isProjectId, newProjectId, readProjects, removeProject, uniqueName, upsertProject, writeProjects,
} from '../projects'
import { episodeLink } from '../publish'
import type { Mark } from '../shared/marks'
import { extendReadyFootage } from '../timeline'
import type { AppTab } from '../workspace'
import type { CaptionJob } from './caption-job'
import { clipDocument, mapHistory, openDocument, openedDocument } from './document-store'
import { DRAFT_KEY, draftProject, saveProjectFile, touchProject } from './drafts'
import { EXTENSIONS, message, setKeptRanges, setRange, type ExportBatch, type LinkProgress, type Panel } from './editor-shared'
import type { ListenJob } from './listen'
import type { MomentCache } from './moment-search'
import type { SpeechQueue } from './speech-queue'

export type ClipsProjectContext = {
  activeProjectId: RefObject<string | null>
  busy: boolean
  cancelSpeakerSearch: () => void
  captionEditAt: RefObject<number>
  captionJob: RefObject<CaptionJob | null>
  clearClipPictures: () => void
  clearFilmstrip: () => void
  clips: Clip[]
  designTextEdit: RefObject<{ id: string; at: number; } | null>
  draftCaptions: Record<string, CaptionTrack | undefined>
  draftDesign: DesignLayer[]
  draftFormat: Format
  draftFraming: Framing
  draftQuality: Quality
  exportLock: RefObject<boolean>
  fileDialog: RefObject<boolean>
  importLock: RefObject<boolean>
  importMusicRef: RefObject<(path: string, scope: "project" | "clip") => Promise<void>>
  keptRanges: Range[]
  linkProgress: LinkProgress | null
  listenJob: RefObject<ListenJob | null>
  loading: boolean
  marks: Mark[]
  momentCache: RefObject<MomentCache>
  nextId: RefObject<number>
  panel: "frame" | "captions" | "design" | "music" | "bookends" | "color" | "videos" | "transcript"
  playingMoment: RefObject<Moment | null>
  positions: Record<Format, FramePosition>
  preferences: Preferences
  preview: "preparing" | "direct" | "proxy" | "unavailable"
  projectBookends: Bookends
  projectMusic: Music | null
  range: Range
  recovery: Draft | null
  refreshProjects: () => void
  reviewClipId: number | null
  sections: Range[]
  selectedClipRef: RefObject<Clip | undefined>
  setAppTab: Dispatch<SetStateAction<AppTab>>
  setCaptionsOpen: (open: boolean) => void
  setCaptionStatus: Dispatch<SetStateAction<{ key: string; text: string; } | null>>
  setClipActions: Dispatch<SetStateAction<number | null>>
  setClipReviewOpen: Dispatch<SetStateAction<boolean>>
  setDragging: Dispatch<SetStateAction<boolean>>
  setEditStatus: Dispatch<SetStateAction<string>>
  setExportBatch: Dispatch<SetStateAction<ExportBatch | null>>
  setExportChecked: Dispatch<SetStateAction<Set<number> | null>>
  setExportOpen: Dispatch<SetStateAction<boolean>>
  setFolderTarget: Dispatch<SetStateAction<FolderTarget | null>>
  setFormat: Dispatch<SetStateAction<Format>>
  setLinkProgress: Dispatch<SetStateAction<LinkProgress | null>>
  setLoading: Dispatch<SetStateAction<boolean>>
  setMomentPicks: Dispatch<SetStateAction<Set<string>>>
  setMoments: Dispatch<SetStateAction<Moment[]>>
  setMomentsOpen: Dispatch<SetStateAction<boolean>>
  setMomentStatus: Dispatch<SetStateAction<MomentSearchStatus>>
  setNotice: Dispatch<SetStateAction<string>>
  setPanel: (next: Panel | ((current: Panel) => Panel)) => void
  setPlaybackTime: (value: number) => void
  setPlaying: Dispatch<SetStateAction<boolean>>
  setPreview: Dispatch<SetStateAction<"preparing" | "direct" | "proxy" | "unavailable">>
  setPreviewAspect: Dispatch<SetStateAction<number>>
  setPreviewPath: Dispatch<SetStateAction<string>>
  setProjectName: Dispatch<SetStateAction<string>>
  setQuality: Dispatch<SetStateAction<Quality>>
  setRecovery: Dispatch<SetStateAction<Draft | null>>
  setRenaming: Dispatch<SetStateAction<number | null>>
  setRequestedTitle: Dispatch<SetStateAction<{ id: number; sourceRevision: number; } | null>>
  setSettingsOpen: Dispatch<SetStateAction<boolean>>
  setSharedAddTarget: Dispatch<SetStateAction<string | null>>
  setShowGaps: Dispatch<SetStateAction<boolean | null>>
  setSource: Dispatch<SetStateAction<VideoInfo | null>>
  setSourceHasNoAudio: Dispatch<SetStateAction<boolean>>
  setTimelineStart: Dispatch<SetStateAction<number>>
  setTimelineZoom: Dispatch<SetStateAction<number>>
  setTitleError: Dispatch<SetStateAction<string>>
  setTranscriptRevision: Dispatch<SetStateAction<number>>
  setVisibleHint: Dispatch<SetStateAction<"import" | "transcribe" | "split" | "tighten" | "export" | null>>
  sharedCaptionStyle: RefObject<CaptionStyle | null>
  sharedDesign: DesignLayer[]
  source: VideoInfo | null
  sourceRequest: RefObject<number>
  speech: SpeechQueue
  stopMomentSearch: () => void
  timelinePanned: RefObject<boolean>
  titledClips: RefObject<Set<string>>
  transcriptRevision: number
  video: RefObject<HTMLVideoElement | null>
}

export function useClipsProject(context: ClipsProjectContext) {
  const {
    activeProjectId, busy, cancelSpeakerSearch, captionEditAt, captionJob, clearClipPictures, clearFilmstrip, clips,
    designTextEdit, draftCaptions, draftDesign, draftFormat, draftFraming, draftQuality, exportLock, fileDialog,
    importLock, importMusicRef, keptRanges, linkProgress, listenJob, loading, marks, momentCache, nextId, panel,
    playingMoment, positions, preferences, preview, projectBookends, projectMusic, range, recovery, refreshProjects,
    reviewClipId, sections, selectedClipRef, setAppTab, setCaptionsOpen, setCaptionStatus, setClipActions,
    setClipReviewOpen, setDragging, setEditStatus, setExportBatch, setExportChecked, setExportOpen, setFolderTarget,
    setFormat, setLinkProgress, setLoading, setMomentPicks, setMoments, setMomentsOpen, setMomentStatus, setNotice,
    setPanel, setPlaybackTime, setPlaying, setPreview, setPreviewAspect, setPreviewPath, setProjectName, setQuality,
    setRecovery, setRenaming, setRequestedTitle, setSettingsOpen, setSharedAddTarget, setShowGaps, setSource,
    setSourceHasNoAudio, setTimelineStart, setTimelineZoom, setTitleError, setTranscriptRevision, setVisibleHint,
    sharedCaptionStyle, sharedDesign, source, sourceRequest, speech, stopMomentSearch, timelinePanned, titledClips,
    transcriptRevision, video,
  } = context
  const [pendingLinkSource, setPendingLinkSource] = useState<{ path: string; first: string } | null>(null)
  const [swappingLinkSource, setSwappingLinkSource] = useState(false)
  const linkSource = useRef<{ first: string; current: string } | null>(null)
  const linkImportActive = useRef(false)
  const [cancelingLink, setCancelingLink] = useState(false)
  const [savingLinkedVideo, setSavingLinkedVideo] = useState(false)
  const resumeAfterSourceSwap = useRef(false)

  // Drafts can contain hundreds of thousands of caption characters. Serialize
  // them at most once per burst of edits instead of on every pointer move.
  const draftTimer = useRef<number | null>(null)
  const draftRef = useRef<Draft | null>(null)
  const diskTimer = useRef<number | null>(null)
  useEffect(() => {
    if (!source || !activeProjectId.current) return
    draftRef.current = {
      version: 2, projectId: activeProjectId.current, source, range, clips, sections, keptRanges, playhead: playbackClock.get(), format: draftFormat, quality: draftQuality,
      reviewClipId,
      framing: draftFraming, positions, captions: draftCaptions, captionStyle: sharedCaptionStyle.current,
      design: draftDesign,
      sharedDesign,
      ...(marks.length ? { marks } : {}),
      transcript: momentCache.current.revision === sourceRequest.current && momentCache.current.batches.length ? momentCache.current.batches : undefined,
      music: projectMusic,
      bookends: projectBookends,
    }
    if (draftTimer.current !== null) window.clearTimeout(draftTimer.current)
    draftTimer.current = window.setTimeout(() => {
      draftTimer.current = null
      try {
        const draft = draftRef.current
        if (draft) {
          const playhead = playbackClock.get()
          localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, playhead }))
          draft.playhead = playhead
          touchProject(draftProject(draft, draft.projectId!))
          // The project's own file is written a little less often than the working draft.
          if (diskTimer.current !== null) window.clearTimeout(diskTimer.current)
          diskTimer.current = window.setTimeout(() => {
            diskTimer.current = null
            if (draftRef.current) void saveProjectFile({ ...draftRef.current, playhead: playbackClock.get() })
          }, 3000)
        }
      } catch {
        setNotice('Draft recovery could not save your latest edits.')
      }
    }, 400)
  }, [source, range, clips, sections, keptRanges, draftFormat, draftQuality, draftFraming, positions, draftCaptions, draftDesign, sharedDesign, marks, projectMusic, projectBookends, transcriptRevision, reviewClipId])
  useEffect(() => {
    const flush = () => {
      const draft = draftRef.current
      const playhead = playbackClock.get()
      if (!draft || (draftTimer.current === null && draft.playhead === playhead)) return
      if (draftTimer.current !== null) window.clearTimeout(draftTimer.current)
      draftTimer.current = null
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, playhead }))
        draft.playhead = playhead
      } catch {
        // The user is leaving; there is no UI left to report this to.
      }
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', onVisibility)
    const checkpoint = window.setInterval(flush, 5000)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearInterval(checkpoint)
      flush()
    }
  }, [])

  /** Writes the project being edited to its file, so switching away never loses the latest edits. */
  const saveActiveProject = useCallback(async () => {
    const draft = draftRef.current
    if (!draft) return
    if (diskTimer.current !== null) { window.clearTimeout(diskTimer.current); diskTimer.current = null }
    if (isTauri() && !await saveProjectFile({ ...draft, playhead: playbackClock.get() })) {
      throw new Error('Could not save the current project. Free some space before switching videos.')
    }
  }, [])

  // Opening a video without a saved draft starts a new project; the project being left is already saved.
  const loadVideo = useCallback(async (path: string, draft?: Draft, replacementConfirmed = false, importedUrl?: string, seed?: { projectId: string; clips: Clip[] }, folderPlayback?: boolean) => {
    if (exportLock.current || importLock.current || (linkImportActive.current && !replacementConfirmed)) return false
    importLock.current = true
    try {
      setLoading(true)
      setNotice('')
      setEditStatus('')
      await saveActiveProject()
      const info = await invoke<VideoInfo>('open_video', { path, expected: draft?.source })
      const projectId = draft && isProjectId(draft.projectId) ? draft.projectId : seed?.projectId ?? newProjectId()
      const startClips = draft?.clips ?? seed?.clips ?? []
      const project = touchProject({ id: projectId, sourceName: info.name, sourcePath: info.path, duration: info.duration, clips: startClips.length })
      resumeAfterSourceSwap.current = folderPlayback ?? false
      if (folderPlayback === undefined) {
        setFolderTarget(null)
        setPanel(current => current === 'videos' ? 'captions' : current)
      }
      activeProjectId.current = projectId
      setProjectName(project.name)
      refreshProjects()
      ++sourceRequest.current
      cancelSpeakerSearch()
      captionEditAt.current = 0
      designTextEdit.current = null
      stopMomentSearch()
      momentCache.current = { revision: sourceRequest.current,
        batches: Array.isArray(draft?.transcript) ? draft.transcript.filter(batch => batch && batch.range && validRange(batch.range, info.duration) && Array.isArray(batch.cues)) : [],
        matches: new Map() }
      setMoments([])
      setMomentStatus('')
      setMomentsOpen(false)
      setMomentPicks(new Set())
      setPanel(current => folderPlayback !== undefined ? 'videos' : draft ? null : current)
      setExportOpen(false)
      setExportChecked(null)
      playingMoment.current = null
      setRecovery(null)
      if (captionJob.current && !captionJob.current.cancelled) captionJob.current.cancelled = true
      if (listenJob.current) listenJob.current.canceled = true
      if (speech.owner() && speech.owner() !== 'folder') void invoke('cancel_captions').catch(() => {})
      if (video.current) {
        video.current.pause()
        if (video.current.readyState > 0) video.current.currentTime = 0
      }
      const episodeUrl = episodeLink(importedUrl ?? draft?.source.episodeUrl)
      setSource(episodeUrl ? { ...info, episodeUrl, episodeProjectId: draft?.source.episodeProjectId ?? crypto.randomUUID() } : info)
      // A project opened from Home opens in Clips; one opened from anywhere else stays where it is.
      setAppTab(tab => tab === 'projects' && folderPlayback === undefined ? 'clips' : tab)
      setSourceHasNoAudio(false)
      setPreviewPath(info.path)
      setPreview('direct')
      setPreviewAspect(0)
      if (draft) {
        setFormat(draft.format)
        setQuality(draft.quality)
      } else {
        setFormat(preferences.defaultFormat)
        setQuality(preferences.defaultQuality)
      }
      openDocument(openedDocument(info.duration, draft, startClips, clipDocument.getState().framing))
      const savedPlayhead = draft?.playhead ?? 0
      setPlaybackTime(Number.isFinite(savedPlayhead) ? Math.min(info.duration, Math.max(0, savedPlayhead)) : 0)
      timelinePanned.current = false
      setShowGaps(null)
      setTimelineZoom(1)
      setTimelineStart(0)
      setPlaying(false)
      setClipReviewOpen(Boolean(draft?.reviewClipId && draft.clips.length))
      setSharedAddTarget(null)
      setClipActions(null)
      nextId.current = Math.max(0, ...startClips.map(clip => clip.id)) + 1
      setRenaming(null)
      setRequestedTitle(null)
      setTitleError('')
      titledClips.current.clear()
      clearClipPictures()
      setCaptionsOpen(false)
      setCaptionStatus(null)
      sharedCaptionStyle.current = draft?.captionStyle ?? null
      clearFilmstrip()
      setExportBatch(null)
      if (draft && info.partial) {
        linkSource.current = { first: info.path, current: info.path }
        void invoke<string | null>('completed_linked_video', { previousPath: info.path })
          .then(path => { if (path && linkSource.current?.first === info.path) setPendingLinkSource({ path, first: info.path }) })
          .catch(() => {})
      }
      return true
    } catch (error) {
      setNotice(message(error))
      return false
    } finally {
      importLock.current = false
      setLoading(false)
    }
  }, [saveActiveProject, refreshProjects, setPlaybackTime, preferences.defaultFormat, preferences.defaultQuality, cancelSpeakerSearch])

  const importVideoLink = async (url: string) => {
    if (exportLock.current || importLock.current || fileDialog.current || linkImportActive.current) return
    if (!isTauri()) {
      setNotice('Open the MiniVidCut desktop app to import a link.')
      return
    }
    linkImportActive.current = true
    const previousDraft = draftRef.current
    let path: string | undefined
    let previewPath: string | undefined
    let openingPreview: Promise<boolean> | undefined
    let receivingProgress = true
    try {
      setNotice('')
      setLinkProgress({ received: 0, total: null })
      const progress = new Channel<LinkProgress>()
      progress.onmessage = progress => {
        if (!receivingProgress) return
        setLinkProgress(current => ({ ...progress, duration: progress.duration ?? current?.duration }))
        if (!progress.preview) return
        const ready = progress.preview
        if (openingPreview && previewPath) {
          const first = previewPath
          void openingPreview.then(opened => {
            if (opened && receivingProgress) setPendingLinkSource({ path: ready, first })
          })
        } else if (!exportLock.current && draftRef.current === previousDraft) {
          previewPath = ready
          openingPreview = loadVideo(ready, undefined, true, url).then(opened => {
            if (opened) linkSource.current = { first: ready, current: ready }
            return opened
          })
        }
      }
      path = await invoke<string>('download_link_video', { url, progress })
      if (await openingPreview && previewPath) {
        setPendingLinkSource({ path, first: previewPath })
        return
      }
      if (draftRef.current !== previousDraft && !await confirm('Replace the video and the edits made during the download?', {
        title: 'Replace video?', kind: 'warning', okLabel: 'Replace video',
      })) return
    } catch (error) {
      await openingPreview
      setNotice(message(error))
    } finally {
      receivingProgress = false
      setLinkProgress(null)
      setCancelingLink(false)
      linkImportActive.current = false
    }
    if (path) await loadVideo(path, undefined, true, url)
  }

  useEffect(() => {
    if (!pendingLinkSource || swappingLinkSource || busy || loading || preview === 'preparing' ||
      exportLock.current || importLock.current) return
    setPendingLinkSource(null)
    const active = linkSource.current
    if (!source || !active || active.first !== pendingLinkSource.first || source.path !== active.current ||
      source.path === pendingLinkSource.path) return
    importLock.current = true
    setSwappingLinkSource(true)
    const previous = source
    const confirmSource = async () => {
      try {
        const next = await invoke<VideoInfo>('advance_linked_video', { path: pendingLinkSource.path, previousPath: previous.path })
        linkSource.current = next.partial ? { ...active, current: next.path } : null
        if (momentCache.current.revision === sourceRequest.current) momentCache.current.revision++
        ++sourceRequest.current
        resumeAfterSourceSwap.current = video.current?.paused === false
        setPreviewPath(next.path)
        setPreview('direct')
        setSource({ ...next, episodeUrl: previous.episodeUrl, episodeProjectId: previous.episodeProjectId })
        const extend = (range: Range, keptRanges: Range[]) => extendReadyFootage(range, keptRanges, previous.duration, next.duration)
        setRange(current => extend(current, []).range)
        setKeptRanges(current => extend({ start: 0, end: 0 }, current).keptRanges)
        const extendHistory = (state: EditSnapshot) => ({ ...state, ...extend(state.range, state.keptRanges) })
        mapHistory(extendHistory)
      } catch (error) {
        setNotice(message(error))
      } finally {
        importLock.current = false
        setSwappingLinkSource(false)
      }
    }
    void confirmSource()
  }, [pendingLinkSource, swappingLinkSource, busy, loading, preview, source])

  const saveLinkedVideo = async () => {
    if (!source?.linked || source.partial || exportLock.current || importLock.current || fileDialog.current || preview === 'preparing') return
    importLock.current = true
    setSavingLinkedVideo(true)
    try {
      const destination = await save({
        title: 'Download video', defaultPath: source.name,
        filters: [{ name: 'Video file', extensions: [source.path.split('.').at(-1) ?? 'mp4'] }],
      })
      if (!destination) return
      const next = await invoke<VideoInfo>('save_linked_video', { path: source.path, destination })
      if (preview === 'direct') {
        resumeAfterSourceSwap.current = video.current?.paused === false
        setPreviewPath(next.path)
      }
      setSource({ ...next, episodeUrl: source.episodeUrl, episodeProjectId: source.episodeProjectId })
      setNotice('Video saved. The current edit now uses the saved copy.')
    } catch (error) {
      setNotice(message(error))
    } finally {
      setSavingLinkedVideo(false)
      importLock.current = false
    }
  }

  const chooseVideo = useCallback(async (draft?: Draft) => {
    if (fileDialog.current || exportLock.current || importLock.current || linkImportActive.current) return
    if (!isTauri()) {
      setNotice('Open MiniVidCut as a desktop app to choose a local video.')
      return
    }
    fileDialog.current = true
    try {
      const path = await open({ title: draft ? 'Locate the draft video' : 'Open video', filters: [{ name: 'Video files', extensions: EXTENSIONS }] })
      if (path) await loadVideo(path, draft)
    } catch (error) {
      setNotice(message(error))
    } finally {
      fileDialog.current = false
    }
  }, [loadVideo])

  const projectBusy = busy || loading || Boolean(linkProgress)

  const openProject = useCallback(async (id: string) => {
    if (exportLock.current || importLock.current || fileDialog.current || linkImportActive.current) return
    if (id === activeProjectId.current) return
    let draft: Draft | null = null
    if (recovery?.projectId === id) draft = recovery
    else if (isTauri()) {
      try { draft = parseDraft(await invoke<string | null>('project_load', { id })) } catch { /* reported below */ }
    }
    if (!draft) {
      setNotice('This project’s saved edits could not be found.')
      return
    }
    const resumed = { ...draft, projectId: id }
    if (await loadVideo(resumed.source.path, resumed)) return
    if (importLock.current || exportLock.current) return
    const name = readProjects(localStorage).find(project => project.id === id)?.name ?? 'This project'
    if (await confirm(`${name}’s video could not be opened. It may have been moved or deleted. Locate it now?`, {
      title: 'Video not found', kind: 'warning', okLabel: 'Locate video',
    })) await chooseVideo(resumed)
  }, [recovery, loadVideo, chooseVideo])

  /**
   * Opens a video from a folder project. The project's id is the video's own ID, so
   * it comes back with its edits each time, and shots the AI picked arrive as clips.
   */
  const openFolderVideo = useCallback(async (path: string, video: LibraryVideo, play: boolean) => {
    let saved: Draft | null = null
    if (isTauri()) {
      const raw = await invoke<string | null>('project_load', { id: video.uuid })
      if (raw !== null) {
        saved = parseDraft(raw)
        if (!saved || (saved.projectId && saved.projectId !== video.uuid)) {
          throw new Error('The saved edits could not be read. Opening this video would risk overwriting them.')
        }
      }
    }
    setVisibleHint(null)
    if (saved) {
      const firstId = Math.max(0, ...saved.clips.map(clip => clip.id)) + 1
      // A shot that lands on footage already clipped is a repeat, not a new idea.
      const fresh = (video.shots ?? []).filter(shot => !saved.clips.some(clip => shot.start < clip.end && shot.end > clip.start))
      const added = shotsToClips(fresh, firstId, saved.source.duration)
      if (saved.clips.length + added.length > MAX_CLIPS) throw new Error('This video has too many pending clips. Free space in its saved clips first.')
      return loadVideo(path, { ...saved, projectId: video.uuid, source: { ...saved.source, path }, clips: [...saved.clips, ...added] }, false, undefined, undefined, play)
    }
    return loadVideo(path, undefined, false, undefined, { projectId: video.uuid, clips: shotsToClips(video.shots ?? [], 1, video.duration) }, play)
  }, [loadVideo])

  const showFolderTranscript = useCallback((id: string, cues: CaptionCue[]) => {
    if (activeProjectId.current !== id || !source || !cues.length) return
    momentCache.current.batches = [{ range: { start: 0, end: source.duration }, cues }]
    setTranscriptRevision(value => value + 1)
  }, [source])

  /** Saves the project and goes back to Home. The open video stays loaded in Clips, so coming back to it is instant. */
  const goHome = useCallback(async () => {
    if (exportLock.current || importLock.current || linkImportActive.current) return
    importLock.current = true
    try {
      await saveActiveProject()
      refreshProjects()
      video.current?.pause()
      setSettingsOpen(false)
      setAppTab('projects')
    } catch (error) {
      setNotice(message(error))
    } finally {
      importLock.current = false
    }
  }, [saveActiveProject, refreshProjects])

  const renameProject = useCallback((id: string, name: string) => {
    const list = readProjects(localStorage)
    const project = list.find(item => item.id === id)
    const next = cleanProjectName(name)
    if (!project || !next || next === project.name) return
    const unique = uniqueName(next, list.map(item => item.name), project.name)
    writeProjects(localStorage, upsertProject(list, { ...project, name: unique, updatedAt: project.updatedAt }))
    if (id === activeProjectId.current) setProjectName(unique)
    refreshProjects()
  }, [refreshProjects])

  const duplicateProject = useCallback(async (id: string) => {
    if (!isTauri()) return
    const list = readProjects(localStorage)
    const project = list.find(item => item.id === id)
    if (!project) return
    if (id === activeProjectId.current) {
      try { await saveActiveProject() } catch (error) { setNotice(message(error)); return }
    }
    let raw: string | null = null
    try { raw = await invoke<string | null>('project_load', { id }) } catch { /* reported below */ }
    const original = parseDraft(raw)
    if (!original) {
      setNotice('This project could not be duplicated because its saved edits could not be found.')
      return
    }
    const copyId = newProjectId()
    const copy = { ...original, projectId: copyId }
    if (!await saveProjectFile(copy)) {
      setNotice('The project could not be duplicated.')
      return
    }
    const now = Date.now()
    writeProjects(localStorage, upsertProject(list, {
      ...project, id: copyId, name: uniqueName(cleanProjectName(`${project.name} copy`), list.map(item => item.name)),
      createdAt: now, updatedAt: now,
    }))
    refreshProjects()
    setNotice(`Duplicated ${project.name}.`)
  }, [saveActiveProject, refreshProjects])

  const deleteProject = useCallback(async (id: string) => {
    const project = readProjects(localStorage).find(item => item.id === id)
    if (!project || exportLock.current || importLock.current) return
    if (id === activeProjectId.current) return
    if (!await confirm(`Delete “${project.name}”? Its clips, captions and edits are removed. Your video file and exported clips are not touched.`, {
      title: 'Delete project?', kind: 'warning', okLabel: 'Delete project',
    })) return
    if (isTauri()) {
      try { await invoke('project_delete', { id }) } catch (error) { setNotice(message(error)); return }
    }
    writeProjects(localStorage, removeProject(readProjects(localStorage), id))
    if (recovery?.projectId === id) {
      // The editor's own copy would bring the project back at the next launch.
      localStorage.removeItem(DRAFT_KEY)
      setRecovery(null)
    }
    refreshProjects()
  }, [recovery, refreshProjects])

  useEffect(() => {
    if (!isTauri()) return
    let disposed = false
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (disposed || exportLock.current) return
      setDragging(payload.type === 'enter' || payload.type === 'over')
      if (payload.type === 'drop') {
        if (panel === 'music') {
          if (payload.paths.length !== 1) setNotice('Drop one audio file at a time.')
          else void importMusicRef.current(payload.paths[0], selectedClipRef.current ? 'clip' : 'project')
          return
        }
        if (payload.paths.length !== 1) setNotice('Drop one video at a time.')
        else void loadVideo(payload.paths[0])
      }
    })
    return () => {
      disposed = true
      void listener.then(unlisten => unlisten())
    }
  }, [loadVideo, panel])

  const useProxy = async () => {
    if (!source || preview === 'preparing' || preview === 'unavailable') return
    if (preview === 'proxy') {
      setPreview('unavailable')
      return
    }
    const request = sourceRequest.current
    setPreview('preparing')
    try {
      const path = await invoke<string>('prepare_preview', { path: source.path })
      if (request !== sourceRequest.current) return
      setPreviewPath(path)
      setPreview('proxy')
    } catch (error) {
      if (request !== sourceRequest.current) return
      setNotice(message(error))
      setPreview('unavailable')
    }
  }
  return {
    cancelingLink, setCancelingLink, savingLinkedVideo, resumeAfterSourceSwap, saveActiveProject, loadVideo,
    importVideoLink, saveLinkedVideo, chooseVideo, projectBusy, openProject, openFolderVideo, showFolderTranscript,
    goHome, renameProject, duplicateProject, deleteProject, useProxy,
  }
}
