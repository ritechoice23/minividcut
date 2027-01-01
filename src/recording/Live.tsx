import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { channelDraft, liveDraft } from './live-draft'
import { createPortal } from 'react-dom'
import { invoke } from '@tauri-apps/api/core'
import { ExternalLink, Pencil, Plus, Radio, Trash2 } from 'lucide-react'
import { useYouTube } from '../useYouTube'
import { LiveChannels, Segments } from './LiveChannels'
import { behind, chosen, joinLink, linkLabel, megabits, splitLink, uploadNeeded } from './streaming'
import { Choice, NameInput, Switch } from './parts'
import { clockLabel } from './studio'
import type { Destination, LiveDetails, LiveQuality, LiveState } from './types'

export type LiveActions = {
  /** Resolves with what is wrong with the link, or null once it is in the list. */
  add: (link: string) => Promise<string | null>
  /** The same for connected YouTube channels, which need no link. */
  addChannels: (channels: string[], details: LiveDetails) => Promise<string | null>
  /** Changes what viewers see of the next stream on a channel. */
  details: (id: string, details: LiveDetails) => Promise<string | null>
  remove: (id: string) => void
  rename: (id: string, name: string) => void
  toggle: (id: string, on: boolean) => void
  quality: (quality: LiveQuality) => void
  /** Resolves once the stream has opened, or could not. */
  start: () => Promise<void>
  /** Asks first. */
  end: () => void
}

/** The Live tab: paste links, choose which go out, go live. Recording is separate and unaffected. */
export function Live({ live, resolution, actions }: { live: LiveState; resolution: number; actions: LiveActions }) {
  const { open: asking } = useSyncExternalStore(liveDraft.subscribe, liveDraft.get)
  const [naming, setNaming] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const start = () => { setStarting(true); void actions.start().finally(() => setStarting(false)) }
  const count = chosen(live)
  const upload = uploadNeeded(live)
  const youtube = useYouTube()
  const change = (destination: Destination) => {
    if (!destination.details) return setNaming(destination.id)
    channelDraft.set({ ...destination.details, place: 'youtube', editing: destination.id })
    liveDraft.set({ open: true })
  }
  return <section data-menu="live" className="rec-live">
    <div className="rec-live-heading">
      <strong>Destinations</strong>
      <button type="button" className="ui-button rec-live-add" onClick={() => liveDraft.set({ open: true })}><Plus size={14} /> Add</button>
      {live.destinations.length > 0 && <span className="rec-count">{count} of {live.destinations.length} enabled</span>}
      {live.on && <span className="rec-live-badge" role="status">LIVE {clockLabel(live.seconds)}</span>}
    </div>
    {asking && <AddDestination youtube={youtube} destinations={live.destinations} actions={actions} close={() => { liveDraft.clear(); channelDraft.clear() }} />}
    {!live.destinations.length && <p className="rec-hint">{youtube.configured ? 'Go live on a YouTube channel you connected, or paste the stream URL and key from Twitch, Facebook, Kick or any RTMP service.' : 'Add a place to stream to: paste the stream URL and key from YouTube, Twitch, Facebook, Kick or any RTMP service.'} Add as many as you like and they all go out together.</p>}
    {live.destinations.length > 0 && <div className="rec-destinations">{live.destinations.map(destination => {
      const warning = behind(destination)
      const sending = live.on && destination.on
      const long = destination.state === 'failed' || destination.state === 'retrying'
      const short = destination.state === 'live' ? `Live · ${clockLabel(destination.seconds)}` : linkLabel(destination, live.on)
      return <div key={destination.id} className={`rec-destination ${destination.state}${destination.on ? ' on' : ''}`} data-menu={`destination:${destination.id}`}>
        <div className="rec-destination-head">
          <span className="rec-dot" aria-hidden="true" />
          {naming === destination.id
            ? <NameInput value={destination.name} onDone={name => { setNaming(null); if (name && name !== destination.name) actions.rename(destination.id, name) }} />
            : <b title={destination.name}>{destination.name}</b>}
          <i />
          {!long && <span className="rec-chip" title={destination.state === 'live' && destination.kilobits > 0 ? megabits(destination.kilobits) : undefined}>{short}</span>}
          <span className="rec-destination-tools">
            {destination.watch && <button type="button" className="ui-icon" aria-label={`Watch ${destination.name} on YouTube`} title="Watch on YouTube"
              onClick={() => void invoke('open_external', { url: destination.watch }).catch(() => {})}><ExternalLink size={14} /></button>}
            <button type="button" className="ui-icon" aria-label={`${destination.details ? 'Edit' : 'Rename'} ${destination.name}`} disabled={Boolean(destination.details) && sending}
              title={!destination.details ? 'Rename' : sending ? 'Change it after the stream ends, or in YouTube Studio now' : 'Edit title and details'} onClick={() => change(destination)}><Pencil size={14} /></button>
            <button type="button" className="ui-icon" aria-label={`Remove ${destination.name}`} disabled={sending}
              title={sending ? 'Turn it off before removing it' : 'Remove'} onClick={() => actions.remove(destination.id)}><Trash2 size={14} /></button>
          </span>
          <Switch label={`Send to ${destination.name}`} on={destination.on} onChange={on => actions.toggle(destination.id, on)}
            title={live.on ? (destination.on ? 'Stop sending here. The others go on.' : 'Start sending here now') : 'Include in Go live'} />
        </div>
        <small className="rec-mono" title={destination.details ? destination.masked : `${destination.masked}. The key stays in the system keyring.`}>{destination.masked}</small>
        {long && <small className="rec-link-state" role={destination.state === 'failed' ? 'alert' : undefined}>{linkLabel(destination, live.on)}</small>}
        {warning && <small className="rec-link-state warn">{warning}</small>}
      </div>
    })}</div>}
    {live.destinations.length > 0 && <>
      <Choice label="Stream quality" value={live.quality} disabled={live.on} title={live.on ? 'Change it after the stream ends' : 'Choose 720p when your upload is weak'}
        options={[{ value: 'full', label: '1080p 30 fps · 6 Mbps' }, { value: 'light', label: '720p 30 fps · 3 Mbps' }]}
        onChange={actions.quality} />
      {upload && !live.on && <p className="rec-hint">{upload}</p>}
      {resolution > 1080 && <p className="rec-hint warn">Recording at {resolution === 2160 ? '4K' : '8K'} while live is a lot for one computer, and the recording may fall behind. At 1080p both run without strain.</p>}
      {live.on && <p className="rec-hint" role="status">Sending {megabits(live.sending)}{live.dropped > 0 ? ` · ${live.dropped} frames skipped because the computer was busy` : ''}{live.encoder ? ` · ${live.encoder}` : ''}</p>}
      {live.problem && !live.on && <p className="rec-hint bad" role="alert">{live.problem}</p>}
      {live.on
        ? <button type="button" className="ui-button rec-end-live" onClick={actions.end}>End stream</button>
        : <button type="button" className="ui-button primary rec-go-live" disabled={!count || starting} aria-busy={starting}
          title={count ? undefined : 'Turn on at least one destination'} onClick={start}>
          <Radio size={15} /> {starting ? 'Starting the stream…' : count > 1 ? `Go live on ${count}` : 'Go live'}</button>}
      <p className="rec-hint">You can start or stop recording without interrupting the stream.</p>
    </>}
  </section>
}

