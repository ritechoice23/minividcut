import { useEffect, useState } from 'react'
import { ArrowDownToLine, CalendarClock, Check, ChevronDown, ChevronRight, FolderOpen, LoaderCircle, Monitor, Smartphone, Subtitles, TriangleAlert, Upload, X } from 'lucide-react'
import { clipDuration } from './clip'
import { exportPlan } from './export-plan'
import { fileSize } from './export-progress'
import type { ExportState } from './export-progress'
import { fileNameExample, QUALITY_OPTIONS } from './preferences'
import type { FileNameParts, Format, Quality } from './preferences'
import { PRIVACY_OPTIONS, resolveClipText } from './publish'
import type { ClipEdit, ClipPublish, Privacy } from './publish'
import { buildSchedule, dateString, describeSchedule, formatWhen, MAX_PER_DAY, scheduleProblem } from './schedule'
import type { ScheduleSettings } from './schedule'
import { ChannelAvatar } from './ChannelAvatar'
import { ChannelPicker } from './ChannelPicker'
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
  /** False when this build has no credentials for the chosen service. */
  configured: boolean
  /** Where clips go. TikTok clips arrive as drafts: no title, privacy or schedule is sent. */
  destination: 'youtube' | 'tiktok'
  /** Which services this build can publish to. */
  destinations: { youtube: boolean; tiktok: boolean }
  onDestination: (destination: 'youtube' | 'tiktok') => void
  channels: YouTubeChannel[]
  channelId: string
  enabled: boolean
  privacy: Privacy
  /** The description shared by every clip that has none of its own. */
  description: string
  madeForKids: boolean
  /** Titles and descriptions written for single clips, by clip id. */
  edits: Record<number, ClipEdit>
  /** Keep a copy on this PC. Off means clips are made only to be uploaded, then deleted. */
  keepCopy: boolean
  /** True when publishing will go ahead without keeping copies. */
  publishOnly: boolean
  schedule: {
    when: 'now' | 'schedule'
    settings: ScheduleSettings
    onWhen: (when: 'now' | 'schedule') => void
    onFirstDate: (date: string) => void
    onPerDay: (perDay: number | 'all') => void
    onTime: (index: number, time: string) => void
    onShuffle: (shuffle: boolean) => void
    onShuffleAgain: () => void
  }
  /** Files are uploading, or waiting for their clip to finish encoding. */
  busy: boolean
  counts: { total: number; published: number; failed: number; uploading: number; waiting: number }
  /** The channel the current batch goes to, which may differ from the one picked for the next export. */
  batchChannel?: YouTubeChannel
  onEnabled: (enabled: boolean) => void
  onKeepCopy: (keep: boolean) => void
  onChannel: (id: string) => void
  onPrivacy: (privacy: Privacy) => void
  onDescription: (text: string) => void
  onMadeForKids: (value: boolean) => void
  onEdit: (clipId: number, change: ClipEdit) => void
  onRetry: (clipId: number) => void
  /** Uploads left over from last time (the app was closed before they finished). */
  interrupted: { count: number; channel?: YouTubeChannel } | null
  onResume: () => void
  onDiscardInterrupted: () => void
  /** Stops one clip's upload, leaving the others going. */
  onCancelClip: (clipId: number) => void
  onCancelUploads: () => void
  onOpenSettings: () => void
}

type Actions = {
  onRetry: (clipId: number) => void; onOpenSettings: () => void; onShowFolder: () => void; onAddCaptions: (id: number) => void
  /** Clips exist only to be uploaded, so there is no folder to show. */
  publishOnly: boolean
  /** The service clips go to, for wording. */
  service: 'YouTube' | 'TikTok'
  /** Stops one clip's export while the rest carry on. */
  onCancelExport: (clipId: number) => void
  onCancelUpload: (clipId: number) => void
}

/** How many videos in one go before it is worth warning about YouTube's daily limit. */
const MANY = 5

function Meter({ label, percent }: { label: string; percent: number }) {
  return <span className="xd-meter" role="progressbar" aria-label={label} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></span>
}

