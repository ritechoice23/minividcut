import { useEffect, useState } from 'react'
import { ArrowDownToLine, Check, ChevronDown, ChevronRight, FolderOpen, LoaderCircle, Monitor, Smartphone, Subtitles, TriangleAlert, Upload, X } from 'lucide-react'
import { clipDuration } from './clip'
import { exportPlan } from './export-plan'
import { fileSize } from './export-progress'
import type { ExportState } from './export-progress'
import { fileNameExample, QUALITY_OPTIONS } from './preferences'
import type { FileNameParts, Format, Quality } from './preferences'
import { PRIVACY_OPTIONS, resolveClipText } from './publish'
import type { ClipEdit, ClipPublish, Privacy } from './publish'
import { channelLabel } from './youtube'
import type { YouTubeChannel } from './youtube'

export type ExportItem = {
  id: number; title: string; number: number; duration: number
  thumbnail?: string; needsCaptions: boolean; state?: ExportState; publish?: ClipPublish
  /** The title this clip gets on YouTube unless the person changes it. */
  publishTitle: string
}
export type ExportSummary = { percent: number; saved: number; total: number; active: number; failed: number; bytes: number; canceled: number }

/** Everything the export window needs to publish to YouTube. */
export type PublishPanel = {
  /** False when this build has no Google credentials. */
  configured: boolean
  channels: YouTubeChannel[]
  channelId: string
  enabled: boolean
  privacy: Privacy
  /** The description shared by every clip that has none of its own. */
  description: string
  madeForKids: boolean
  /** Titles and descriptions written for single clips, by clip id. */
  edits: Record<number, ClipEdit>
  /** Files are uploading, or waiting for their clip to finish encoding. */
  busy: boolean
  counts: { total: number; published: number; failed: number; uploading: number; waiting: number }
  /** The channel the current batch goes to. */
  channelName: string
  onEnabled: (enabled: boolean) => void
  onChannel: (id: string) => void
  onPrivacy: (privacy: Privacy) => void
  onDescription: (text: string) => void
  onMadeForKids: (value: boolean) => void
  onEdit: (clipId: number, change: ClipEdit) => void
  onRetry: (clipId: number) => void
  onCancelUploads: () => void
  onOpenSettings: () => void
}

type Actions = {
  onRetry: (clipId: number) => void; onOpenSettings: () => void; onShowFolder: () => void; onAddCaptions: (id: number) => void
}

function Meter({ label, percent }: { label: string; percent: number }) {
  return <span className="xd-meter" role="progressbar" aria-label={label} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></span>
}

/** One line saying where a clip is: not started, encoding, saved, uploading or on YouTube. */
function Status({ item, actions }: { item: ExportItem; actions: Actions }) {
  const up = item.publish
  if (up && up.status !== 'skipped') {
    switch (up.status) {
      case 'waiting': return <span className="xd-status ok"><Check size={13} /> Saved · waiting to upload</span>
      case 'uploading': {
        const percent = Math.floor(up.fraction * 100)
        return <span className="xd-status running">Uploading {percent}%{up.total > 1 ? ` · file ${Math.min(up.total, up.done + 1)} of ${up.total}` : ''}
          <Meter label={`${item.title} upload progress`} percent={percent} /></span>
      }
      case 'published': return <span className="xd-status ok"><Check size={13} /> On YouTube{up.count > 1 ? ` · ${up.count} videos` : ''}
        {up.url && <a className="link-button" href={up.url} target="_blank" rel="noopener noreferrer">Watch</a>}</span>
      case 'failed': return <span className="xd-status error"><TriangleAlert size={13} /> Upload failed: {up.error}
        {up.reconnect && <button className="link-button" onClick={actions.onOpenSettings}>Open Settings</button>}
        <button className="link-button" onClick={() => actions.onRetry(item.id)}>Try again</button></span>
      case 'canceled': return <span className="xd-status">Saved · upload canceled
        <button className="link-button" onClick={() => actions.onRetry(item.id)}>Upload now</button></span>
    }
  }
  const state = item.state
  if (!state) return item.needsCaptions
    ? <span className="xd-status warn"><TriangleAlert size={13} /> No captions yet
      {item.id > 0 && <button className="link-button" onClick={() => actions.onAddCaptions(item.id)}><Subtitles size={13} /> Add captions</button>}</span>
    : <span className="xd-status">Ready</span>
  switch (state.status) {
    case 'queued': return <span className="xd-status">Waiting…</span>
    case 'encoding': {
      const percent = Math.floor(state.fraction * 100)
      return <span className="xd-status running">Encoding {percent}%<Meter label={`${item.title} progress`} percent={percent} /></span>
    }
    case 'saved': return <span className="xd-status ok" title={`Encoded with ${state.encoder}`}><Check size={13} /> Saved · {fileSize(state.bytes)}
      <button className="link-button" onClick={actions.onShowFolder}>Show in folder</button></span>
    case 'failed': return <span className="xd-status error" title={state.error}><TriangleAlert size={13} /> Export failed: {state.error}</span>
    case 'canceled': return <span className="xd-status">Canceled</span>
  }
}

