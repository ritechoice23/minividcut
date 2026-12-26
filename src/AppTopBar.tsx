// The window's top bar: the app tabs, the open project's title, search, settings, the next
// step button and the window controls.
import { MOD } from './shared/keys.ts'
import { ArrowDownToLine, MessageSquare, Scissors, Search, Settings as SettingsIcon } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import { EDITOR_ACTIVITY_ID } from './ActivityPanel'
import { stamp } from './clip'
import { message } from './clips/editor-shared'
import { WindowControls } from './clips/WindowControls'
import { TIGHTEN_OUTCOME } from './editor-guidance'
import type { FolderTarget } from './FolderProject'
import { openFeedback } from './feedback'
import { FeedbackDialog } from './FeedbackDialog'
import { ProjectTitle } from './ProjectTitle'
import { UpdatePrompt } from './UpdatePrompt'
import type { AppUpdate } from './useAppUpdate'
import { TAB_LABELS, type AppTab } from './workspace'
import { activeProjectId, selectBaseName, selectDuration, selectHasSource, useSession } from './clips/session-store'
import { setMomentsOpen, setNotice, setPaletteOpen, setVisibleHint, useUi } from './clips/ui-store'
import { selectBusy, useExportState } from './clips/export-store'
import { useClipDocument } from './clips/document-store'
import { setAppTab, setSettingsOpen, useApp } from './app-store'
import { useExportSummary } from './clips/derived'
import { clipActions } from './clips/action-registry'
import { useCanExport } from './clips/derived'
import { useShowHint, useStepButton } from './clips/useClipGuidance'

export type AppTopBarProps = {
  folderTarget: FolderTarget | null
  homeStats: string
  linkPercent: number | undefined
  multipleVideos: boolean
  onHome: boolean
  projectBusy: boolean
  renameProject: (id: string, name: string) => void
  renameSignal: number
  setActionHost: Dispatch<SetStateAction<HTMLElement | null>>
  setCrumbHost: Dispatch<SetStateAction<HTMLElement | null>>
  setTitleHost: Dispatch<SetStateAction<HTMLElement | null>>
  tabs: AppTab[]
  updates: AppUpdate
}

