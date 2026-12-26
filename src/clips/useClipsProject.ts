// The Clips project being edited: saving drafts and the project file, opening a video, a link,
// a saved project or a folder video, and going home, renaming, duplicating or deleting projects.
import { invoke, isTauri } from '@tauri-apps/api/core'
import { confirm, open, save } from '@tauri-apps/plugin-dialog'
import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { CaptionCue } from '../captions'
import { MAX_CLIPS, validRange, type Clip } from '../clip'
import { type Draft, type VideoInfo } from '../clip-draft'
import { playbackClock } from '../editor-store'
import { shotsToClips } from '../folder-shots'
import type { FolderTarget } from '../FolderProject'
import type { LibraryVideo } from '../library'
import { isProjectId, newProjectId, readProjects } from '../projects'
import { episodeLink } from '../publish'
import { clipDocument, openDocument, openedDocument, useClipDocument } from './document-store'
import { saveProjectFile, touchProject } from './drafts'; import { loadProjectFile } from './project-file'
import { EXTENSIONS, message } from './editor-shared'
import { activeProjectId, fileDialog, importLock, linkImportActive, linkSource, nextId, resumeAfterSourceSwap, setPendingLinkSource, setLoading, setPreview, setPreviewAspect, setPreviewPath, setProjectName, setSource, setSourceHasNoAudio, sourceRequest, useSession, videoElement } from './session-store'
import { setCaptionsOpen, setClipActions, setClipReviewOpen, setEditStatus, setMomentsOpen, setNotice, setPanel, setPlaying, setRenaming, setShowGaps, setTimelineStart, setTimelineZoom, setVisibleHint, timelinePanned } from './ui-store'
import { exportLock, selectBusy, setExportBatch, setExportChecked, setExportOpen, useExportState } from './export-store'
import { listenJob, momentCache, playingMoment, setRequestedTitle, setTitleError, setTranscriptRevision, titledClips } from './speech-store'
import { setAppTab, setFormat, setQuality, setSettingsOpen, useApp } from '../app-store'
import { captionEditAt, designTextEdit } from './edit-actions'
import { setPlaybackTime } from './playback-actions'
import { speech } from './speech-queue'
import { captionJob, setCaptionStatus, sharedCaptionStyle } from './caption-store'
import { setMomentPicks, setMoments, setMomentStatus, stopMomentSearch } from './find-store'
import { registerClipActions } from './action-registry'
import { useProjectFiles } from './useProjectFiles'
import { useClipsDraft } from './useClipsDraft'
import { useVideoLink } from './useVideoLink'
import { useFileDrop } from './useFileDrop'

export type ClipsProjectContext = {
  cancelSpeakerSearch: () => void
  clearClipPictures: () => void
  clearFilmstrip: () => void
  importMusicRef: RefObject<(path: string, scope: "project" | "clip") => Promise<void>>
  recovery: Draft | null
  refreshProjects: () => void
  setFolderTarget: Dispatch<SetStateAction<FolderTarget | null>>
  setRecovery: Dispatch<SetStateAction<Draft | null>>
  setSharedAddTarget: Dispatch<SetStateAction<string | null>>
}

export function useClipsProject(context: ClipsProjectContext) {
  const {
    cancelSpeakerSearch, clearClipPictures, clearFilmstrip, importMusicRef, recovery, refreshProjects, setFolderTarget,
    setRecovery, setSharedAddTarget,
  } = context
  const preferences = useApp(state => state.preferences)
  const clips = useClipDocument(state => state.clips)
  const busy = useExportState(selectBusy)
  const source = useSession(state => state.source)
  const preview = useSession(state => state.preview)
  const loading = useSession(state => state.loading)
  const linkProgress = useSession(state => state.linkProgress)
  const video = videoElement

  const { draftRef, diskTimer } = useClipsDraft({})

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

  const { cancelingLink, setCancelingLink, savingLinkedVideo, importVideoLink, saveLinkedVideo } = useVideoLink({
    draftRef, loadVideo, video,
  })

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
      try { draft = await loadProjectFile(id) } catch { /* reported below */ }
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
        saved = await loadProjectFile(video.uuid)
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

  const { renameProject, duplicateProject, deleteProject } = useProjectFiles({ recovery, refreshProjects, saveActiveProject, setRecovery })

  useFileDrop({ importMusicRef, loadVideo })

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
  registerClipActions({
    chooseVideo, deleteProject, duplicateProject, goHome, importVideoLink, loadVideo, openFolderVideo, openProject,
    renameProject, saveActiveProject, saveLinkedVideo, showFolderTranscript
  })
  return {
    cancelingLink, setCancelingLink, savingLinkedVideo, saveActiveProject, loadVideo,
    importVideoLink, saveLinkedVideo, chooseVideo, projectBusy, openProject, openFolderVideo, showFolderTranscript,
    goHome, renameProject, duplicateProject, deleteProject, useProxy,
  }
}
