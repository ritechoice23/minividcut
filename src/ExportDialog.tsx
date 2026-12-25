import { Choice } from './ui/controls'
import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import { ArrowDownToLine, CalendarClock, Check, ChevronDown, ChevronRight, Copy, ExternalLink, FolderOpen, Link, LoaderCircle, Monitor, Smartphone, Subtitles, TriangleAlert, Upload, X } from 'lucide-react'
import { clipDuration } from './clip'
import { ClipOutputFields } from './ClipOutputFields'
import { frameSize, type ClipOutput } from './clip-output'
import { exportPlan } from './export-plan'
import { fileSize } from './export-progress'
import type { ExportState } from './export-progress'
import { fileNameExample, QUALITY_OPTIONS } from './preferences'
import type { Destination, FileNameParts, Format, Quality } from './preferences'
import { arrivedText, eligibleTargets, fitDescription, DESTINATION_NAME, PRIVACY_OPTIONS, resolveClipText, serviceNames } from './publish'
import type { ClipEdit, ClipPublish, Privacy } from './publish'
import { buildSchedule, dateString, describeSchedule, formatWhen, MAX_PER_DAY, scheduleProblem, takenSlots, takenWarning } from './schedule'
import type { ScheduleSettings } from './schedule'
import { ChannelAvatar } from './ChannelAvatar'
import { ChannelPicker } from './ChannelPicker'
import type { YouTubeChannel } from './youtube'
import type { PublishAccount } from './usePublisher'
import type { ClipPublishInfo } from './publish'
import type { Duplicate, Footage, PlannedClip } from './duplicates'

export type ExportItem = {
  id: number; title: string; number: number; duration: number
  thumbnail?: string; needsCaptions: boolean; state?: ExportState; publish?: ClipPublishInfo
  /** The title this clip gets on YouTube unless the person changes it. */
  publishTitle: string
  /** The description the assistant wrote for the clip, if any. */
  publishDescription?: string
  /** Where the clip was cut from, and how long its upload will be (null when not known yet). Used to spot repeats. */
  footage?: Footage | null
  uploadSeconds?: number | null
}
export type ExportSummary = { percent: number; saved: number; total: number; active: number; failed: number; bytes: number; canceled: number }

/** Everything the export window needs to publish to YouTube. */
export type PublishPanel = {
  /** False when this build has no credentials for any of the services. */
  configured: boolean
  /** Every connected YouTube channel, TikTok account, Facebook Page and Instagram account. */
  accounts: PublishAccount[]
  /** The accounts clips go to, by key. Every clip is sent to each of them. */
  selected: string[]
  onToggleTarget: (key: string) => void
  hasYouTube: boolean
  hasTikTok: boolean
  /** Which services the chosen accounts belong to. */
  destinations: Destination[]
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
    /** Go-public times the chosen channels already have videos waiting for. */
    taken: string[]
    onWhen: (when: 'now' | 'schedule') => void
    onFirstDate: (date: string) => void
    onPerDay: (perDay: number | 'all') => void
    onTime: (index: number, time: string) => void
    onShuffle: (shuffle: boolean) => void
    onShuffleAgain: () => void
  }
  /** For each clip, the videos already on the chosen accounts that look like it. */
  duplicatesOf: (clips: readonly PlannedClip[]) => ReadonlyMap<number, Duplicate[]>
  /** YouTube is still being asked what the channels hold. */
  checkingDuplicates: boolean
  /** A channel could not be read, so only this PC's own uploads were checked for it. */
  duplicateCheckFailed: boolean
  /** Files are uploading, or waiting for their clip to finish encoding. */
  busy: boolean
  counts: { total: number; published: number; failed: number; uploading: number; waiting: number }
  /** The same counts for each account, so each one shows its own progress. */
  targetCounts: { key: string; counts: { total: number; published: number; failed: number; uploading: number; waiting: number } }[]
  /** The channel the current batch goes to, which may differ from the one picked for the next export. */
  batchAccounts: PublishAccount[]
  onEnabled: (enabled: boolean) => void
  onKeepCopy: (keep: boolean) => void
  onPrivacy: (privacy: Privacy) => void
  onDescription: (text: string) => void
  onMadeForKids: (value: boolean) => void
  onEdit: (clipId: number, change: ClipEdit) => void
  onRetry: (clipId: number) => void
  /** Uploads left over from last time (the app was closed before they finished). */
  interrupted: { count: number; accounts: PublishAccount[] } | null
  onResume: () => void
  onDiscardInterrupted: () => void
  /** Stops one clip's upload, leaving the others going. */
  onCancelClip: (clipId: number) => void
  onCancelUploads: () => void
  onRetryAll: () => void
  onOpenSettings: () => void
}

