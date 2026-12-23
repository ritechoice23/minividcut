// The window's top bar: the app tabs, the open project's title, search, settings, the next
// step button and the window controls.
import { ArrowDownToLine, Scissors, Search, Settings as SettingsIcon } from 'lucide-react'
import type { Dispatch, ReactElement, RefObject, SetStateAction } from 'react'
import { EDITOR_ACTIVITY_ID } from './ActivityPanel'
import { stamp, type Clip } from './clip'
import { message, type Panel } from './clips/editor-shared'
import { WindowControls } from './clips/WindowControls'
import { TIGHTEN_OUTCOME } from './editor-guidance'
import type { FolderTarget } from './FolderProject'
import { ProjectTitle } from './ProjectTitle'
import { UpdatePrompt } from './UpdatePrompt'
import type { AppUpdate } from './useAppUpdate'
import { TAB_LABELS, type AppTab } from './workspace'
import { selectBaseName, selectDuration, selectHasSource, useSession } from './clips/session-store'

export type AppTopBarProps = {
  activeProjectId: RefObject<string | null>
  appTab: AppTab
  busy: boolean
  canExport: boolean
  clips: Clip[]
  folderTarget: FolderTarget | null
  homeStats: string
  linkPercent: number | undefined
  multipleVideos: boolean
  nextStep: "split" | "export" | "import" | "transcribe" | "tighten"
  onHome: boolean
  openExport: () => void
  projectBusy: boolean
  recordingNow: boolean
  renameProject: (id: string, name: string) => void
  renameSignal: number
  setActionHost: Dispatch<SetStateAction<HTMLElement | null>>
  setAppTab: Dispatch<SetStateAction<AppTab>>
  setCrumbHost: Dispatch<SetStateAction<HTMLElement | null>>
  setMomentsOpen: Dispatch<SetStateAction<boolean>>
  setNotice: Dispatch<SetStateAction<string>>
  setPaletteOpen: Dispatch<SetStateAction<boolean>>
  setSettingsOpen: Dispatch<SetStateAction<boolean>>
  settingsOpen: boolean
  setTitleHost: Dispatch<SetStateAction<HTMLElement | null>>
  setVisibleHint: Dispatch<SetStateAction<"split" | "export" | "import" | "transcribe" | "tighten" | null>>
  showHint: boolean
  stepButton: { label: string; icon: ReactElement; run: () => void; disabled: boolean; } | null
  summary: { saved: number; failed: number; active: number; bytes: number; percent: number; total: number; canceled: number; } | null
  tabs: AppTab[]
  togglePanel: (next: Exclude<Panel, null>) => void
  updates: AppUpdate
}

export function AppTopBar(props: AppTopBarProps) {
  const {
    activeProjectId, appTab, busy, canExport, clips, folderTarget, homeStats, linkPercent, multipleVideos, nextStep,
    onHome, openExport, projectBusy, recordingNow, renameProject, renameSignal, setActionHost, setAppTab, setCrumbHost,
    setMomentsOpen, setNotice, setPaletteOpen, setSettingsOpen, settingsOpen, setTitleHost, setVisibleHint, showHint,
    stepButton, summary, tabs, togglePanel, updates,
  } = props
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
      {!onHome && <button type="button" className="ask" aria-label="Search actions" onClick={() => setPaletteOpen(true)} aria-haspopup="dialog" title="Search every action (Ctrl K)">
        <Search size={16} aria-hidden="true" />
        <span>Search actions</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>}
      {!onHome && <div className="titlebar-space" data-tauri-drag-region />}
      <div className="top-actions">
        <UpdatePrompt update={updates} />
        {appTab === 'clips' && hasSource && folderTarget && !multipleVideos && <button className="button outline small" onClick={() => togglePanel('videos')}>Folder</button>}
        <div className="title-action" ref={setActionHost} hidden={appTab !== 'edits'} />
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
      <WindowControls onError={error => setNotice(message(error))} />
    </header>
  )
}