/** Asks where to go live: on connected YouTube channels, or anywhere that gives a link. */
function AddDestination({ youtube, destinations, actions, close }: {
  youtube: ReturnType<typeof useYouTube>; destinations: Destination[]; actions: LiveActions; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const draft = useSyncExternalStore(channelDraft.subscribe, channelDraft.get)
  useEffect(() => { dialog.current?.showModal() }, [])
  const channels = draft.editing !== null || (youtube.configured && draft.place === 'youtube')
  const leave = () => { if (youtube.busy === 'connect') youtube.cancelConnect(); close() }
  return createPortal(<dialog ref={dialog} className="rec-ask rec-add-live" aria-labelledby="add-live-title"
    onCancel={event => { event.preventDefault(); leave() }} onKeyDown={event => event.stopPropagation()}>
    <h2 id="add-live-title">{draft.editing !== null ? 'Edit stream' : 'Add destination'}</h2>
    {youtube.configured && draft.editing === null && <Segments label="Where to go live" value={draft.place} disabled={youtube.busy === 'connect'}
      options={[{ value: 'youtube', label: 'YouTube channel' }, { value: 'link', label: 'Stream URL and key' }]} onChange={place => channelDraft.set({ place })} />}
    {channels
      ? <LiveChannels youtube={youtube} destinations={destinations} draft={draft} change={channelDraft.set} close={close}
        submit={details => draft.editing !== null ? actions.details(draft.editing, details) : actions.addChannels(draft.channels, details)} />
      : <LinkForm add={actions.add} close={close} />}
  </dialog>, document.body)
}

/** Asks for the server URL and the stream key. A link with the key already at its end is split for you. */
function LinkForm({ add, close }: { add: LiveActions['add']; close: () => void }) {
  const { url, key, wrong } = useSyncExternalStore(liveDraft.subscribe, liveDraft.get)
  const setUrl = (value: string) => liveDraft.set({ url: value })
  const setKey = (value: string) => liveDraft.set({ key: value })
  const setWrong = (value: string | null) => liveDraft.set({ wrong: value })
  const [busy, setBusy] = useState(false)
  /** Moves the key out of a combined link into its own field. */
  const split = (text: string) => {
    const parts = splitLink(text)
    if (!parts) { setUrl(text); return }
    setUrl(parts.url); setKey(parts.key)
  }
  const submit = async () => {
    const parts = key.trim() ? { url, key } : splitLink(url)
    if (!url.trim()) return setWrong('Enter the stream URL.')
    if (!parts) return setWrong('Enter the stream key.')
    setBusy(true)
    const problem = await add(joinLink(parts.url, parts.key))
    setBusy(false)
    if (problem) setWrong(problem); else close()
  }
  const field = (label: string, value: string, change: (value: string) => void, placeholder: string, extra?: object) =>
    <label className="rec-field"><span>{label}</span>
      <input type="text" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" placeholder={placeholder}
        value={value} disabled={busy} aria-invalid={Boolean(wrong)} {...extra}
        onChange={event => { change(event.target.value); setWrong(null) }} /></label>
  return <form onSubmit={event => { event.preventDefault(); void submit() }}>
      {field('Stream URL', url, setUrl, 'rtmp://a.rtmp.youtube.com/live2', {
        autoFocus: true, onBlur: () => split(url),
        onPaste: (event: React.ClipboardEvent<HTMLInputElement>) => {
          const pasted = event.clipboardData.getData('text')
          if (splitLink(pasted)) { event.preventDefault(); split(pasted); setWrong(null) }
        } })}
      {field('Stream key', key, setKey, 'Paste the key, or leave empty if the URL already has it')}
      {wrong && <p className="rec-hint bad" role="alert">{wrong}</p>}
      <p className="rec-hint">YouTube and Twitch give the URL and the key separately. If a service gives one link with the key at the end, paste it in the URL box and it is split for you.</p>
      <footer>
        <button type="button" className="ui-button" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className="ui-button primary" disabled={busy || !url.trim()}>Add</button>
      </footer>
    </form>
}