/** One line saying where a clip is: not started, encoding, saved, uploading or on YouTube. */
function Status({ item, actions }: { item: ExportItem; actions: Actions }) {
  const up = item.publish
  if (up && up.status !== 'skipped') {
    switch (up.status) {
      case 'waiting': return <span className="xd-status ok"><Check size={13} /> {actions.publishOnly ? 'Ready' : 'Saved'} · waiting to upload
        <button className="link-button" onClick={() => actions.onCancelUpload(item.id)}>Cancel</button></span>
      case 'uploading': {
        const percent = Math.floor(up.fraction * 100)
        return <span className="xd-status running">{up.live ? 'Uploading as it’s made' : 'Uploading'} {percent}%{up.total > 1 ? ` · file ${Math.min(up.total, up.done + 1)} of ${up.total}` : ''}
          <button className="link-button" onClick={() => actions.onCancelUpload(item.id)}>Cancel</button>
          <Meter label={`${item.title} upload progress`} percent={percent} /></span>
      }
      case 'published': return <span className="xd-status ok">
        {up.publishAt ? <><CalendarClock size={13} /> Scheduled · public {formatWhen(new Date(up.publishAt))}</> : <><Check size={13} /> {actions.service === 'TikTok' ? 'In your TikTok drafts' : 'On YouTube'}</>}
        {up.count > 1 ? ` · ${up.count} videos` : ''}
        {up.url && actions.service === 'YouTube' && <a className="link-button" href={up.url} target="_blank" rel="noopener noreferrer">Watch</a>}</span>
      case 'failed': return <span className="xd-status error"><TriangleAlert size={13} /> Upload failed: {up.error}
        {up.reconnect && <button className="link-button" onClick={actions.onOpenSettings}>Open Settings</button>}
        <button className="link-button" onClick={() => actions.onRetry(item.id)}>Try again</button></span>
      case 'canceled': return up.retryable
        ? <span className="xd-status">Saved · upload canceled <button className="link-button" onClick={() => actions.onRetry(item.id)}>Upload now</button></span>
        : <span className="xd-status">Canceled</span>
    }
  }
  const state = item.state
  if (!state) return item.needsCaptions
    ? <span className="xd-status warn"><TriangleAlert size={13} /> No captions yet
      {item.id > 0 && <button className="link-button" onClick={() => actions.onAddCaptions(item.id)}><Subtitles size={13} /> Add captions</button>}</span>
    : <span className="xd-status">Ready</span>
  switch (state.status) {
    case 'queued': return <span className="xd-status">Waiting…
      <button className="link-button" onClick={() => actions.onCancelExport(item.id)}>Cancel</button></span>
    case 'encoding': {
      const percent = Math.floor(state.fraction * 100)
      return <span className="xd-status running">{actions.publishOnly ? 'Preparing' : 'Encoding'} {percent}%
        <button className="link-button" onClick={() => actions.onCancelExport(item.id)}>Cancel</button>
        <Meter label={`${item.title} progress`} percent={percent} /></span>
    }
    case 'saved': return actions.publishOnly
      ? <span className="xd-status ok"><Check size={13} /> Ready to upload</span>
      : <span className="xd-status ok" title={`Encoded with ${state.encoder}`}><Check size={13} /> Saved · {fileSize(state.bytes)}
        <button className="link-button" onClick={actions.onShowFolder}>Show in folder</button></span>
    case 'failed': return <span className="xd-status error" title={state.error}><TriangleAlert size={13} /> Export failed: {state.error}</span>
    case 'canceled': return <span className="xd-status">Canceled</span>
  }
}

function ProgressRow({ label, detail, percent, problems, channel }: {
  label: string; detail: string; percent: number; problems: boolean
  /** Shown beside the label when the row is about a YouTube channel. */
  channel?: YouTubeChannel
}) {
  return <div className={`xd-progress-row${problems ? ' has-errors' : ''}`}>
    <div className="xd-progress-line">{channel && <ChannelAvatar channel={channel} size={20} />}<strong>{label}</strong><span>{detail}</span><b>{percent}%</b></div>
    <div className="xd-progress-bar"><i style={{ width: `${percent}%` }} /></div>
  </div>
}