function ProgressRow({ label, detail, percent, problems }: { label: string; detail: string; percent: number; problems: boolean }) {
  return <div className={`xd-progress-row${problems ? ' has-errors' : ''}`}>
    <div className="xd-progress-line"><strong>{label}</strong><span>{detail}</span><b>{percent}%</b></div>
    <div className="xd-progress-bar"><i style={{ width: `${percent}%` }} /></div>
  </div>
}

// Export window: choose clips, set the options, press the button. The footer
// always says what will happen, and it never blocks editing: closing the window
// leaves the export (and any uploads) running.
export function ExportDialog({
  open, items, checked, aspect, selectedId, format, quality, folder, fileNameParts, running, canceling, summary, publish,
  onClose, onToggle, onCheckAll, onFormat, onQuality, onChangeFolder, onExport, onCancel, onShowFolder, onAddCaptions,
}: {
  open: boolean; items: ExportItem[]; checked: Set<number>; aspect: number; selectedId: number | null
  format: Format; quality: Quality; folder: string; fileNameParts: FileNameParts
  running: boolean; canceling: boolean; summary: ExportSummary | null; publish: PublishPanel
  onClose: () => void; onToggle: (id: number) => void; onCheckAll: (ids: number[]) => void
  onFormat: (format: Format) => void; onQuality: (quality: Quality) => void
  onChangeFolder: () => void; onExport: () => void; onCancel: () => void
  onShowFolder: () => void; onAddCaptions: (id: number) => void
}) {
  const [editing, setEditing] = useState<Set<number>>(new Set())
  /** After a finished export the person can choose "Export again" to get the button back. */
  const [again, setAgain] = useState(false)
  const uploading = publish.busy
  useEffect(() => { if (!open || running || uploading) setAgain(false) }, [open, running, uploading])
  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose()
    }
    window.addEventListener('keydown', close)
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.export-dialog .modal-close')?.focus())
    return () => window.removeEventListener('keydown', close)
  }, [open, onClose])
  if (!open) return null

  const chosen = items.filter(item => checked.has(item.id))
  const total = chosen.reduce((sum, item) => sum + item.duration, 0)
  const publishing = publish.enabled && publish.configured && publish.channels.length > 0
  const channelName = publish.channels.find(channel => channel.id === publish.channelId)?.title ?? ''
  const sent = publish.counts
  const finished = Boolean(summary) && !running && !uploading && !again
  // Upload is ticked but there is nowhere to send it, so the export cannot start yet.
  const needsChannel = publish.enabled && publish.configured && publish.channels.length === 0
  const canSolo = selectedId !== null && items.length > 1 && items.some(item => item.id === selectedId)
  const plan = exportPlan({
    clips: chosen.length, duration: clipDuration(total), format, quality, folder,
    upload: publishing ? { channel: channelName, privacy: publish.privacy } : null,
  })
  const actions: Actions = { onRetry: publish.onRetry, onOpenSettings: publish.onOpenSettings, onShowFolder, onAddCaptions }
  const problems = (summary?.failed ?? 0) + sent.failed
  const uploadPercent = sent.total ? Math.floor(100 * sent.published / sent.total) : 0
  const toggleEditing = (id: number) => setEditing(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  return <div className="modal-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title"
      onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation() }}>
      <header className="xd-head">
        <h2 id="export-title" className="display-title">Export</h2>
        <p>Pick the clips on the left and set how they come out on the right.</p>
        <button className="icon-button modal-close" aria-label="Close export" title="Close (keeps going in the background)" onClick={onClose}><X size={18} /></button>
      </header>

      <div className="xd-body">
        <div className="xd-main">
          {(summary || sent.total > 0) && <div className="xd-progress" role="status">
            {summary && <ProgressRow
              label={running ? canceling ? 'Canceling export…' : 'Exporting' : summary.canceled ? 'Export canceled' : summary.failed ? 'Export finished with errors' : 'Export complete'}
              detail={`${summary.saved} of ${summary.total} saved${summary.failed ? ` · ${summary.failed} failed` : ''}${!running && summary.bytes ? ` · ${fileSize(summary.bytes)}` : ''}`}
              percent={summary.percent} problems={summary.failed > 0} />}
            {sent.total > 0 && <ProgressRow
              label={uploading ? `Uploading to ${publish.channelName || 'YouTube'}` : sent.failed ? 'Upload finished with errors' : 'Upload complete'}
              detail={`${sent.published} of ${sent.total} on YouTube${sent.failed ? ` · ${sent.failed} failed` : ''}`}
              percent={uploadPercent} problems={sent.failed > 0} />}
            {(running || uploading) && <small className="xd-hint">You can close this window and keep editing. Progress stays in the top bar.</small>}
          </div>}

          <div className="xd-list-head">
            <h3>Clips</h3>
            <span>{chosen.length} of {items.length} selected</span>
            <div className="xd-list-tools">
              <button className="link-button" disabled={running || chosen.length === items.length} onClick={() => onCheckAll(items.map(item => item.id))}>Select all</button>
              <button className="link-button" disabled={running || chosen.length === 0} onClick={() => onCheckAll([])}>None</button>
              {canSolo && <button className="link-button" disabled={running} onClick={() => selectedId !== null && onCheckAll([selectedId])}>Only the clip selected in the editor</button>}
            </div>
          </div>

          <ol className="xd-list">{items.map(item => {
            const on = checked.has(item.id)
            const edit = publish.edits[item.id]
            const text = resolveClipText(item.publishTitle, publish.description, edit)
            const custom = text.customTitle || text.customDescription
            const open = editing.has(item.id)
            const canEdit = publishing && !running && !uploading && !finished
            return <li key={item.id} className={`xd-row${on ? '' : ' off'}`}>
              <input type="checkbox" className="check" checked={on} disabled={running} aria-label={`Export ${item.title}`} onChange={() => onToggle(item.id)} />
              <span className="xd-thumb" style={{ aspectRatio: aspect }}>{item.thumbnail ? <img alt="" src={item.thumbnail} /> : null}</span>
              <div className="xd-row-main">
                <div className="xd-row-top">
                  <strong title={item.title}>{item.title}</strong>
                  <small>{String(item.number).padStart(2, '0')} · {clipDuration(item.duration)}</small>
                </div>
                <Status item={item} actions={actions} />
                {publishing && !canEdit && <small className="xd-yt-line" title={text.title}>YouTube title: {text.title}</small>}
                {canEdit && <button type="button" className="xd-yt-line xd-yt-toggle" aria-expanded={open} onClick={() => toggleEditing(item.id)}>
                  {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span>YouTube title: <b>{text.title}</b>{custom && <em>Edited</em>}</span></button>}
                {canEdit && open && <div className="xd-edit">
                  <label>Title on YouTube
                    <input value={edit?.title ?? ''} maxLength={100} placeholder={item.publishTitle} spellCheck
                      onChange={event => publish.onEdit(item.id, { title: event.target.value })} />
                  </label>
                  <label>Description
                    <textarea rows={3} maxLength={5000} value={edit?.description ?? ''} spellCheck
                      placeholder={publish.description ? 'Leave empty to use the description for all clips' : 'Optional'}
                      onChange={event => publish.onEdit(item.id, { description: event.target.value })} />
                  </label>
                  {custom && <button type="button" className="link-button" onClick={() => publish.onEdit(item.id, { title: '', description: '' })}>Reset to default</button>}
                </div>}
              </div>
            </li>
          })}</ol>
        </div>

        <aside className="xd-side">
          <section className="xd-section">
            <h3>Video</h3>
            <div className="xd-field">
              <span className="xd-label">Shape</span>
              <div className="seg" role="group" aria-label="Output format">
                <button aria-pressed={format === 'portrait'} disabled={running} onClick={() => onFormat('portrait')}><Smartphone size={14} /> Vertical 9:16</button>
                <button aria-pressed={format === 'landscape'} disabled={running} onClick={() => onFormat('landscape')}><Monitor size={14} /> 16:9</button>
              </div>
              <small>{format === 'portrait' ? '1080 × 1920 · for Shorts, Reels and TikTok' : '1920 × 1080 · for YouTube and TVs'}</small>
            </div>
            <div className="xd-field">
              <span className="xd-label">Quality</span>
              <div className="seg" role="radiogroup" aria-label="Export quality">
                {QUALITY_OPTIONS.map(option => <button key={option.value} role="radio" aria-checked={quality === option.value} aria-pressed={quality === option.value}
                  disabled={running} onClick={() => onQuality(option.value)}>{option.title}</button>)}
              </div>
              <small>{QUALITY_OPTIONS.find(option => option.value === quality)?.detail}</small>
            </div>
          </section>

          <section className="xd-section">
            <h3>Save to</h3>
            <div className="choice folder">
              <span className="mono" title={folder || undefined}>{folder || 'Ask where to save each time'}</span>
              <button className="link-button" disabled={running} onClick={onChangeFolder}>{folder ? 'Change' : 'Choose'}</button>
            </div>
            <small className="xd-hint">Files are named like “{fileNameExample(fileNameParts)}.mp4”.</small>
          </section>

          <section className="xd-section">
            <h3>YouTube</h3>
            <label className={`choice publish-toggle${publish.configured ? '' : ' off'}`}>
              <input type="checkbox" className="check" checked={publish.enabled && publish.configured} disabled={running || uploading || !publish.configured}
                onChange={event => publish.onEnabled(event.target.checked)} />
              <span><b>Also upload to YouTube</b>
                <small>{publish.configured ? 'Each clip goes up as soon as it is ready.' : 'YouTube publishing isn’t set up in this build.'}</small></span>
            </label>
            {publish.enabled && publish.configured && (publish.channels.length === 0
              ? <div className="choice folder"><span>No channel connected yet.</span>
                <button className="link-button" onClick={publish.onOpenSettings}>Connect one</button></div>
              : <div className="publish-fields">
                <label className="xd-field"><span className="xd-label">Channel</span>
                  <select className="publish-select" value={publish.channelId} disabled={running || uploading} onChange={event => publish.onChannel(event.target.value)}>
                    {publish.channels.map(channel => <option key={channel.id} value={channel.id}>{channelLabel(channel)}</option>)}
                  </select>
                </label>
                <div className="xd-field"><span className="xd-label">Who can watch</span>
                  <div className="seg" role="group" aria-label="Who can watch">
                    {PRIVACY_OPTIONS.map(option => <button key={option.value} aria-pressed={publish.privacy === option.value} disabled={running || uploading}
                      onClick={() => publish.onPrivacy(option.value)}>{option.label}</button>)}
                  </div>
                  <small>{PRIVACY_OPTIONS.find(option => option.value === publish.privacy)?.detail}</small>
                </div>
                <label className="xd-field"><span className="xd-label">Description for all clips</span>
                  <textarea className="publish-description" rows={3} maxLength={5000} placeholder="Optional" value={publish.description}
                    disabled={running || uploading} onChange={event => publish.onDescription(event.target.value)} />
                  <small>Titles come from your clip titles. Use “YouTube title” on a clip to change its title or give it its own description.</small>
                </label>
                <label className="publish-kids"><input type="checkbox" className="check" checked={publish.madeForKids} disabled={running || uploading}
                  onChange={event => publish.onMadeForKids(event.target.checked)} /> Made for kids <small>YouTube asks for this on every video.</small></label>
              </div>)}
          </section>
        </aside>
      </div>

      <footer className="xd-foot">
        <div className="xd-plan" aria-live="polite">
          <strong>{finished ? problems ? 'Finished with some problems' : summary?.canceled ? 'Export canceled' : 'All done' : plan.headline}</strong>
          <span title={plan.detail}>{finished
            ? `${summary?.saved ?? 0} exported${sent.total ? ` · ${sent.published} of ${sent.total} on YouTube` : ''}${problems ? ` · ${problems} failed` : ''}`
            : needsChannel ? 'Connect a YouTube channel, or turn off the upload, to continue.' : plan.detail}</span>
        </div>
        <div className="xd-actions">
          {running && <button className="button outline" disabled={canceling} onClick={onCancel}>{canceling ? 'Canceling…' : 'Cancel export'}</button>}
          {!running && uploading && <button className="button outline" onClick={publish.onCancelUploads}>Cancel uploads</button>}
          {finished && (summary?.saved ?? 0) > 0 && <button className="button outline" onClick={onShowFolder}><FolderOpen size={15} /> Show in folder</button>}
          {finished && <button className="button outline" onClick={() => setAgain(true)}>Export again</button>}
          {finished
            ? <button className="button primary large" onClick={onClose}><Check size={16} /> Done</button>
            : <button className="button primary large" disabled={running || uploading || !chosen.length || needsChannel} onClick={onExport}>
              {running || uploading ? <LoaderCircle size={16} className="spin" /> : publishing ? <Upload size={16} /> : <ArrowDownToLine size={16} />}
              {running ? 'Exporting…' : uploading ? 'Uploading…' : plan.action}
            </button>}
        </div>
      </footer>
    </section>
  </div>
}
