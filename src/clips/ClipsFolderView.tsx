// // A folder of videos open in Clips: its video list, search across the folder, and opening one video.
import type { Dispatch, SetStateAction } from 'react'
import { setAppTab } from '../app-store'
import { MAX_CLIPS } from '../clip'
import { shotsToClips } from '../folder-shots'
import { FolderProject, type FolderTarget } from '../FolderProject'
import { readLibraries, type LibraryMeta } from '../library'
import { recordEdit } from './edit-actions'
import { setClips } from './editor-shared'
import { setFolderSearch, useFind } from './find-store'
import { setFolderCount, useFolder } from './folder-store'
import { activeProjectId, nextId, selectDuration, selectHasSource, useSession, videoElement } from './session-store'
import { cancelSpeech, withSpeech } from './speech-queue'
import { setPanel, setPlaying } from './ui-store'
import { useClipDocument } from './document-store'
import { clipActions } from './action-registry'
import { useProjectBusy } from './derived'

export type ClipsFolderViewProps = {
  folderTarget: FolderTarget
  openAiSettings: () => void
  setFolders: Dispatch<SetStateAction<LibraryMeta[]>>
  setFolderTarget: Dispatch<SetStateAction<FolderTarget | null>>
}

export function ClipsFolderView(props: ClipsFolderViewProps) {
  const { folderTarget, openAiSettings, setFolders, setFolderTarget } = props
  const folderSearch = useFind(state => state.folderSearch)
  const folderResults = useFolder(state => state.folderResults)
  const folderDock = useFolder(state => state.folderDock)
  const hasSource = useSession(selectHasSource)
  const duration = useSession(selectDuration)
  const clips = useClipDocument(state => state.clips)
  const {
    confirmTitleDownload, goHome, openFolderVideo, saveActiveProject, showFolderTranscript, togglePanel,
  } = clipActions
  const projectBusy = useProjectBusy()
  const video = videoElement
  return (
    <FolderProject target={folderTarget} busy={projectBusy} dock={folderDock}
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
  )
}