type Actions = {
  /** Looks up a connected account, to show its picture and name beside its own progress. */
  accountOf: (destination: Destination, channelId: string) => PublishAccount | undefined
  onRetry: (clipId: number) => void; onOpenSettings: () => void; onShowFolder: () => void; onAddCaptions: (id: number) => void
  /** Clips exist only to be uploaded, so there is no folder to show. */
  publishOnly: boolean
  /** Stops one clip's export while the rest carry on. */
  onCancelExport: (clipId: number) => void
  onCancelUpload: (clipId: number) => void
}

/** How many videos in one go before it is worth warning about YouTube's daily limit. */
const MANY = 5

function Meter({ label, percent }: { label: string; percent: number }) {
  return <span className="xd-meter" role="progressbar" aria-label={label} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></span>
}

/** An account in the shape the avatar shows. */
const asChannel = (account: PublishAccount): YouTubeChannel => ({ id: account.id, title: account.title, handle: account.handle, avatar: account.avatar })

/** Asks TikTok whether a sent video reached the drafts. Drafts only show in the TikTok app, so this is how to be sure. */
function TikTokCheck({ accountId, id }: { accountId: string; id: string }) {
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  async function check() {
    setBusy(true)
    try {
      const answer = await invoke<{ state: string; message: string }>('tiktok_check_video', { accountId, publishId: id })
      setResult(answer.message)
    } catch (error) {
      setResult(typeof error === 'string' && error ? error.slice(0, 200) : 'Couldn’t reach TikTok.')
    } finally {
      setBusy(false)
    }
  }
  return <>
    <button className="link-button" disabled={busy} onClick={() => void check()}>{busy ? 'Checking…' : 'Check on TikTok'}</button>
    {result && <em className="xd-check">{result}</em>}
  </>
}

/** How one account's uploads of a clip are going, in a few words. */
function placeText(state: ClipPublish, destination: Destination): string {
  switch (state.status) {
    case 'waiting': return 'Waiting'
    case 'uploading': return `Uploading ${Math.floor(state.fraction * 100)}%`
    case 'published': return destination === 'tiktok' ? 'Sent to your TikTok drafts · open the TikTok app and check Inbox' : state.publishAt && destination === 'youtube' ? `Scheduled · public ${formatWhen(new Date(state.publishAt))}` : `On ${DESTINATION_NAME[destination]}`
    case 'failed': return `Failed: ${state.error}`
    case 'canceled': return 'Canceled'
    case 'skipped': return ''
  }
}

/** The clip's status line, and under it each account's own progress when it goes to several. */
function StatusBlock({ item, actions }: { item: ExportItem; actions: Actions }) {
  const up = item.publish
  const places = up?.perTarget && ['waiting', 'uploading', 'failed'].includes(up.status) ? up.perTarget : null
  return <>
    <Status item={item} actions={actions} />
    {places && <ul className="xd-places" aria-label="Progress for each account">{places.map(place => {
      const account = actions.accountOf(place.destination, place.channelId)
      return <li key={`${place.destination}:${place.channelId}`} className={place.state.status === 'failed' ? 'error' : ''}>
        {account && <ChannelAvatar channel={asChannel(account)} size={18} />}
        <span>{account?.title ?? DESTINATION_NAME[place.destination]} · {placeText(place.state, place.destination)}</span>
        {place.state.status === 'uploading' && <Meter label={`${account?.title ?? 'Account'} upload progress`} percent={Math.floor(place.state.fraction * 100)} />}
      </li>
    })}</ul>}
  </>
}

