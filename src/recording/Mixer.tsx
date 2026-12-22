import { useCapture } from './capabilities'
import { useEffect, useRef } from 'react'
import type { MouseEvent, RefObject } from 'react'
import { AudioLines, Ellipsis, Gauge, Headphones, LoaderCircle, Mic, MicOff, RefreshCw, RotateCw, SlidersVertical, Volume2, VolumeX, Waves } from 'lucide-react'
import { onLevels } from './client'
import { Choice, NameInput, Slider, Switch } from './parts'
import { sliderReach } from '../ui/figure'
import { faderGain, faderPlace, gainLabel, INPUT_TOP, levelLabel, LONG_DELAY, meterFill, totalGain, USUAL_DELAY, wouldEcho, type Listening } from './studio'
import type { Input, Session, Source, Speaker } from './types'

export type MixerActions = {
  mix: (id: string, gain: number, muted: boolean) => void; master: (gain: number) => void; clean: (id: string, on: boolean) => void
  cancel: (id: string, on: boolean) => void
  boost: (id: string, boost: number) => void; level: (id: string, on: boolean) => void
  monitorLevel: (gain: number) => void
  monitor: (on: boolean) => void; listenOn: (device: string) => void; delay: (milliseconds: number | null) => void; matchPreview: (on: boolean) => void; hear: (ids: string[], on: boolean) => void
  addSystem: () => void; add: (input: Input) => void; remove: (id: string) => void; refresh: () => void
  reconnect: (id: string) => void; rename: (id: string, label: string) => void; menu: (event: MouseEvent) => void
}

/**
 * How much echo is coming off this microphone, written into the button people can point at
 * rather than onto the strip, which has no room for a figure that moves.
 */
function useEcho(id: string | undefined, on: boolean) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const say = (much: string) => button.current?.setAttribute('title', `Remove room echo: ${on ? 'on' : 'off'}. ${much}Takes the sound your speakers are playing back out of this microphone, so a guest in the room is not recorded twice.`)
    say('')
    if (!id || !on) return
    let written = 0
    const stop = onLevels(({ echo }) => {
      if (!(id in echo) || performance.now() - written < 500) return
      written = performance.now()
      say(echo[id] < 1 ? 'Nothing to remove yet. ' : `Removing ${Math.round(echo[id])} dB. `)
    })
    return () => { void stop.then(off => off()) }
  }, [id, on])
  return button
}

/** Writes straight to the page fifteen times a second, so levels never re-render the tab. */
function useLevel(id: string | undefined, off: string | null) {
  const bar = useRef<HTMLDivElement>(null)
  const text = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    // The bar follows the level. A thin tick stays at the loudest recent moment, then falls.
    let held = 0
    let heldAt = 0
    const fill = (level: number) => {
      const meter = bar.current
      if (!meter) return
      const now = performance.now()
      const place = meterFill(level)
      if (place >= held) { held = place; heldAt = now } else if (now - heldAt > 800) held = Math.max(place, held - 1.2)
      meter.style.setProperty('--p', `${place}%`)
      meter.style.setProperty('--k', `${held}%`)
      // Near the top there is no room left: the tick turns red until it falls.
      meter.dataset.hot = held > 97 ? '1' : ''
    }
    const write = (label: string) => { if (text.current) text.current.textContent = label }
    fill(-99)
    write(off ?? levelLabel(-99))
    if (!id || off) return
    let level = -99
    let peak = -99
    let written = 0
    const stop = onLevels(({ peaks }) => {
      if (!(id in peaks)) return
      level = Math.max(peaks[id], level - 2)
      peak = Math.max(peak, peaks[id])
      fill(level)
      if (performance.now() - written < 350) return
      write(levelLabel(peak))
      written = performance.now()
      peak = -99
    })
    return () => { void stop.then(off => off()) }
  }, [id, off])
  return { bar, text }
}

/** A meter with the level control riding on it, so what is heard and what is set share one line. */
function Fader({ label, gain, bar, disabled, top, onChange }: {
  label: string; gain: number; bar: RefObject<HTMLDivElement | null>; disabled?: boolean
  /** The level at the far end, in decibels. */
  top?: number; onChange: (gain: number) => void
}) {
  return <div className="rec-fader" title={disabled ? undefined : `${gainLabel(gain)} · Double-click for 0 dB`}>
    <div className="rec-meter" ref={bar} aria-hidden="true"><div /><span /></div><i aria-hidden="true" />
    <input type="range" min={0} max={1} step={.005} value={faderPlace(gain, top)} disabled={disabled} aria-label={label} aria-valuetext={gainLabel(gain)}
      onChange={event => {
        const next = faderGain(Number(event.target.value), top)
        // 0 dB is easy to land on.
        onChange(Math.abs(next) < .35 ? 0 : Math.round(next * 10) / 10)
      }} onDoubleClick={() => onChange(0)} />
  </div>
}

const Gain = ({ value, boost = 0 }: { value: number; boost?: number }) => Math.round(value + boost)
  ? <span className="rec-gain" title={boost ? `Change made by the fader and a +${boost} dB boost. Change the boost in the More menu.` : 'Change made by the fader'}>{gainLabel(value + boost)}</span> : null

