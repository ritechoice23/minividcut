import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { confirm, open } from '@tauri-apps/plugin-dialog'
import { stamp } from './clip'
import type { Clip } from './clip'
import { Settings } from './Settings'
import { useAppUpdate } from './useAppUpdate'
import type { AgentId } from './preferences'
import { ProjectsHome } from './ProjectsHome'
import { FolderProject } from './FolderProject'
import type { FolderTarget } from './FolderProject'
import { readLibraries } from './library'
import { EditsView } from './EditsView'; import { editFromRecording } from './edit-recording'; import type { HandoffFile } from './edit-handoff'
import type { EditAsk, EditRequest } from './EditsView'
import type { EditMeta } from './edit-doc'
import { RecordView } from './recording/RecordView'
import { momentClips } from './recording/studio'
import { canRecord, workspaceTabs } from './workspace'

import { useCapture } from './recording/capabilities'
import { newProjectId, readProjects } from './projects'
import { readDraft, saveProjectFile, startupWork } from './clips/drafts'
import {
  AUTO_TITLES_KEY, TITLE_DOWNLOAD_KEY,
} from './clips/editor-shared'
import { useClipDocument } from './clips/document-store'
import { setAppTab, setPreferences, setRecordingNow, setSettingsOpen, setSettingsSection, useApp } from './app-store'
import { clearExportFolder, selectBusy, useExportState } from './clips/export-store'
import { activeProjectId, selectBaseName, selectDuration, selectHasSource, selectLinkPercent, useSession } from './clips/session-store'
import { setAutoTitles, useSpeech } from './clips/speech-store'
import { setVisibleHint } from './clips/ui-store'
import { AppTopBar } from './AppTopBar'
import { ClipsScreen } from './clips/ClipsScreen'
import { clipActions } from './clips/action-registry'
import { refreshCaptionModel } from './clips/caption-store'
import { useHeardTranscript, useProjectBusy } from './clips/derived'
import { useFolder } from './clips/folder-store'
import { cancelSpeech } from './clips/speech-queue'