export function AppTopBar(props: AppTopBarProps) {
  const {
    folderTarget, homeStats, linkPercent, multipleVideos, onHome, projectBusy, renameProject,
    renameSignal, setActionHost, setCrumbHost, setTitleHost, tabs, updates,
  } = props
  const canExport = useCanExport()
  const nextStep = useUi(state => state.nextStep)
  const showHint = useShowHint(folderTarget)
  const stepButton = useStepButton(folderTarget)
  const { openExport, togglePanel } = clipActions
  const summary = useExportSummary()
  const appTab = useApp(state => state.appTab)
  const settingsOpen = useApp(state => state.settingsOpen)
  const recordingNow = useApp(state => state.recordingNow)
  const clips = useClipDocument(state => state.clips)
  const busy = useExportState(selectBusy)
  const source = useSession(state => state.source)
  const linkProgress = useSession(state => state.linkProgress)
  const projectName = useSession(state => state.projectName)
  const duration = useSession(selectDuration)
  const hasSource = useSession(selectHasSource)
  const baseName = useSession(selectBaseName)
  return (
    <header className={`topbar${!onHome ? ' framed' : ''}`}>
      <div className="brand" data-tauri-drag-region><span className="brand-mark"><Scissors size={17} /></span><b className="brand-name">MiniVidCut</b></div>
      {(!onHome || homeStats) && <span className="brand-bar" aria-hidden="true" />}
      {/* Home stays plain: the workspace tabs and the search box appear once something is open. */}
      {!onHome && <nav className="app-tabs" aria-label="Workspace">
        {tabs.map(tab => <button key={tab} type="button" aria-pressed={appTab === tab}
          onClick={() => { setAppTab(tab); setSettingsOpen(false) }}>{TAB_LABELS[tab]}</button>)}
      </nav>}
      {onHome && homeStats && <small className="project-stats" data-tauri-drag-region>{homeStats}</small>}
      {appTab === 'clips' && source && <ProjectTitle name={projectName || baseName} disabled={projectBusy} renameSignal={renameSignal}
        onRename={name => { if (activeProjectId.current) renameProject(activeProjectId.current, name) }} />}
      {appTab === 'clips' && source && <small className="project-stats" data-tauri-drag-region title={source.name}>{stamp(duration)} · {clips.length} {clips.length === 1 ? 'clip' : 'clips'}</small>}
      <div className="title-centre" ref={setCrumbHost} hidden={appTab !== 'edits'} />
      <div className="title-slot" data-tab={appTab} ref={setTitleHost} hidden={appTab !== 'edits' && appTab !== 'record' && !recordingNow} />
      {linkProgress && <button type="button" className="icon-button link-import-progress"
        aria-label={linkPercent === undefined ? 'Video import in progress. Show Activity' : `Video import ${linkPercent}%. Show Activity`}
        title="Show import progress" popoverTarget={EDITOR_ACTIVITY_ID}>
        <span className={`export-ring${linkPercent === undefined ? ' link-import-spinning' : ''}`} aria-hidden="true">
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="9" pathLength="100" strokeDasharray={`${linkPercent ?? 25} 100`} /></svg>
        </span>
      </button>}
      <div className="titlebar-space" data-tauri-drag-region />
      {!onHome && <button type="button" className="ask" aria-label="Search actions" onClick={() => setPaletteOpen(true)} aria-haspopup="dialog" title={`Search every action (${MOD} K)`}>
        <Search size={16} aria-hidden="true" />
        <span>Search actions</span>
        <kbd aria-hidden="true">{MOD} K</kbd>
      </button>}
      {!onHome && <div className="titlebar-space" data-tauri-drag-region />}
      <div className="top-actions">
        <UpdatePrompt update={updates} />
        {appTab === 'clips' && hasSource && folderTarget && !multipleVideos && <button className="button outline small" onClick={() => togglePanel('videos')}>Folder</button>}
        <div className="title-action" ref={setActionHost} hidden={appTab !== 'edits'} />
        <button type="button" className="icon-button pill-icon" aria-label="Send feedback" title="Report a problem or request a feature"
          aria-haspopup="dialog" onClick={() => openFeedback()}><MessageSquare size={16} /></button>
        <button className="icon-button pill-icon settings-trigger" aria-label="Settings" title="Settings"
          aria-pressed={settingsOpen} onClick={() => { setMomentsOpen(false); setSettingsOpen(open => !open) }}><SettingsIcon size={16} /></button>
        {appTab === 'clips' && hasSource && <button type="button" className={`button ${nextStep === 'export' ? 'primary' : 'outline'} export-trigger`} aria-haspopup="dialog"
          aria-describedby={showHint && nextStep === 'export' ? 'editor-guidance' : undefined}
          disabled={!canExport} onClick={() => { setVisibleHint(null); openExport() }}>
          {busy ? <span className="export-ring" role="progressbar" aria-label="Export progress" aria-valuenow={summary?.percent ?? 0}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" />
              <circle cx="12" cy="12" r="9" pathLength="100" strokeDasharray={`${summary?.percent ?? 0} 100`} /></svg>
          </span> : <ArrowDownToLine size={15} />}
          {busy ? `Exporting ${summary?.percent ?? 0}%` : `Export${clips.length ? ` ${clips.length}` : ''}`}
        </button>}
        {appTab === 'clips' && hasSource && stepButton && <button type="button" className="button primary next-step" disabled={stepButton.disabled}
          title={nextStep === 'tighten' ? TIGHTEN_OUTCOME : undefined}
          aria-describedby={showHint ? 'editor-guidance' : undefined}
          onClick={() => { setVisibleHint(null); stepButton.run() }}>{stepButton.icon} {stepButton.label}</button>}
      </div>
      <FeedbackDialog />
      <WindowControls onError={error => setNotice(message(error))} />
    </header>
  )
}
