import { useState } from 'react'
import { Pencil, Radio, Trash2 } from 'lucide-react'
import { behind, chosen, linkLabel, megabits, uploadNeeded } from './streaming'
import { Choice, NameInput, Switch } from './parts'
import { clockLabel } from './studio'
import type { LiveQuality, LiveState } from './types'

export type LiveActions = {
  /** Resolves with what is wrong with the link, or null once it is in the list. */
  add: (link: string) => Promise<string | null>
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
  const [text, setText] = useState('')
  const [adding, setAdding] = useState(false)
  const [naming, setNaming] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const start = () => { setStarting(true); void actions.start().finally(() => setStarting(false)) }
  const [wrong, setWrong] = useState<string | null>(null)
  const add = async (link: string) => {
    if (!link.trim() || adding) return
    setAdding(true)
    const problem = await actions.add(link)
    setWrong(problem)
    if (!problem) setText('')
    setAdding(false)
  }
  const count = chosen(live)
  const upload = uploadNeeded(live)
  return <section data-menu="live" className="rec-live">
    <div className="rec-row"><strong>Live</strong><i />
      {live.on && <span className="rec-live-badge" role="status">LIVE {clockLabel(live.seconds)}</span>}</div>
    <form className="rec-live-paste" onSubmit={event => { event.preventDefault(); void add(text) }}>
      {/* Masked like a password, so a key pasted here never shows on screen or in a screenshot. */}
      <input type="password" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" aria-label="Paste a streaming link"
        placeholder="Paste an rtmp:// link" value={text} disabled={adding}
        aria-invalid={Boolean(wrong)} aria-describedby={wrong ? 'rec-live-wrong' : undefined}
        onChange={event => { setText(event.target.value); setWrong(null) }}
        onPaste={event => { const pasted = event.clipboardData.getData('text'); if (pasted) { event.preventDefault(); setText(pasted); void add(pasted) } }} />
      <button type="submit" className="rec-button" disabled={!text.trim() || adding}>Add</button>
    </form>
    {wrong && <p id="rec-live-wrong" className="rec-hint bad" role="alert">{wrong}</p>}
    {!live.destinations.length && <p className="rec-hint">Copy the stream URL and key from YouTube, Twitch, Facebook, Kick or any RTMP service as one link, with the key at the end, and paste it here.</p>}
    {live.destinations.map(destination => {
      const warning = behind(destination)
      const sending = live.on && destination.on
      return <div key={destination.id} className={`rec-destination ${destination.state}`} data-menu={`destination:${destination.id}`}>
        <div className="rec-destination-head">
          <Radio size={17} aria-hidden="true" />
          {naming === destination.id
            ? <NameInput value={destination.name} onDone={name => { setNaming(null); if (name && name !== destination.name) actions.rename(destination.id, name) }} />
            : <b title={destination.name}>{destination.name}</b>}
          <i />
          <button type="button" className="rec-icon" aria-label={`Rename ${destination.name}`} title="Rename" onClick={() => setNaming(destination.id)}><Pencil size={15} /></button>
          <button type="button" className="rec-icon" aria-label={`Remove ${destination.name}`} disabled={sending}
            title={sending ? 'Turn it off before removing it' : 'Remove'} onClick={() => actions.remove(destination.id)}><Trash2 size={15} /></button>
          <Switch label={`Send to ${destination.name}`} on={destination.on} onChange={on => actions.toggle(destination.id, on)}
            title={live.on ? (destination.on ? 'Stop sending here. The others go on.' : 'Start sending here now') : 'Include in Go live'} />
        </div>
        <small className="rec-mono" title="The key stays in the system keyring">{destination.masked}</small>
        <small className="rec-link-state" role={destination.state === 'failed' ? 'alert' : undefined}>{linkLabel(destination, live.on)}
          {destination.state === 'live' && destination.kilobits > 0 && ` · ${megabits(destination.kilobits)}`}</small>
        {warning && <small className="rec-link-state warn">{warning}</small>}
      </div>
    })}
    {live.destinations.length > 0 && <>
      <Choice label="Stream quality" value={live.quality} disabled={live.on} title={live.on ? 'Change it after the stream ends' : undefined}
        options={[{ value: 'full', label: '1080p · 30 fps · 6 Mbps' }, { value: 'light', label: '720p · 30 fps · 3 Mbps (weak upload)' }]}
        onChange={actions.quality} />
      {upload && !live.on && <p className="rec-hint">{upload}</p>}
      {resolution > 1080 && <p className="rec-hint warn">Recording at {resolution === 2160 ? '4K' : '8K'} while live is a lot for one computer, and the recording may fall behind. At 1080p both run without strain.</p>}
      {live.on && <p className="rec-hint" role="status">Sending {megabits(live.sending)}{live.dropped > 0 ? ` · ${live.dropped} frames skipped because the computer was busy` : ''}{live.encoder ? ` · ${live.encoder}` : ''}</p>}
      {live.problem && !live.on && <p className="rec-hint bad" role="alert">{live.problem}</p>}
      {live.on
        ? <button type="button" className="rec-button rec-end-live" onClick={actions.end}>End stream</button>
        : <button type="button" className="rec-button primary rec-go-live" disabled={!count || starting} aria-busy={starting}
          title={count ? undefined : 'Turn on at least one destination'} onClick={start}>
          <Radio size={15} /> {starting ? 'Starting the stream…' : count > 1 ? `Go live on ${count}` : 'Go live'}</button>}
      <p className="rec-hint">Recording is separate: start and stop it whenever you like while live.</p>
    </>}
  </section>
}