export function App() {
  const capture = useCapture()
  const TABS = workspaceTabs(capture)
  const recordable = canRecord(capture)
  const updates = useAppUpdate()
  const settingsOpen = useApp(state => state.settingsOpen)
  // Clips cuts short videos out of long ones; Edits is the multi-track editor. Both stay mounted so neither loses its place.
  const appTab = useApp(state => state.appTab)
  // Record starts on its first visit, then keeps running behind the other tabs.
  const [recordOpened, setRecordOpened] = useState(false)
  const [recordRename, setRecordRename] = useState(0)
  useEffect(() => { if (appTab === 'record') setRecordOpened(true) }, [appTab])
  const showRecord = useCallback(() => { setAppTab('record'); setSettingsOpen(false) }, [])
  // The Edits tab keeps its own list and documents; the home screen asks it to start, open or delete one.
  const [edits, setEdits] = useState<EditMeta[]>([])
  const [editRequest, setEditRequest] = useState<EditRequest | null>(null)
  const editToken = useRef(0)
  const askEdits = useCallback((ask: EditAsk, show = true) => {
    editToken.current += 1
    setEditRequest({ ...ask, token: editToken.current })
    if (show) { setAppTab('edits'); setSettingsOpen(false) }
  }, [])
  // Where the Edits tab puts its title in the top bar, so the title sits in the same place on every tab.
  const [titleHost, setTitleHost] = useState<HTMLElement | null>(null)
  /** Where the Edits view hangs the edit's name, in the middle of the bar, and its Export, after the gear. */
  const [crumbHost, setCrumbHost] = useState<HTMLElement | null>(null)
  const [actionHost, setActionHost] = useState<HTMLElement | null>(null)
  const settingsSection = useApp(state => state.settingsSection)
  /** The assistant whose sign-in stopped working during the last search. */
  const [agentIssue, setAgentIssue] = useState<AgentId | null>(null)
  const openAiSettings = () => { setSettingsSection('ai'); setSettingsOpen(true) }
  const [startup] = useState(startupWork)
  const [recovery, setRecovery] = useState(startup.draft)
  const [projects, setProjects] = useState(startup.projects)
  const [renameSignal, setRenameSignal] = useState(0)
  const projectName = useSession(state => state.projectName)
  const [folderTarget, setFolderTarget] = useState<FolderTarget | null>(null)
  const [folders, setFolders] = useState(() => readLibraries(localStorage))
  const refreshProjects = useCallback(() => setProjects(readProjects(localStorage)), [])
  // Clip counts on Home come from the list, which edits update in storage while Clips is open.
  useEffect(() => { if (appTab === 'projects') refreshProjects() }, [appTab, refreshProjects])
  // The saved copy of last session's work may be older than the editor's own draft.
  useEffect(() => { if (startup.draft) void saveProjectFile(startup.draft) }, [startup])
  // Videos imported from links are kept only for the saved draft. Folders newer than an hour are left alone.
  useEffect(() => {
    if (isTauri()) {
      const keep = [...readProjects(localStorage).map(project => project.sourcePath), readDraft()?.source.path].filter(Boolean)
      void invoke('prune_link_videos', { keep }).catch(() => {})
    }
  }, [])
  /** Deleting an edit from the home screen asks first, like deleting a project. */
  const deleteEdit = useCallback(async (id: string) => {
    const edit = edits.find(item => item.id === id)
    if (!edit) return
    if (!await confirm(`Delete “${edit.name}”? Its timeline is removed. The files it uses are not touched.`, {
      title: 'Delete edit?', kind: 'warning', okLabel: 'Delete edit',
    })) return
    askEdits({ kind: 'delete', id }, false)
  }, [edits, askEdits])

  // Home includes Settings opened from Home: the bar stays plain until a workspace is open.
  const onHome = appTab === 'projects'
  const homeStats = [
    projects.length && `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`,
    folders.length && `${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}`,
    edits.length && `${edits.length} ${edits.length === 1 ? 'edit' : 'edits'}`,
  ].filter(Boolean).join(' · ')
  const source = useSession(state => state.source)
  const previewPath = useSession(state => state.previewPath)
  const loading = useSession(state => state.loading)
  const linkProgress = useSession(state => state.linkProgress)
  const linkPercent = useSession(selectLinkPercent)
  const duration = useSession(selectDuration)
  const hasSource = useSession(selectHasSource)
  const baseName = useSession(selectBaseName)
  const clips = useClipDocument(state => state.clips)
  const preferences = useApp(state => state.preferences)
  const autoTitles = useSpeech(state => state.autoTitles)
  const exportFolder = useExportState(state => state.exportFolder)
  const busy = useExportState(selectBusy)
  const {
    chooseExportFolder, chooseVideo, deleteProject, duplicateProject, importVideoLink, loadVideo, openContextMenu,
    openProject, renameProject, toggleAutoTitles, transcribeMedia,
  } = clipActions
  const projectBusy = useProjectBusy()
  const transcript = useHeardTranscript()
  const multipleVideos = useFolder(state => Boolean(folderTarget) && state.folderCount > 1)

  return (
    <div className="app" onContextMenu={openContextMenu}>
      <AppTopBar
        folderTarget={folderTarget} homeStats={homeStats} linkPercent={linkPercent}
        multipleVideos={multipleVideos} onHome={onHome} projectBusy={projectBusy}
        renameProject={renameProject} renameSignal={renameSignal} setActionHost={setActionHost}
        setCrumbHost={setCrumbHost} setTitleHost={setTitleHost} tabs={TABS}
        updates={updates}
      />
      <Settings open={settingsOpen} onClose={() => { setSettingsOpen(false); setSettingsSection(undefined) }} section={settingsSection} update={updates}
        preferences={preferences} onPreferences={setPreferences} projectName={source ? projectName || baseName : ''} projectMeta={source ? `${stamp(duration)} · ${clips.length} ${clips.length === 1 ? 'clip' : 'clips'}` : ''}
        autoTitles={autoTitles} onToggleAutoTitles={() => void toggleAutoTitles()}
        exportFolder={exportFolder} onChooseExportFolder={() => void chooseExportFolder()} onClearExportFolder={clearExportFolder}
        onModelsChanged={(removed) => {
          if (removed) {
            localStorage.removeItem(TITLE_DOWNLOAD_KEY)
            localStorage.removeItem(AUTO_TITLES_KEY)
            setAutoTitles(false)
          }
          void refreshCaptionModel().catch(() => {})
        }} />
      {appTab === 'projects' && !settingsOpen && <ProjectsHome projects={projects} folders={folders} edits={edits} busy={projectBusy} recording={recordable}
        onNewFolder={() => { setFolderTarget({ kind: 'new' }); setAppTab('clips') }} onOpenFolder={id => { setFolderTarget({ kind: 'open', id }); setAppTab('clips') }}
        status={loading ? 'Opening video…' : linkProgress ? 'Preparing video… Editing opens as soon as footage is ready.' : ''}
        onNew={() => { setVisibleHint(null); void chooseVideo() }} onOpenLink={url => void importVideoLink(url)}
        onRecord={showRecord} onNewEdit={() => askEdits({ kind: 'new' })} onOpenEdit={id => askEdits({ kind: 'open', id })}
        onDeleteEdit={id => void deleteEdit(id)}
        onOpen={id => { if (id === activeProjectId.current && hasSource) setAppTab('clips'); else void openProject(id) }} onRename={renameProject}
        onDuplicate={id => void duplicateProject(id)} onDelete={id => void deleteProject(id)} />}
      {recordOpened && <RecordView hidden={settingsOpen || appTab !== 'record'} titleHost={titleHost} exporting={busy} renameSignal={recordRename}
        onActive={setRecordingNow} onShow={showRecord} onEdit={async (path, marks) => askEdits({ kind: 'clip', draft: editFromRecording({ id: crypto.randomUUID(), now: Date.now() }, await invoke<HandoffFile>('probe_media', { path }), marks) })} onOpenInClips={(path, marks, length) => void loadVideo(path, undefined, false, undefined, marks.length ? { projectId: newProjectId(), clips: momentClips(marks, length) } : undefined).then(opened => { if (opened) setAppTab('clips') })} />}
      <EditsView hidden={settingsOpen || appTab !== 'edits'} titleHost={titleHost} crumbHost={crumbHost} actionHost={actionHost} fromClips={source ? { path: source.path, name: source.name, duration: source.duration, width: source.width, height: source.height, previewPath, transcript } : null}
        preferences={preferences} request={editRequest} onList={setEdits} onPreferences={setPreferences} onOpenAiSettings={openAiSettings}
        onTranscribe={transcribeMedia} onCancelTranscribe={() => cancelSpeech('edits')} onOpenProjects={() => setAppTab('projects')} />
      <ClipsScreen
        agentIssue={agentIssue} askEdits={askEdits} folderTarget={folderTarget} openAiSettings={openAiSettings} recovery={recovery} refreshProjects={refreshProjects} setAgentIssue={setAgentIssue} setFolders={setFolders} setFolderTarget={setFolderTarget} setRecordRename={setRecordRename} setRecovery={setRecovery} setRenameSignal={setRenameSignal} showRecord={showRecord} TABS={TABS} updates={updates}
      />

    </div>
  )
}
