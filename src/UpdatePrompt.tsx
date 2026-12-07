import { useId, useRef } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { AlertCircle, ArrowDownToLine, ArrowRight, ArrowUpRight, Check, ChevronDown, FileText, LoaderCircle, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { formatBytes, formatTimeRemaining, RELEASES_URL, updateIndicatorLabel } from './updates'
import type { AppUpdate, UpdateInfo, UpdateStatus } from './useAppUpdate'

const titles: Partial<Record<UpdateStatus['phase'], string>> = {
  available: 'Update available',
  downloading: 'Downloading update',
  ready: 'Update ready to install',
  installing: 'Installing update',
  error: 'Update failed',
}

function openReleasePage() {
  void invoke('open_agent_link', { url: RELEASES_URL }).catch(() => {})
}

function VersionChange({ info }: { info: UpdateInfo }) {
  return <div className="update-versions">
    <span><span className="sr-only">Installed version </span>{info.currentVersion}</span>
    <ArrowRight size={12} aria-hidden="true" />
    <strong><span className="sr-only">New version </span>{info.version}</strong>
  </div>
}

function ReleaseNotes({ notes }: { notes: string[] }) {
  return <details className="update-disclosure">
    <summary><FileText size={14} aria-hidden="true" /> What’s new <ChevronDown size={14} aria-hidden="true" /></summary>
    <div className="update-notes">
      {notes.length > 0 && <ul>{notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
      <button type="button" className="text-button" onClick={openReleasePage}>
        <ArrowUpRight size={13} aria-hidden="true" /> Release notes on GitHub
      </button>
    </div>
  </details>
}

function DownloadProgress({ status }: { status: Extract<UpdateStatus, { phase: 'downloading' }> }) {
  const downloaded = formatBytes(status.downloaded) || '0 B'
  const size = status.total ? `${downloaded} / ${formatBytes(status.total)}` : `${downloaded} downloaded`
  const speed = status.bytesPerSecond ? formatBytes(status.bytesPerSecond) : ''
  return <div className="update-transfer">
    <progress className="update-meter" aria-label="Update download progress" max={100} value={status.percent ?? undefined} />
    <div className="update-transfer-stats">
      <span className="update-transfer-size">
        {status.percent !== null && <strong>{status.percent}%</strong>}
        <span>{status.downloaded || status.total ? size : 'Connecting…'}</span>
      </span>
      {speed && <span>{speed}/s</span>}
      {status.secondsRemaining !== null && <span>~{formatTimeRemaining(status.secondsRemaining)} left</span>}
    </div>
  </div>
}

/** One non-modal card for every update state, with a persistent title-bar control. */
export function UpdatePrompt({ update }: { update: AppUpdate }) {
  const { status, detailsOpen, setDetailsOpen } = update
  const cardId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const verifying = status.phase === 'downloading' && status.finished
  const title = verifying ? 'Verifying update' : titles[status.phase]
  const label = updateIndicatorLabel(status)
  const info = 'info' in status ? status.info : null
  const Icon = status.phase === 'error' ? AlertCircle : status.phase === 'ready' ? Check
    : verifying ? ShieldCheck : status.phase === 'installing' ? LoaderCircle : ArrowDownToLine

  function hideDetails() {
    setDetailsOpen(false)
    triggerRef.current?.focus()
  }

  function runAction(action: () => Promise<void>) {
    closeRef.current?.focus()
    void action()
  }

  return <>
    <span className="sr-only" role="status">{title}</span>
    {label && <button type="button" ref={triggerRef} className="update-indicator" data-phase={status.phase}
      title={title} aria-expanded={detailsOpen} aria-controls={detailsOpen ? cardId : undefined}
      onClick={() => setDetailsOpen(!detailsOpen)}>
      {status.phase === 'downloading' && status.percent !== null && <span
        className="update-indicator-bar" style={{ width: `${status.percent}%` }} aria-hidden="true" />}
      <Icon size={14} aria-hidden="true" /><span>{label}</span>
    </button>}
    {title && detailsOpen && <section id={cardId} className="update-card" data-phase={status.phase}
      aria-labelledby={`${cardId}-title`} onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        hideDetails()
      }}>
      <header className="update-card-header">
        <span className="update-card-icon"><Icon size={18} aria-hidden="true" /></span>
        <div>
          <h2 id={`${cardId}-title`}>{title}</h2>
          {info && <VersionChange info={info} />}
        </div>
        <button type="button" ref={closeRef} className="icon-button update-card-close" aria-label="Hide update details"
          title={status.phase === 'downloading' ? 'Hide details and keep downloading' : 'Hide update details'}
          onClick={hideDetails}><X size={15} aria-hidden="true" /></button>
      </header>
      <div className="update-card-body">
        {status.phase === 'available' && <p>Download the new version while you keep editing.</p>}
        {status.phase === 'downloading' && <DownloadProgress status={status} />}
        {status.phase === 'ready' && <p>MiniVidCut will install the update when you close the editor.</p>}
        {status.phase === 'installing' && <p>MiniVidCut will reopen after installation.</p>}
        {(status.phase === 'available' || status.phase === 'ready') && <ReleaseNotes notes={status.info.notes} />}
        {status.phase === 'error' && <>
          <p>{status.message}</p>
          {status.detail && <details className="update-disclosure">
            <summary>Technical details <ChevronDown size={14} aria-hidden="true" /></summary>
            <p className="update-error-detail">{status.detail}</p>
          </details>}
        </>}
      </div>
      {status.phase === 'available' && <footer className="update-card-actions">
        <button type="button" className="text-button" title="Hide this version until you check again or a newer version is available"
          onClick={update.skipVersion}>Skip this version</button>
        <button type="button" className="button primary small" onClick={() => runAction(update.download)}>
          <ArrowDownToLine size={14} aria-hidden="true" /> Download update
        </button>
      </footer>}
      {status.phase === 'ready' && <footer className="update-card-actions">
        <button type="button" className="text-button" onClick={hideDetails}>Later</button>
        <button type="button" className="button primary small" onClick={() => runAction(update.install)}>
          <RefreshCw size={14} aria-hidden="true" /> Restart now
        </button>
      </footer>}
      {status.phase === 'error' && <footer className="update-card-actions">
        <button type="button" className="text-button" onClick={openReleasePage}>Download manually</button>
        <button type="button" className="button outline small" onClick={() => runAction(update.retry)}>
          <RefreshCw size={14} aria-hidden="true" /> Try again
        </button>
      </footer>}
    </section>}
  </>
}