function EpisodeHandoff({ url, studioLinks }: { url: string; studioLinks: string[] }) {
  const [copyStatus, setCopyStatus] = useState('')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopyStatus('Link copied')
    } catch {
      setCopyStatus('Could not copy link')
    }
  }
  return <div className="xd-episode">
    <span title={url}><Link size={13} /> Full episode</span>
    <button type="button" className="link-button" aria-label="Copy full episode link" onClick={() => void copy()}><Copy size={12} /> Copy link</button>
    <small role="status">{copyStatus}</small>
    {studioLinks.length > 0 && <div className="xd-studio">
      {studioLinks.map((href, index) => <a key={href} className="link-button" href={href} target="_blank" rel="noopener noreferrer"
        title="Open the Short in YouTube Studio, select the full episode under Related video, then save.">
        Set related video{studioLinks.length > 1 ? ` (${index + 1})` : ''} <ExternalLink size={12} />
      </a>)}
    </div>}
  </div>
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
        if (up.perTarget) return <span className="xd-status running">Uploading
          <button className="link-button" onClick={() => actions.onCancelUpload(item.id)}>Cancel</button></span>
        return <span className="xd-status running">{up.live ? 'Uploading as it’s made' : 'Uploading'} {percent}%{up.files > 1 ? ` · file ${Math.min(up.files, up.filesDone + 1)} of ${up.files}` : ''}
          <button className="link-button" onClick={() => actions.onCancelUpload(item.id)}>Cancel</button>
          <Meter label={`${item.title} upload progress`} percent={percent} /></span>
      }
      case 'published': return <span className="xd-status ok">
        {up.publishAt ? <><CalendarClock size={13} /> Scheduled · public {formatWhen(new Date(up.publishAt))}</> : <><Check size={13} /> {up.places.map(place => place.destination === 'tiktok' ? 'Sent to your TikTok drafts · open the TikTok app and check Inbox' : `On ${DESTINATION_NAME[place.destination]}`).join(' · ')}</>}
        {up.publishAt && up.places.some(place => place.destination === 'tiktok') ? ' · TikTok draft' : ''}
        {up.files > 1 ? ` · ${up.files} videos` : ''}
        {up.places.filter(place => place.destination !== 'tiktok' && place.url).map(place => <a key={place.url} className="link-button" href={place.url} target="_blank" rel="noopener noreferrer">Watch</a>)}
        {up.places.filter(place => place.destination === 'tiktok').map(place => <TikTokCheck key={`${place.channelId}:${place.id}`} accountId={place.channelId} id={place.id} />)}</span>
      case 'failed': {
        // With several accounts, each one's own line says what happened; here only say how many were affected.
        const failed = up.perTarget?.filter(place => place.state.status === 'failed') ?? []
        const reconnect = up.reconnect || failed.some(place => place.state.status === 'failed' && place.state.reconnect)
        return <span className="xd-status error"><TriangleAlert size={13} /> {up.perTarget
          ? `Failed on ${failed.length} of ${up.perTarget.length} accounts · the others are not affected`
          : `Upload failed: ${up.error}`}
        {reconnect && <button className="link-button" onClick={actions.onOpenSettings}>Open Settings</button>}
        <button className="link-button" onClick={() => actions.onRetry(item.id)}>Try again</button></span>
      }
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
  open, items, checked, aspect, selectedId, format, quality, output, folder, fileNameParts, running, canceling, summary, publish, episodeUrl, episodeProjectId,
  onClose, onToggle, onCheckAll, onFormat, onQuality, onOutput, onChangeFolder, onExport, onCancel, onShowFolder, onAddCaptions, onCancelClip,
}: {
  open: boolean; items: ExportItem[]; checked: Set<number>; aspect: number; selectedId: number | null
  format: Format; quality: Quality; output: ClipOutput; folder: string; fileNameParts: FileNameParts
  running: boolean; canceling: boolean; summary: ExportSummary | null; publish: PublishPanel
  episodeUrl?: string; episodeProjectId?: string
  onClose: () => void; onToggle: (id: number) => void; onCheckAll: (ids: number[]) => void
  onFormat: (format: Format) => void; onQuality: (quality: Quality) => void
  onOutput: (output: ClipOutput) => void
  onChangeFolder: () => void; onExport: () => void; onCancel: () => void
  onShowFolder: () => void; onAddCaptions: (id: number) => void
  /** Stops one clip's export while the rest carry on. */
  onCancelClip: (clipId: number) => void
}) {
  const [editing, setEditing] = useState<Set<number>>(new Set())
  /** After a finished export the person can choose "Export again" to get the button back. */
  const [again, setAgain] = useState(false)
  /** The repeats the person has chosen to upload again, so a new one asks afresh. */
  const [accepted, setAccepted] = useState('')
  useEffect(() => { if (!open) setAccepted('') }, [open])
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
  const publishing = publish.enabled && publish.configured && publish.accounts.length > 0
  const targetAccounts = publish.accounts.filter(account => publish.selected.includes(account.key))
  const channelName = targetAccounts.length === 1 ? targetAccounts[0].title : targetAccounts.length > 1 ? `${targetAccounts.length} accounts` : ''
  const { hasYouTube, hasTikTok, destinations } = publish
  const hasMeta = destinations.includes('facebook') || destinations.includes('instagram')
  // Where the clips end up, for wording: "YouTube", "YouTube and TikTok", and so on.
  const service = serviceNames(destinations) || 'YouTube'
  const arrived = destinations.length === 1 ? arrivedText(destinations[0]) : 'sent'
  const sent = publish.counts
  const finished = Boolean(summary) && !running && !uploading && !again
  // Everything was canceled, as opposed to a few clips being left out of an otherwise finished export.
  const allCanceled = Boolean(summary) && summary!.canceled > 0 && summary!.canceled === summary!.total
  const someCanceled = (summary?.canceled ?? 0) > 0 && !allCanceled
  const canSolo = selectedId !== null && items.length > 1 && items.some(item => item.id === selectedId)
  // Upload is ticked but there is nowhere to send it, so the export cannot start yet.
  const needsChannel = publish.enabled && publish.configured && publish.accounts.length === 0
  const canSchedule = hasYouTube || publish.schedule.when === 'schedule'
  const scheduling = publishing && canSchedule && publish.schedule.when === 'schedule'
  const settings = publish.schedule.settings
  const dates = scheduling ? buildSchedule(chosen.length, settings) : []
  const problem = scheduling && !hasYouTube ? 'Select a YouTube channel to schedule.' : scheduling ? scheduleProblem(dates, settings, new Date()) : null
  const takenNote = scheduling && !problem ? takenWarning(takenSlots(dates, publish.schedule.taken)) : ''
  const when = new Map(chosen.map((item, index) => [item.id, dates[index]]))
  const saves = !publishing || publish.keepCopy
  const plan = exportPlan({
    clips: chosen.length, duration: clipDuration(total), format, quality, folder: saves ? folder : null,
    upload: publishing ? { channel: channelName, destination: hasYouTube ? 'youtube' : destinations[0], privacy: publish.privacy, schedule: scheduling ? describeSchedule(dates, settings) : '' } : null,
  })
  const actions: Actions = {
    accountOf: (destination, channelId) => publish.accounts.find(account => account.destination === destination && account.id === channelId),
    onRetry: publish.onRetry, onOpenSettings: publish.onOpenSettings, onShowFolder, onAddCaptions, publishOnly: publish.publishOnly,
    onCancelExport: onCancelClip, onCancelUpload: publish.onCancelClip,
  }
  const problems = (summary?.failed ?? 0) + sent.failed
  const uploadPercent = sent.total ? Math.floor(100 * sent.published / sent.total) : 0
  const slots = settings.perDay === 'all' ? 1 : settings.times.length
  // Clips that look as if they are on the chosen accounts already. Not shown once this export has sent them.
  const checking = publishing && !running && !uploading && !finished
  const duplicates = checking ? publish.duplicatesOf(items.map(item => ({
    id: item.id, footage: item.footage ?? null, seconds: item.uploadSeconds ?? null,
    title: resolveClipText(item.publishTitle, publish.description, publish.edits[item.id], item.publishDescription).title,
  }))) : new Map<number, Duplicate[]>()
  const repeated = chosen.filter(item => duplicates.has(item.id))
  // The near-certain ones hold the button until they are unticked or accepted.
  const certain = repeated.filter(item => duplicates.get(item.id)?.[0]?.strength === 'same')
  const certainKey = certain.map(item => item.id).join(',')
  const waitingForCheck = checking && publish.checkingDuplicates && chosen.length > 0
  const held = certain.length > 0 && accepted !== certainKey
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
            {publish.interrupted.accounts[0] && <ChannelAvatar channel={asChannel(publish.interrupted.accounts[0])} size={28} />}
            <div className="xd-resume-text"><strong>{publish.interrupted.count} upload{publish.interrupted.count === 1 ? '' : 's'} from last time missed a publish time</strong>
              <small>Resuming asks before it moves the schedule, and sends only what hasn’t reached its account yet.</small></div>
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
            {sent.total > 0 && (publish.targetCounts.length > 1
              ? publish.targetCounts.map(entry => {
                const account = publish.accounts.find(item => item.key === entry.key)
                const n = entry.counts
                const here = n.uploading > 0 || (uploading && n.waiting > 0)
                return <ProgressRow key={entry.key} label={`${here ? 'Uploading to ' : ''}${account?.title ?? 'Account'}`}
                  detail={`${n.published} of ${n.total} ${account ? arrivedText(account.destination) : 'sent'}${n.failed ? ` · ${n.failed} not done` : ''}`}
                  percent={n.total ? Math.floor(100 * n.published / n.total) : 0} problems={n.failed > 0} channel={account ? asChannel(account) : undefined} />
              })
              : <ProgressRow
              label={uploading ? `Uploading to ${publish.batchAccounts.length === 1 ? publish.batchAccounts[0].title : publish.batchAccounts.length > 1 ? `${publish.batchAccounts.length} accounts` : service}` : sent.failed ? 'Upload paused or finished with errors' : 'Upload complete'}
              detail={`${sent.published} of ${sent.total} ${arrived}${sent.failed ? ` · ${sent.failed} not done` : ''}`}
              percent={uploadPercent} problems={sent.failed > 0} channel={publish.batchAccounts[0] ? asChannel(publish.batchAccounts[0]) : undefined} />)}
            {(running || uploading) && <small className="xd-hint">You can close this window and keep editing. Follow progress in Activity below the timeline.</small>}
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

          {checking && publish.checkingDuplicates && <small className="xd-hint" role="status">Checking YouTube for videos you already uploaded…</small>}
          {checking && publish.duplicateCheckFailed && !publish.checkingDuplicates && <small className="xd-problem" role="status">Couldn’t read every YouTube channel, so only uploads made from this PC were checked.</small>}
          {repeated.length > 0 && <div className="xd-resume xd-repeats" role="status">
            <TriangleAlert size={20} />
            <div className="xd-resume-text"><strong>{repeated.length === 1 ? '1 ticked clip looks' : `${repeated.length} ticked clips look`} already uploaded</strong>
              <small>Check the videos listed under {repeated.length === 1 ? 'it' : 'them'} before uploading again.</small>
              {certain.length > 0 && <label className="publish-kids"><input type="checkbox" className="check" checked={!held}
                onChange={event => setAccepted(event.target.checked ? certainKey : '')} /> Upload again anyway</label>}
            </div>
            <button className="button outline small" onClick={() => onCheckAll(chosen.filter(item => !duplicates.has(item.id)).map(item => item.id))}>Untick {repeated.length === 1 ? 'it' : 'them'}</button>
          </div>}

          <ol className="xd-list">{items.map(item => {
            const on = checked.has(item.id)
            const edit = publish.edits[item.id]
            const text = resolveClipText(item.publishTitle, publish.description, edit, item.publishDescription)
            const custom = text.customTitle || text.customDescription
            const open = editing.has(item.id)
            const canEdit = publishing && hasYouTube && !running && !uploading && !finished
            const goesPublic = on ? when.get(item.id) : undefined
            const uploadedEpisode = item.publish?.episode
            const studioLinks = episodeUrl && episodeProjectId && uploadedEpisode?.projectId === episodeProjectId && uploadedEpisode.url === episodeUrl
              ? uploadedEpisode.studioLinks : []
            const showEpisode = episodeUrl && (studioLinks.length > 0 || (on && publishing && hasYouTube && format === 'portrait'))
            return <li key={item.id} className={`xd-row${on ? '' : ' off'}`}>
              <input type="checkbox" className="check" checked={on} disabled={running} aria-label={`Export ${item.title}`} onChange={() => onToggle(item.id)} />
              <span className="xd-thumb" style={{ aspectRatio: aspect }}>{item.thumbnail ? <img alt="" src={item.thumbnail} /> : null}</span>
              <div className="xd-row-main">
                <div className="xd-row-top">
                  <strong title={item.title}>{item.title}</strong>
                  <small>{String(item.number).padStart(2, '0')} · {clipDuration(item.duration)}</small>
                </div>
                <StatusBlock item={item} actions={actions} />
                {duplicates.has(item.id) && <ul className="xd-repeat-list" aria-label="Videos that look like this clip">
                  {duplicates.get(item.id)!.slice(0, 3).map(match => {
                    const account = actions.accountOf(match.destination, match.channelId)
                    return <li key={`${match.destination}:${match.channelId}:${match.url}:${match.title}`}>
                      <span>{match.strength === 'same' ? 'Already' : 'May already be'} on {account?.title ?? DESTINATION_NAME[match.destination]}: “{match.title}” · {match.reason}</span>
                      {match.url && <a className="link-button" href={match.url} target="_blank" rel="noopener noreferrer">Watch</a>}
                    </li>
                  })}
                </ul>}
                {goesPublic && !item.publish && <small className="xd-when"><CalendarClock size={12} /> Goes public {formatWhen(goesPublic)}</small>}
                {publishing && hasYouTube && !canEdit && <small className="xd-yt-line" title={text.title}>YouTube title: {text.title}</small>}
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
                      placeholder={publish.description ? 'Leave empty to use the description for all clips' : item.publishDescription || 'Optional'}
                      onChange={event => publish.onEdit(item.id, { description: fitDescription(event.target.value) })} />
                  </label>
                  {custom && <button type="button" className="link-button" onClick={() => publish.onEdit(item.id, { title: '', description: '' })}>Reset to default</button>}
                </div>}
                {showEpisode && <EpisodeHandoff key={episodeUrl} url={episodeUrl} studioLinks={studioLinks} />}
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
              <small>{frameSize(format, output.clipResolution)} · {format === 'portrait' ? 'for Shorts, Reels and TikTok' : 'for YouTube and TVs'}</small>
            </div>
            <div className="xd-field">
              <span className="xd-label">Quality</span>
              <div className="seg" role="radiogroup" aria-label="Export quality">
                {QUALITY_OPTIONS.map(option => <button key={option.value} role="radio" aria-checked={quality === option.value} aria-pressed={quality === option.value}
                  disabled={running} onClick={() => onQuality(option.value)}>{option.title}</button>)}
              </div>
              <small>{QUALITY_OPTIONS.find(option => option.value === quality)?.detail}</small>
            </div>
            <ClipOutputFields output={output} disabled={running} onChange={onOutput}
              row={(title, detail, control) => <div className="xd-field"><span className="xd-label">{title}</span>{control}<small>{detail}</small></div>} />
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
              <span><b>Publish to {publish.accounts.length ? service : 'your accounts'}</b>
                <small>{publish.configured ? publish.enabled && !publish.keepCopy ? 'Turn “Save to this PC” back on to switch this off.' : 'Each clip goes to every account you pick below as soon as it is ready.' : 'Publishing isn’t set up in this build of MiniVidCut.'}</small></span>
            </label>
            {publish.enabled && publish.configured && (publish.accounts.length === 0
              ? <div className="choice folder"><span>No account connected yet.</span>
                <button className="link-button" onClick={publish.onOpenSettings}>Connect one</button></div>
              : <div className="publish-fields">
                <div className="xd-field"><span className="xd-label">Publish to</span>
                  <div className="xd-targets" role="group" aria-label="Accounts to publish to">
                    {eligibleTargets(publish.accounts, scheduling).map(account => {
                      const on = publish.selected.includes(account.key)
                      return <label key={account.key} className={`xd-target${on ? ' on' : ''}`}>
                        <input type="checkbox" className="check" checked={on} disabled={running || uploading || (on && (publish.selected.length === 1 || (scheduling && account.destination === 'youtube' && targetAccounts.filter(item => item.destination === 'youtube').length === 1)))}
                          onChange={() => publish.onToggleTarget(account.key)} />
                        <ChannelAvatar channel={asChannel(account)} size={26} />
                        <span><b>{account.title}</b><small>{DESTINATION_NAME[account.destination]}</small></span>
                      </label>
                    })}
                  </div>
                </div>
                {hasTikTok && <small className="xd-hint">{hasYouTube || hasMeta
                  ? 'TikTok gets each clip as a draft: open TikTok to add a caption and post it.'
                  : 'Clips arrive in your TikTok drafts. Open TikTok to add a caption and post them. TikTok only lets a few videos wait there at a time, and it can’t take a title, privacy or schedule.'}</small>}
                {hasMeta && <small className="xd-hint">Facebook and Instagram post Reels immediately. Choose YouTube to schedule instead.</small>}
                {canSchedule && <>
                <div className="xd-field"><span className="xd-label">When</span>
                  <div className="seg" role="group" aria-label="When it goes public">
                    <button aria-pressed={publish.schedule.when === 'now'} disabled={running || uploading} onClick={() => publish.schedule.onWhen('now')}>Right away</button>
                    <button aria-pressed={publish.schedule.when === 'schedule'} disabled={running || uploading} onClick={() => publish.schedule.onWhen('schedule')}><CalendarClock size={14} /> Schedule</button>
                  </div>
                </div>
                {publish.schedule.when === 'now' && hasYouTube && <div className="xd-field"><span className="xd-label">Who can watch</span>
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
                    <Choice bare label="How many a day" value={String(settings.perDay)} disabled={running || uploading}
                      options={[{ value: 'all', label: 'All at once' }, ...Array.from({ length: MAX_PER_DAY }, (_, index) => ({ value: String(index + 1), label: `${index + 1} per day` }))]}
                      onChange={value => publish.schedule.onPerDay(value === 'all' ? 'all' : Number(value))} />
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
                  <small className="xd-hint">YouTube keeps each upload private until its scheduled time.</small>
                  {problem && <small className="xd-problem" role="alert">{problem}</small>}
                  {takenNote && <small className="xd-problem" role="status">{takenNote}</small>}
                </div>}
                </>}
                {hasYouTube && <>
                <label className="xd-field"><span className="xd-label">Description for all clips</span>
                  <textarea className="publish-description" rows={3} maxLength={5000} placeholder="Optional" value={publish.description}
                    disabled={running || uploading} onChange={event => publish.onDescription(fitDescription(event.target.value))} />
                  <small>Titles come from your clip titles, and each clip’s description is written for it by your AI assistant unless you type one here. Use “YouTube title” on a clip to change its title or give it its own description.</small>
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
        {publishing && <div className="xd-faces">{(publish.busy || finished ? publish.batchAccounts : targetAccounts).slice(0, 3).map(account =>
          <ChannelAvatar key={account.key} channel={asChannel(account)} size={34} />)}</div>}
        <div className="xd-plan" aria-live="polite">
          <strong>{finished ? problems ? 'Finished with some problems' : allCanceled ? 'Canceled' : 'All done' : plan.headline}</strong>
          <span title={plan.detail}>{finished
            ? publish.publishOnly || (!saves && sent.total)
              ? `${sent.published} of ${sent.total} ${arrived}${problems ? ` · ${problems} not done` : ''}`
              : `${summary?.saved ?? 0} exported${sent.total ? ` · ${sent.published} of ${sent.total} ${arrived}` : ''}${problems ? ` · ${problems} failed` : ''}${someCanceled ? ` · ${summary?.canceled} canceled` : ''}`
            : needsChannel ? 'Connect an account, or turn off publishing, to continue.' : problem
              ?? (held ? 'Untick the clips that are already uploaded, or tick “Upload again anyway”.' : plan.detail)}</span>
        </div>
        <div className="xd-actions">
          {running && <button className="button outline" disabled={canceling} onClick={onCancel}>{canceling ? 'Canceling…' : 'Cancel'}</button>}
          {!running && uploading && <button className="button outline" onClick={publish.onCancelUploads}>Cancel uploads</button>}
          {!running && sent.failed > 0 && <button className="button outline" onClick={publish.onRetryAll}>Retry all failed ({sent.failed})</button>}
          {finished && (summary?.saved ?? 0) > 0 && !publish.publishOnly && <button className="button outline" onClick={onShowFolder}><FolderOpen size={15} /> Show in folder</button>}
          {finished && <button className="button outline" onClick={() => setAgain(true)}>{publish.publishOnly ? 'Publish more' : 'Export again'}</button>}
          {finished
            ? <button className="button primary large" onClick={onClose}><Check size={16} /> Done</button>
            : <button className="button primary large" disabled={running || uploading || !chosen.length || needsChannel || Boolean(problem) || waitingForCheck || held} onClick={onExport}>
              {running || uploading ? <LoaderCircle size={16} className="spin" /> : scheduling ? <CalendarClock size={16} /> : publishing ? <Upload size={16} /> : <ArrowDownToLine size={16} />}
              {running ? publish.publishOnly ? 'Preparing…' : 'Exporting…' : uploading ? 'Uploading…' : plan.action}
            </button>}
        </div>
      </footer>
    </section>
  </div>
}