/**
 * One input. With a `source` it is open and can be muted. With only an `input` it is a device the
 * computer can see that is not open yet: it shows as off, and turning it on opens it.
 */
function Channel({ source, input, label, naming, setNaming, actions }: {
  source?: Source; input?: Input; label: string; naming: boolean; setNaming: (id: string | null) => void; actions: MixerActions
}) {
  const system = source ? source.kind === 'system' : !input
  const off = !source ? 'Off' : source.muted ? 'Muted' : null
  const { bar, text } = useLevel(source?.id, off)
  const echo = useEcho(source?.id, !!source?.cancel)
  const broken = Boolean(source?.failure) || source?.status === 'lost'
  const toggle = () => source ? actions.mix(source.id, source.gain, !source.muted) : input ? actions.add(input) : actions.addSystem()
  const what = !source ? `Turn on ${label}` : `${source.muted ? 'Unmute' : 'Mute'} ${label}`
  const icon = system ? off ? <VolumeX size={16} /> : <Volume2 size={16} /> : off ? <MicOff size={16} /> : <Mic size={16} />
  return <div className={`rec-channel${off ? ' off' : ''}${!source ? ' idle' : ''}`} data-menu={source ? `channel:${source.id}` : input ? `device:${input.id}` : 'system'}>
    <div className="rec-row">
      <button type="button" className="ui-icon" aria-label={what} aria-pressed={!off} onClick={toggle}
        title={source ? what : input ? `Turn on ${label}. It is not recording until you do.` : 'Record everything this computer plays, from every app'}>{icon}</button>
      {naming && source
        ? <NameInput value={source.label} onDone={name => { if (name) actions.rename(source.id, name); setNaming(null) }} />
        : <b title={source?.device}>{label}</b>}<i />
      {source && !broken && <Gain value={source.gain} boost={source.boost} />}
      <span ref={text} className="rec-mono" hidden={broken} />
      {broken && source && <button type="button" className="ui-link bad" title={source.failure?.message} onClick={() => actions.reconnect(source.id)}>
        <RotateCw size={12} /> Reconnect</button>}
      {source && !system && <button type="button" className={`ui-icon rec-clean${source.leveling ? ' on' : ''}`} aria-label={source.leveling ? `Stop setting the level of ${label}` : `Set the level of ${label} automatically`}
        aria-pressed={source.leveling} disabled={Boolean(off) || broken}
        title={source.leveling ? 'Listening… keep talking at your normal volume. Click to cancel.' : 'Auto level: talk normally for a few seconds and the level is set for you.'}
        onClick={() => actions.level(source.id, !source.leveling)}>{source.leveling ? <LoaderCircle size={15} className="spin" /> : <Gauge size={15} />}</button>}
      {source && !system && <button type="button" className={`ui-icon rec-clean${source.clean ? ' on' : ''}`} aria-label={`Clean voice for ${label}`} aria-pressed={source.clean}
        title={`Clean voice: ${source.clean ? 'on' : 'off'}. Removes background noise and evens out how loud this person is.`} onClick={() => actions.clean(source.id, !source.clean)}><AudioLines size={15} /></button>}
      {source && !system && <button ref={echo} type="button" className={`ui-icon rec-clean${source.cancel ? ' on' : ''}`} aria-label={`Remove room echo for ${label}`}
        aria-pressed={source.cancel} onClick={() => actions.cancel(source.id, !source.cancel)}><Waves size={15} /></button>}
      {source && <button type="button" className="ui-icon" aria-label={`More for ${label}`} aria-haspopup="menu" title={`More for ${label}`} onClick={actions.menu}><Ellipsis size={15} /></button>}
    </div>
    <Fader label={`${label} volume`} gain={source?.gain ?? 0} bar={bar} disabled={!source} top={INPUT_TOP} onChange={gain => source && actions.mix(source.id, gain, source.muted)} />
    {source?.leveling && <p className="rec-hint" role="status">Listening… talk at your normal volume for a few seconds.</p>}
    {source && !source.leveling && source.levelNote && <p className="rec-hint" role="status">{source.levelNote}</p>}
    {source && !system && !source.leveling && !source.levelNote && !source.clean && totalGain(source) >= 15 &&
      <p className="rec-hint">A big boost raises the room noise too. <button type="button" className="ui-link" onClick={() => actions.clean(source.id, true)}>Turn on clean voice</button></p>}
  </div>
}

