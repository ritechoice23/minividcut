import { Trash2 } from 'lucide-react'
import { isTimed, type Item } from '../edit-doc.ts'
import { DEFAULT_RAMP, LEVEL_MAX, levelAt, setLevel, type Level } from '../edit-levels.ts'
import { Slider } from '../ui/controls'
import { clock } from './edits-format.ts'

/** Lower than this is as good as silent, and a longer slider would only be harder to set. */
const LOWEST = -40

/** The volume at the playhead. Moving the slider puts a point there, so a sound can rise and fall. */
export function VolumePoints({ item, at, change, finish, seek }: {
  item: Item
  /** Seconds into the item. */
  at: number
  change: (levels: Level[] | undefined) => void
  finish: () => void
  seek: (time: number) => void
}) {
  if (!isTimed(item)) return null
  const levels = item.props?.levels ?? []
  const here = levelAt(levels, at)
  // The first point leaves everything before it alone and holds from here on.
  const before = levels.length || at < DEFAULT_RAMP ? levels : [{ at: at - DEFAULT_RAMP, db: 0 }]
  return <fieldset className="volume-points"><legend>Volume over time</legend>
    <Slider label="Here dB" shown={(here > 0 ? '+' : '') + here.toFixed(1)} min={LOWEST} max={LEVEL_MAX} step={0.5} value={Math.max(LOWEST, here)}
      onChange={db => change(setLevel(before, at, db))} onCommit={finish} />
    {levels.length ? <>
      <ul className="volume-point-list">{levels.map(level => <li key={level.at}>
        <button type="button" className="text-button" aria-label={`Go to the volume point at ${clock(item.start + level.at)}`} onClick={() => seek(item.start + Math.min(level.at, item.length))}>{clock(item.start + level.at)}</button>
        <span>{(level.db > 0 ? '+' : '') + level.db} dB</span>
        <button type="button" className="icon-button compact" aria-label={`Remove the volume point at ${clock(item.start + level.at)}`} title="Remove this point"
          onClick={() => { const rest = levels.filter(other => other !== level); change(rest.length ? rest : undefined); finish() }}><Trash2 size={12} aria-hidden="true" /></button>
      </li>)}</ul>
      <button type="button" className="button small outline" onClick={() => { change(undefined); finish() }}>Clear all points</button>
    </> : <p className="edit-hint">Move the playhead, then this slider, to let the sound rise or fall there. The points also show on the timeline, where they can be dragged.</p>}
  </fieldset>
}
