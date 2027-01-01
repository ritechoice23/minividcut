import { useState } from 'react'
import { LoaderCircle, LogIn, Plus } from 'lucide-react'
import { ChannelAvatar } from '../ChannelAvatar'
import type { useYouTube } from '../useYouTube'
import type { ChannelDraft } from './live-draft'
import { addLabel, channelRows, draftProblem, draftDetails } from './streaming'
import type { Destination, LiveDetails, LivePrivacy } from './types'

const PRIVACY: { value: LivePrivacy; label: string; note: string }[] = [
  { value: 'public', label: 'Public', note: 'Anyone can find and watch it.' },
  { value: 'unlisted', label: 'Unlisted', note: 'Anyone with the link can watch it.' },
  { value: 'private', label: 'Private', note: 'Only you and people you invite in YouTube Studio can watch it. Good for a test.' },
]

/** One choice out of a few, side by side. */
export function Segments<T extends string>({ label, value, options, disabled, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; disabled?: boolean; onChange: (value: T) => void
}) {
  return <div className="rec-segments" role="group" aria-label={label}>{options.map(option =>
    <button key={option.value} type="button" aria-pressed={option.value === value} disabled={disabled} onClick={() => onChange(option.value)}>{option.label}</button>)}</div>
}

/** What a stream on a connected channel needs: which channels, a title and who may watch. */
export function LiveChannels({ youtube, destinations, draft, change, submit, close }: {
  youtube: ReturnType<typeof useYouTube>; destinations: Destination[]; draft: ChannelDraft
  change: (next: Partial<ChannelDraft>) => void
  /** Resolves with what went wrong, or null. */
  submit: (details: LiveDetails) => Promise<string | null>; close: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [wrong, setWrong] = useState<string | null>(null)
  const editing = draft.editing !== null
  const rows = channelRows(youtube.channels, destinations, draft.channels)
  const signingIn = youtube.busy === 'connect'
  const edit = (next: Partial<ChannelDraft>) => { change(next); setWrong(null) }
  const allow = async () => {
    setWrong(null)
    const channel = await youtube.connectLive()
    if (!channel) return
    if (!channel.live) { setWrong(`Google did not give permission to go live on ${channel.title}. Choose Allow live again and leave every box ticked.`); return }
    if (!destinations.some(item => item.channel === channel.id)) change({ channels: [...new Set([...draft.channels, channel.id])] })
  }
  const send = async () => {
    const problem = draftProblem(draft)
    if (problem) return setWrong(problem)
    setBusy(true)
    const failed = await submit(draftDetails(draft))
    setBusy(false)
    if (failed) setWrong(failed); else close()
  }
  const off = busy || signingIn
  const target = destinations.find(item => item.id === draft.editing)
  return <form onSubmit={event => { event.preventDefault(); void send() }}>
    {editing
      ? target && !rows.find(row => row.channel.id === target.channel)?.channel.live && <p className="rec-hint warn">MiniVidCut may not go live on this channel yet.{' '}
        <button type="button" className="ui-button" disabled={off} onClick={() => void allow()}><LogIn size={13} /> Allow live</button></p>
      : <div className="rec-accounts" role="group" aria-label="Channels">
        {rows.map(({ channel, added, chosen }) => <label key={channel.id} className="rec-account">
          <ChannelAvatar channel={channel} size={28} />
          <span><b>{channel.title}</b>{channel.handle && <small>{channel.handle}</small>}</span>
          {added ? <small>Already added</small>
            : channel.live ? <input type="checkbox" className="check" aria-label={`Go live on ${channel.title}`} checked={chosen} disabled={off}
              onChange={event => edit({ channels: event.target.checked ? [...draft.channels, channel.id] : draft.channels.filter(id => id !== channel.id) })} />
              : <button type="button" className="ui-button" disabled={off} aria-label={`Allow live on ${channel.title}`} onClick={() => void allow()}>Allow live</button>}
        </label>)}
        <button type="button" className="ui-button rec-account-add" disabled={off} onClick={() => void allow()}>
          <Plus size={14} /> {youtube.channels.length ? 'Connect another channel' : 'Connect a channel'}</button>
      </div>}
    {signingIn
      ? <p className="rec-hint" role="status"><LoaderCircle size={13} className="spin" /> Finish in your browser. Pick the channel, then leave every box ticked. <button type="button" className="ui-button" onClick={youtube.cancelConnect}>Cancel sign-in</button></p>
      : !editing && rows.some(row => !row.channel.live) && <p className="rec-hint">Google asks once for each channel, because uploading does not include going live. MiniVidCut uses it only to start and end your streams. Google has not approved this permission yet, so it may warn that it hasn't verified MiniVidCut.</p>}
    <label className="rec-field"><span>Title</span>
      <input type="text" maxLength={100} value={draft.title} disabled={off} placeholder="What viewers see on YouTube" autoFocus={editing}
        onChange={event => edit({ title: event.target.value })} /></label>
    <label className="rec-field"><span>Description (optional)</span>
      <textarea rows={3} maxLength={5000} value={draft.description} disabled={off} onChange={event => edit({ description: event.target.value })} /></label>
    <div className="rec-field"><span>Who can watch</span>
      <Segments label="Who can watch" value={draft.privacy} options={PRIVACY} disabled={off} onChange={privacy => edit({ privacy })} />
      <small>{PRIVACY.find(item => item.value === draft.privacy)?.note}</small></div>
    <label className="rec-kids"><input type="checkbox" className="check" checked={draft.madeForKids} disabled={off}
      onChange={event => edit({ madeForKids: event.target.checked })} /> Made for kids</label>
    {(wrong || youtube.error) && <p className="rec-hint bad" role="alert">{wrong || youtube.error}</p>}
    <footer>
      <button type="button" className="ui-button" disabled={busy} onClick={() => { if (signingIn) youtube.cancelConnect(); close() }}>Cancel</button>
      <button type="submit" className="ui-button primary" disabled={off || (!editing && !draft.channels.length)}>{editing ? 'Save' : addLabel(draft.channels.length)}</button>
    </footer>
  </form>
}