/** Where to listen and how late it sounds. The delay is worked out by itself and can be corrected by ear. */
function Listen({ session, outputs, listening, microphones, actions }: {
  session: Session; outputs: Speaker[]; listening: Listening; microphones: Source[]; actions: MixerActions
}) {
  const { device, output, wireless, automatic, delay, match } = listening
  const echoes = wouldEcho(session.sources, listening)
  const on = session.monitoring
  const usual = outputs.find(item => item.default)
  const heard = microphones.some(source => source.heard)
  const ids = microphones.map(source => source.id)
  return <div className="rec-monitor">
    <div className="rec-row rec-muted"><Headphones size={16} /> Monitor audio <i />
      <Switch label="Monitor audio" on={on} onChange={actions.monitor} disabled={!on && (echoes || !output)}
        title={echoes ? 'Choose another output first. This one is being recorded, so it would echo' : 'Hear the mix. Use headphones so the microphones don’t pick it up.'} /></div>
    {output ? <Choice label="Listen on" value={device} onChange={actions.listenOn}
      options={[{ value: '', label: `System default${usual ? ` · ${usual.name}` : ''}` }, ...outputs.map(item => ({ value: item.id, label: item.name }))]} />
      : <p className="rec-hint">Connect headphones or speakers to listen.</p>}
    {echoes && <p className="rec-hint">System audio is recorded from this output. Choose another one to listen while you record.</p>}
    {on && <Slider label="Headphone delay" shown={`${delay} ms`} note={automatic ? 'Auto' : undefined} value={delay} min={0}
      max={sliderReach(USUAL_DELAY, delay, 10)} step={10}
      edit={{ value: delay, unit: 'ms', min: 0, step: 10, onChange: actions.delay }}
      title="How late your headphones play. Type any delay your headphones need. Double-click for automatic."
      onChange={actions.delay} onReset={() => actions.delay(null)} />}
    {on && delay > 0 && <div className="rec-row rec-muted">Match preview to headphones <i />
      <Switch label="Match preview to headphones" on={match} onChange={actions.matchPreview}
        title={match ? `The preview waits ${delay} ms so the picture matches what you hear. Your recording is never changed.` : 'The preview shows every picture the moment it arrives, ahead of what you hear. Your recording is never changed.'} /></div>}
    {on && <Slider label="Headphone level" shown={gainLabel(session.monitorLevel)} value={session.monitorLevel} min={-40} max={12} step={.5}
      title="How loud your headphones are. The recording keeps the levels the faders show."
      edit={{ value: session.monitorLevel, unit: 'dB', decimals: 1, min: -40, max: 12, step: 1, onChange: actions.monitorLevel }}
      onChange={actions.monitorLevel} onReset={() => actions.monitorLevel(0)} />}
    {on && match && delay >= LONG_DELAY && <p className="rec-hint">The preview is held {(delay / 1000).toFixed(1)} s behind to match your headphones. The recording keeps its own timing.</p>}
    {on && wireless && <p className="rec-hint">Wireless headphones play a little late{match ? ', so the preview waits for them' : ''}. Your recording stays in sync.
      {microphones.length > 0 && <> {heard ? 'If hearing yourself late is distracting, ' : 'Your microphones are left out. '}
        <button type="button" className="ui-link" onClick={() => actions.hear(ids, !heard)}>{heard ? 'leave your voice out' : 'Hear them again'}</button></>}</p>}
    {on && !wireless && !heard && microphones.length > 0 && <p className="rec-hint">Your microphones are left out of the headphones. <button type="button" className="ui-link" onClick={() => actions.hear(ids, true)}>Hear them again</button></p>}
  </div>
}

export function Mixer({ session, outputs, listening, spare, scanning, naming, setNaming, actions }: {
  session: Session; outputs: Speaker[]; listening: Listening; spare: Input[]; scanning: boolean; naming: string | null; setNaming: (id: string | null) => void; actions: MixerActions
}) {
  const capture = useCapture()!
  const microphones = session.sources.filter(source => source.kind === 'microphone')
  const system = session.sources.find(source => source.kind === 'system')
  const live = microphones.length || system
  const { bar, text } = useLevel('mix', live ? null : 'No sound')
  return <section data-menu="mixer">
    <div className="rec-row"><strong>Audio mixer</strong><i />
      <button type="button" className="ui-icon" aria-label="Look for devices again" title="Look for devices again" onClick={() => actions.refresh()}>
        <RefreshCw size={16} className={scanning ? 'spin' : undefined} /></button></div>
    {microphones.map(source => <Channel key={source.id} source={source} label={source.label} naming={naming === source.id} setNaming={setNaming} actions={actions} />)}
    {/* Every microphone the computer can see, off until you turn it on. Nothing records from one that is off. */}
    {spare.map(input => <Channel key={input.id} input={input} label={input.name} naming={false} setNaming={setNaming} actions={actions} />)}
    {!microphones.length && !spare.length && <div className="rec-channel off">
      <div className="rec-row"><MicOff size={16} /><b>No microphone found</b><i />
        <button type="button" className="ui-link" onClick={actions.refresh}><RotateCw size={12} /> Look again</button></div>
    </div>}
    {capture.systemAudio && <Channel source={system} label="System audio" naming={false} setNaming={setNaming} actions={actions} />}
    <div className={`rec-channel rec-master${live ? '' : ' off'}`} data-menu="master">
      <div className="rec-row"><SlidersVertical size={16} /><b>Master</b><i /><Gain value={session.master} /><span ref={text} className="rec-mono" /></div>
      <Fader label="Master volume" gain={session.master} bar={bar} onChange={actions.master} />
    </div>
    {capture.monitoring && <Listen session={session} outputs={outputs} listening={listening} microphones={microphones} actions={actions} />}
  </section>
}