// Export window: choose clips, set the options, press the button. The footer
// always says what will happen, and it never blocks editing: closing the window
// leaves the export (and any uploads) running.
export function ExportDialog({
  open, items, checked, aspect, selectedId, format, quality, folder, fileNameParts, running, canceling, summary, publish,
  onClose, onToggle, onCheckAll, onFormat, onQuality, onChangeFolder, onExport, onCancel, onShowFolder, onAddCaptions, onCancelClip,
}: {
  open: boolean; items: ExportItem[]; checked: Set<number>; aspect: number; selectedId: number | null
  format: Format; quality: Quality; folder: string; fileNameParts: FileNameParts
  running: boolean; canceling: boolean; summary: ExportSummary | null; publish: PublishPanel
  onClose: () => void; onToggle: (id: number) => void; onCheckAll: (ids: number[]) => void
  onFormat: (format: Format) => void; onQuality: (quality: Quality) => void
  onChangeFolder: () => void; onExport: () => void; onCancel: () => void
  onShowFolder: () => void; onAddCaptions: (id: number) => void
  /** Stops one clip's export while the rest carry on. */
  onCancelClip: (clipId: number) => void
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
  const selectedChannel = publish.channels.find(channel => channel.id === publish.channelId) ?? publish.channels[0]
  const channelName = selectedChannel?.title ?? ''
  const sent = publish.counts
  const finished = Boolean(summary) && !running && !uploading && !again
  // Everything was canceled, as opposed to a few clips being left out of an otherwise finished export.
  const allCanceled = Boolean(summary) && summary!.canceled > 0 && summary!.canceled === summary!.total
  const someCanceled = (summary?.canceled ?? 0) > 0 && !allCanceled
  const canSolo = selectedId !== null && items.length > 1 && items.some(item => item.id === selectedId)
  // Upload is ticked but there is nowhere to send it, so the export cannot start yet.
  const needsChannel = publish.enabled && publish.configured && publish.channels.length === 0
  const tiktok = publish.destination === 'tiktok'
  const service = tiktok ? 'TikTok' : 'YouTube'
  const scheduling = publishing && !tiktok && publish.schedule.when === 'schedule'
  const settings = publish.schedule.settings
  const dates = scheduling ? buildSchedule(chosen.length, settings) : []
  const problem = scheduling ? scheduleProblem(dates, settings, new Date()) : null
  const when = new Map(chosen.map((item, index) => [item.id, dates[index]]))
  const saves = !publishing || publish.keepCopy
  const plan = exportPlan({
    clips: chosen.length, duration: clipDuration(total), format, quality, folder: saves ? folder : null,
    upload: publishing ? { channel: channelName, destination: publish.destination, privacy: publish.privacy, schedule: scheduling ? describeSchedule(dates, settings) : '' } : null,
  })
  const actions: Actions = {
    onRetry: publish.onRetry, onOpenSettings: publish.onOpenSettings, onShowFolder, onAddCaptions, publishOnly: publish.publishOnly, service,
    onCancelExport: onCancelClip, onCancelUpload: publish.onCancelClip,
  }
  const problems = (summary?.failed ?? 0) + sent.failed
  const uploadPercent = sent.total ? Math.floor(100 * sent.published / sent.total) : 0
  const slots = settings.perDay === 'all' ? 1 : settings.times.length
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
        <h2 id="export-title" className="display-title">{publish.publishOnly ? 'Publish' : 'Export'}</h2>
        <p>Pick the clips on the left and set how they come out on the right.</p>
        <button className="icon-button modal-close" aria-label="Close export" title="Close (keeps going in the background)" onClick={onClose}><X size={18} /></button>
      </header>

      <div className="xd-body">
        <div className="xd-main">
          {publish.interrupted && !running && !uploading && <div className="xd-resume" role="status">
            {publish.interrupted.channel && <ChannelAvatar channel={publish.interrupted.channel} size={28} />}
            <div className="xd-resume-text"><strong>{publish.interrupted.count} upload{publish.interrupted.count === 1 ? '' : 's'} didn’t finish last time</strong>
              <small>{tiktok ? 'Resuming sends them to TikTok again from the start.' : 'Resuming continues from where YouTube left off, so nothing already sent is sent again.'}</small></div>
            <button className="button primary small" onClick={publish.onResume}>Resume</button>
            <button className="button ghost small" onClick={publish.onDiscardInterrupted}>Discard</button>
          </div>}
          {(summary || sent.total > 0) && <div className="xd-progress" role="status">
            {summary && <ProgressRow
              label={publish.publishOnly
                ? running ? canceling ? 'Canceling…' : 'Preparing clips' : allCanceled ? 'Canceled' : summary.failed ? 'Some clips could not be prepared' : 'Clips ready'
                : running ? canceling ? 'Canceling export…' : 'Exporting' : allCanceled ? 'Export canceled' : summary.failed ? 'Export finished with errors' : 'Export complete'}
              detail={`${summary.saved} of ${summary.total} ${publish.publishOnly ? 'ready' : 'saved'}${summary.failed ? ` · ${summary.failed} failed` : ''}${someCanceled ? ` · ${summary.canceled} canceled` : ''}${!running && summary.bytes && !publish.publishOnly ? ` · ${fileSize(summary.bytes)}` : ''}`}
              percent={running || allCanceled ? summary.percent : 100} problems={summary.failed > 0} />}
            {sent.total > 0 && <ProgressRow
              label={uploading ? `Uploading to ${publish.batchChannel?.title || service}` : sent.failed ? 'Upload paused or finished with errors' : 'Upload complete'}
              detail={`${sent.published} of ${sent.total} ${tiktok ? 'in TikTok drafts' : 'on YouTube'}${sent.failed ? ` · ${sent.failed} not done` : ''}`}
              percent={uploadPercent} problems={sent.failed > 0} channel={publish.batchChannel} />}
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
            const canEdit = publishing && !tiktok && !running && !uploading && !finished
            const goesPublic = on ? when.get(item.id) : undefined
            return <li key={item.id} className={`xd-row${on ? '' : ' off'}`}>
              <input type="checkbox" className="check" checked={on} disabled={running} aria-label={`Export ${item.title}`} onChange={() => onToggle(item.id)} />
              <span className="xd-thumb" style={{ aspectRatio: aspect }}>{item.thumbnail ? <img alt="" src={item.thumbnail} /> : null}</span>
              <div className="xd-row-main">
                <div className="xd-row-top">
                  <strong title={item.title}>{item.title}</strong>
                  <small>{String(item.number).padStart(2, '0')} · {clipDuration(item.duration)}</small>
                </div>
                <Status item={item} actions={actions} />
                {goesPublic && !item.publish && <small className="xd-when"><CalendarClock size={12} /> Goes public {formatWhen(goesPublic)}</small>}
                {publishing && !tiktok && !canEdit && <small className="xd-yt-line" title={text.title}>YouTube title: {text.title}</small>}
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
            <h3>Where it goes</h3>
            <label className="choice publish-toggle">
              <input type="checkbox" className="check" checked={saves} disabled={running || uploading || !publishing}
                onChange={event => publish.onKeepCopy(event.target.checked)} />
              <span><b>Save to this PC</b>
                <small>{saves ? 'Keep a copy of every clip.' : 'No copy is kept. Clips are deleted once YouTube has them.'}</small></span>
            </label>
            {saves && <div className="choice folder">
              <span className="mono" title={folder || undefined}>{folder || 'Ask where to save each time'}</span>
              <button className="link-button" disabled={running} onClick={onChangeFolder}>{folder ? 'Change' : 'Choose'}</button>
            </div>}
            {saves && <small className="xd-hint">Files are named like “{fileNameExample(fileNameParts)}.mp4”.</small>}

            <label className={`choice publish-toggle${publish.configured ? '' : ' off'}`}>
              <input type="checkbox" className="check" checked={publish.enabled && publish.configured} disabled={running || uploading || !publish.configured || (publish.enabled && !publish.keepCopy)}
                onChange={event => publish.onEnabled(event.target.checked)} />
              <span><b>Publish to {service}</b>
                <small>{publish.configured ? publish.enabled && !publish.keepCopy ? 'Turn “Save to this PC” back on to switch this off.' : tiktok ? 'Each clip is sent to your TikTok drafts when it is ready.' : 'Each clip goes up as soon as it is ready.' : 'YouTube publishing isn’t set up in this build.'}</small></span>
            </label>
            {publish.enabled && publish.destinations.youtube && publish.destinations.tiktok && <div className="xd-field"><span className="xd-label">Publish to</span>
              <div className="seg" role="group" aria-label="Where to publish">
                <button aria-pressed={!tiktok} disabled={running || uploading} onClick={() => publish.onDestination('youtube')}>YouTube</button>
                <button aria-pressed={tiktok} disabled={running || uploading} onClick={() => publish.onDestination('tiktok')}>TikTok</button>
              </div>
            </div>}
            {publish.enabled && publish.configured && (publish.channels.length === 0
              ? <div className="choice folder"><span>{tiktok ? 'No account connected yet.' : 'No channel connected yet.'}</span>
                <button className="link-button" onClick={publish.onOpenSettings}>Connect one</button></div>
              : <div className="publish-fields">
                <div className="xd-field"><span className="xd-label">{tiktok ? 'Account' : 'Channel'}</span>
                  <ChannelPicker channels={publish.channels} value={publish.channelId} disabled={running || uploading} onChange={publish.onChannel} label={tiktok ? 'TikTok account' : 'YouTube channel'} />
                </div>
                {tiktok && <small className="xd-hint">Videos arrive in your TikTok drafts. Open TikTok to add a caption and post them. TikTok only lets a few videos wait there at a time, and it can’t schedule posts.</small>}
                {!tiktok && <>
                <div className="xd-field"><span className="xd-label">When</span>
                  <div className="seg" role="group" aria-label="When it goes public">
                    <button aria-pressed={publish.schedule.when === 'now'} disabled={running || uploading} onClick={() => publish.schedule.onWhen('now')}>Right away</button>
                    <button aria-pressed={publish.schedule.when === 'schedule'} disabled={running || uploading} onClick={() => publish.schedule.onWhen('schedule')}><CalendarClock size={14} /> Schedule</button>
                  </div>
                </div>
                {publish.schedule.when === 'now' && <div className="xd-field"><span className="xd-label">Who can watch</span>
                  <div className="seg" role="group" aria-label="Who can watch">
                    {PRIVACY_OPTIONS.map(option => <button key={option.value} aria-pressed={publish.privacy === option.value} disabled={running || uploading}
                      onClick={() => publish.onPrivacy(option.value)}>{option.label}</button>)}
                  </div>
                  <small>{PRIVACY_OPTIONS.find(option => option.value === publish.privacy)?.detail}</small>
                </div>}
                {publish.schedule.when === 'schedule' && <div className="xd-schedule">
                  <label className="xd-field"><span className="xd-label">First goes public on</span>
                    <input type="date" className="publish-select" value={settings.firstDate} min={dateString(new Date())} disabled={running || uploading}
                      onChange={event => publish.schedule.onFirstDate(event.target.value)} />
                  </label>
                  <label className="xd-field"><span className="xd-label">How many a day</span>
                    <select className="publish-select" value={String(settings.perDay)} disabled={running || uploading}
                      onChange={event => publish.schedule.onPerDay(event.target.value === 'all' ? 'all' : Number(event.target.value))}>
                      <option value="all">All at once</option>
                      {Array.from({ length: MAX_PER_DAY }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1} per day</option>)}
                    </select>
                  </label>
                  <div className="xd-field"><span className="xd-label">{slots > 1 ? 'At these times' : 'At'}</span>
                    <div className="xd-times">{Array.from({ length: slots }, (_, index) => <input key={index} type="time" className="publish-select"
                      aria-label={slots > 1 ? `Time ${index + 1}` : 'Time of day'} value={settings.times[index] ?? ''} disabled={running || uploading}
                      onChange={event => publish.schedule.onTime(index, event.target.value)} />)}</div>
                  </div>
                  {settings.perDay !== 'all' && chosen.length > 1 && <div className="xd-shuffle">
                    <label className="publish-kids"><input type="checkbox" className="check" checked={settings.shuffle} disabled={running || uploading}
                      onChange={event => publish.schedule.onShuffle(event.target.checked)} /> Shuffle the order</label>
                    {settings.shuffle && <button className="link-button" disabled={running || uploading} onClick={publish.schedule.onShuffleAgain}>Shuffle again</button>}
                  </div>}
                  <small className="xd-hint">Everything uploads now and stays private. YouTube makes each video public at its time.</small>
                  {problem && <small className="xd-problem" role="alert">{problem}</small>}
                </div>}
                <label className="xd-field"><span className="xd-label">Description for all clips</span>
                  <textarea className="publish-description" rows={3} maxLength={5000} placeholder="Optional" value={publish.description}
                    disabled={running || uploading} onChange={event => publish.onDescription(event.target.value)} />
                  <small>Titles come from your clip titles. Use “YouTube title” on a clip to change its title or give it its own description.</small>
                </label>
                <label className="publish-kids"><input type="checkbox" className="check" checked={publish.madeForKids} disabled={running || uploading}
                  onChange={event => publish.onMadeForKids(event.target.checked)} /> Made for kids <small>YouTube asks for this on every video.</small></label>
                {chosen.length > MANY && <small className="xd-hint">YouTube limits how many videos MiniVidCut can upload in a day. If the limit is reached, uploads pause and you can carry on tomorrow.</small>}
                </>}
              </div>)}
          </section>
        </aside>
      </div>

      <footer className="xd-foot">
        {publishing && selectedChannel && <ChannelAvatar channel={selectedChannel} size={34} />}
        <div className="xd-plan" aria-live="polite">
          <strong>{finished ? problems ? 'Finished with some problems' : allCanceled ? 'Canceled' : 'All done' : plan.headline}</strong>
          <span title={plan.detail}>{finished
            ? publish.publishOnly || (!saves && sent.total)
              ? `${sent.published} of ${sent.total} ${tiktok ? 'in TikTok drafts' : 'on YouTube'}${problems ? ` · ${problems} not done` : ''}`
              : `${summary?.saved ?? 0} exported${sent.total ? ` · ${sent.published} of ${sent.total} ${tiktok ? 'in TikTok drafts' : 'on YouTube'}` : ''}${problems ? ` · ${problems} failed` : ''}${someCanceled ? ` · ${summary?.canceled} canceled` : ''}`
            : needsChannel ? `Connect a ${tiktok ? 'TikTok account' : 'YouTube channel'}, or turn off publishing, to continue.` : problem ?? plan.detail}</span>
        </div>
        <div className="xd-actions">
          {running && <button className="button outline" disabled={canceling} onClick={onCancel}>{canceling ? 'Canceling…' : 'Cancel'}</button>}
          {!running && uploading && <button className="button outline" onClick={publish.onCancelUploads}>Cancel uploads</button>}
          {finished && (summary?.saved ?? 0) > 0 && !publish.publishOnly && <button className="button outline" onClick={onShowFolder}><FolderOpen size={15} /> Show in folder</button>}
          {finished && <button className="button outline" onClick={() => setAgain(true)}>{publish.publishOnly ? 'Publish more' : 'Export again'}</button>}
          {finished
            ? <button className="button primary large" onClick={onClose}><Check size={16} /> Done</button>
            : <button className="button primary large" disabled={running || uploading || !chosen.length || needsChannel || Boolean(problem)} onClick={onExport}>
              {running || uploading ? <LoaderCircle size={16} className="spin" /> : scheduling ? <CalendarClock size={16} /> : publishing ? <Upload size={16} /> : <ArrowDownToLine size={16} />}
              {running ? publish.publishOnly ? 'Preparing…' : 'Exporting…' : uploading ? 'Uploading…' : plan.action}
            </button>}
        </div>
      </footer>
    </section>
  </div>
}
