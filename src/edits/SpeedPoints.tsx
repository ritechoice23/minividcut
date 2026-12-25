import { useEffect, useState } from 'react'
import { isTimed, type Item } from '../edit-doc.ts'
import { DEFAULT_SPEED_RAMP, RATE_MAX, RATE_MIN } from '../edit-time.ts'
import { Slider } from '../ui/controls'
import { clock } from './edits-format.ts'

/** Seconds that change when nobody chose an end yet. */
const FIRST = 2

/** Plays a part of a clip faster or slower, beginning at the playhead. */
export function SpeedPoints({ item, time, act, seek }: {
  item: Item
  time: number
  act: (id: string, args?: Record<string, string | number | boolean>) => boolean
  seek: (time: number) => void
}) {
  const [seconds, setSeconds] = useState(FIRST)
  const [rate, setRate] = useState(2)
  const [ramp, setRamp] = useState(DEFAULT_SPEED_RAMP)
  useEffect(() => { setSeconds(FIRST) }, [item.id])
  if (!isTimed(item)) return null
  const speeds = item.props?.speeds ?? []
  const end = item.start + item.length
  const from = Math.max(item.start, time)
  const left = end - from
  const long = Math.min(seconds, left)
  const why = time < item.start - 0.01 || left < 0.1 ? 'Move the playhead onto this clip first.' : ''
  return <fieldset className="volume-points"><legend>Speed over time</legend>
    <Slider label="Speed ×" shown={rate.toFixed(2)} min={RATE_MIN} max={RATE_MAX} step={0.05} value={rate} onChange={setRate} />
    <Slider label="For (s)" shown={Math.max(0.1, long).toFixed(1)} min={0.1} max={Math.max(0.2, Math.min(60, Math.round(left * 10) / 10))} step={0.1} value={Math.round(Math.max(0.1, long) * 10) / 10} onChange={setSeconds} />
    <Slider label="Ease (s)" shown={ramp.toFixed(1)} min={0} max={3} step={0.1} value={ramp} onChange={setRamp} />
    <button type="button" className="button small outline" disabled={!!why} title={why || undefined}
      onClick={() => act('ramp-speed', { item: item.id, from, to: from + long, rate, ramp })}>{why ? 'Change the speed there' : `Change ${clock(from)} to ${clock(from + long)}`}</button>
    {why && <p className="edit-hint">{why}</p>}
    {speeds.length > 0 ? <>
      <ul className="volume-point-list">{speeds.filter(speed => speed.at <= item.length + 0.01).map(speed => <li key={speed.at}>
        <button type="button" className="text-button" aria-label={`Go to the speed point at ${clock(item.start + speed.at)}`} onClick={() => seek(item.start + speed.at)}>{clock(item.start + speed.at)}</button>
        <span>{Math.round(speed.rate * 100) / 100}×</span>
      </li>)}</ul>
      <button type="button" className="button small outline" onClick={() => act('ramp-speed', { item: item.id, clear: true })}>Back to one speed</button>
    </> : !why && <p className="edit-hint">Starts at the playhead. Voices keep their pitch, and captions stay with the words.</p>}
  </fieldset>
}
