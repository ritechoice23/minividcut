import { useState } from 'react'
import { ChevronLeft, ChevronRight, DiamondPlus, Trash2 } from 'lucide-react'
import { findItem, type EditDocument, type Item } from '../edit-doc.ts'
import { CURVE_PRESETS, PACES } from '../edit-ease.ts'
import { channelOf, channelsFor, keyTimes, PLACE, SAME_KEY } from '../edit-keys.ts'
import { arrivalOf, followPatch, leaderOf, MAX_MOVE_NAME, MAX_SAVED, movePatch, partCount, partsOfItem, saveMove, shiftKeys, useMove as moveProps, type MoveChange } from '../edit-motion.ts'
import { gapOf, hasSide, kindsOf, LOOPS, MAX_BEATS, moveTimes, PARTS, PASSES, SIDES, type Phase } from '../edit-moves.ts'
import { MAX_POINTS, newPath, type Path } from '../edit-path.ts'
import { position, type Props } from '../edit-properties.ts'
import { EditCurve } from '../EditCurve'
import { Choice, Figure, Slider, Toggle } from '../ui/controls'
import { itemName } from './edit-menus'
import { beatsOf } from './beats.ts'
import { MovePicker } from './MovePicker'
import { keepMoves, savedMoves } from './saved-moves.ts'

const ROWS: { phase: Phase; label: string; when: string }[] = [{ phase: 'in', label: 'Arrives', when: 'arrive' }, { phase: 'out', label: 'Leaves', when: 'leave' }, { phase: 'loop', label: 'While shown', when: 'loop' }]
const PACE_NAMES: Record<string, string> = { linear: 'Even', 'ease-in': 'Starts gently', 'ease-out': 'Ends gently', 'ease-in-out': 'Gentle at both ends', back: 'Overshoots a little', snap: 'Snaps', smooth: 'Quick, then settles', bounce: 'Bounces', spring: 'Springs' }
const PART_NAMES = { Whole: 'All at once', Line: 'Line by line', Word: 'Word by word', Letter: 'Letter by letter' }
const paces = PACES.map(value => ({ value: value as string, label: PACE_NAMES[value] ?? value }))
const seconds = (value: number) => `${value.toFixed(2)} s`
const why = (error: unknown) => error instanceof Error ? error.message : String(error)

/** Everything that makes an item move: ready moves first, then what it follows, its path, and its keyframes. */
export function MotionPanel({ doc, item, time, update, finish, act, seek, show, several = 1 }: {
  doc: EditDocument; item: Item; time: number
  update: (props: Props, key?: string) => void
  finish: () => void
  act?: (id: string, args?: Record<string, string | number | boolean>) => boolean
  seek: (time: number) => void
  /** Plays a part once and goes back to where the playhead was. */
  show?: (from: number, to: number) => void
  /** How many items are selected. */
  several?: number
}) {
  const [apart, setApart] = useState(0.15)
  const [note, say] = useState('')
  const [saved, setSaved] = useState(savedMoves)
  const [name, setName] = useState('')
  const [property, choose] = useState('')
  const p = item.props ?? {}
  const at = Math.min(item.length, Math.max(0, time - item.start))
  const attempt = (make: () => void) => { try { make(); say('') } catch (error) { say(why(error)) } }
  const inItem = (beat: number) => beat >= 0 && beat < item.length
  const change = (phase: Phase, to: MoveChange, key?: string) => attempt(() => update(movePatch(item, phase, to), key && `${item.id}${phase}${key}`))

  /** Gives it another move and plays that part once, since the playhead is mostly somewhere else. */
  const choose_ = (phase: Phase, kind: string) => {
    change(phase, { kind })
    if (kind === 'None' || !show) return
    try {
      const { moves } = movePatch(item, phase, { kind })
      const times = moveTimes(moves!, item.length, partCount(item))
      const spare = 0.4
      if (phase === 'in') show(item.start, item.start + Math.min(item.length, times.in.start + times.in.length + spare))
      else if (phase === 'out') show(item.start + Math.max(0, times.out.start - spare), item.start + item.length)
      else { const from = item.start + Math.min(at, Math.max(0, item.length - 3)); show(from, Math.min(item.start + item.length, from + 3)) }
    } catch { /* change has said what is wrong */ }
  }
  const row = ({ phase, label, when }: typeof ROWS[number]) => {
    const move = phase === 'in' ? arrivalOf(p) : p.moves?.[phase]
    const kind = move && (phase === 'loop' ? LOOPS[move.kind] : PASSES[move.kind])
    const sounds = phase === 'loop' && move && LOOPS[move.kind].beats ? doc.items.filter(other => other.kind === 'audio' && other.start < item.start + item.length && other.start + other.length > item.start) : []
    const sound = move?.beats && sounds.find(other => other.kind === 'audio' && other.media === move.sound)
    const onBeats = async (id: string) => {
      if (!id) return change('loop', { beats: [] })
      try {
        const beats = (await beatsOf(doc, findItem(doc, id)!)).map(beat => beat - item.start).filter(beat => beat > -120 && beat < item.length + 120).slice(0, MAX_BEATS)
        if (!beats.some(inItem)) throw Error('No steady beat was found there. Try another track.')
        const sound = findItem(doc, id)
        change('loop', { beats, ...(sound?.kind === 'audio' ? { sound: sound.media } : {}) })
      } catch (error) { say(why(error)) }
    }
    return <fieldset key={phase}><legend>{label}</legend>
      <MovePicker item={item} phase={phase} label={label} value={move?.kind ?? 'None'} by={move?.by} onChange={value => choose_(phase, value)} />
      {move && kind && <>
        {partsOfItem(item) && <Choice label="Moves" value={move.by ?? 'Whole'} options={PARTS.map(value => ({ value, label: PART_NAMES[value] }))} onChange={by => change(phase, { by })} />}
        {hasSide(phase, move.kind) && <Choice label="Side" value={move.side ?? 'Left'} options={SIDES.map(value => ({ value, label: value }))} onChange={side => change(phase, { side })} />}
        <Slider label={phase === 'loop' ? move.beats ? 'Fades in' : 'One round' : move.by ? 'Each takes' : 'Takes'} shown={seconds(move.length)} min={0.05} max={phase === 'loop' ? 10 : 3} step={0.05} value={move.length} onChange={length => change(phase, { length }, 'length')} onCommit={finish} />
        {move.by && <Slider label="Between" shown={seconds(gapOf(move))} min={0} max={1} step={0.01} value={gapOf(move)} onChange={gap => change(phase, { gap }, 'gap')} onCommit={finish} />}
        {!['Fade', 'Wipe', 'Type', 'Turn'].includes(move.kind) && <Slider label="Strength" shown={`${Math.round(move.strength)}%`} min={0} max={100} step={1} value={move.strength} onChange={strength => change(phase, { strength }, 'strength')} onCommit={finish} />}
        {phase !== 'loop' && move.kind !== 'Type' && <Choice label="Pace" value={move.pace} options={paces} onChange={pace => change(phase, { pace })} />}
        {!!sounds.length && <Choice label="Timing" value={sound ? sound.id : move.beats ? 'beats' : ''} options={[{ value: '', label: 'Steady' }, ...(move.beats && !sound ? [{ value: 'beats', label: `On ${move.beats.filter(inItem).length} beats` }] : []), ...sounds.map(sound => ({ value: sound.id, label: `On the beat of ${itemName(doc, sound)}` }))]} onChange={value => value !== 'beats' && void onBeats(value)} />}
        {phase === 'loop' && move.beats && <Choice label="Moves on" value={move.every ?? 1} options={[{ value: 1, label: `Every beat (${move.beats.filter(inItem).length})` }, { value: 2, label: 'Every second beat' }, { value: 4, label: 'Every fourth beat' }]} onChange={every => change('loop', { every })} />}
        {act && !move.by && !(phase !== 'loop' && PASSES[move.kind].still) && <button type="button" className="text-button" title="Writes this move out so that each point can be changed" onClick={() => act('move-to-keyframes', { item: item.id, when })}>Turn into keyframes</button>}
      </>}
    </fieldset>
  }

  const leader = p.follow && (doc.items.find(other => other.id === p.follow!.item) ?? leaderOf(doc, p.follow, time))
  const others = doc.items.filter(other => other.id !== item.id && other.kind !== 'audio' && other.kind !== 'layer' && other.props?.follow?.item !== item.id && (other.id === leader?.id || (other.start < item.start + item.length && other.start + other.length > item.start)))
  const path = p.path
  const route = (to: Partial<Path>, key?: string) => update({ path: { ...path!, ...to } }, key && `${item.id}path${key}`)
  const addPoint = () => {
    const [[ax, ay], [bx, by]] = path!.points.slice(-2)
    const inside = (value: number) => Math.max(-100, Math.min(100, Math.round(value)))
    route({ points: [...path!.points, [inside(bx + (bx - ax) / 2), inside(by + (by - ay) / 2 + 10)]] })
  }

  const can = channelsFor(item)
  const all = Object.keys(p.keys ?? {})
  const picked = can.includes(property) ? property : ''
  const names = picked ? [picked] : undefined
  const times = keyTimes(p.keys, names)
  const here = times.find(key => Math.abs(key - at) < SAME_KEY)
  const before = times.filter(key => key < at - SAME_KEY).at(-1), after = times.find(key => key > at + SAME_KEY)
  const curved = picked || all.find(key => p.keys![key].length > 1) || ''
  const list = p.keys?.[curved] ?? []
  const stretch = Math.min(list.length - 2, Math.max(0, list.filter(key => key.at <= at + 1e-6).length - 1))

  return <>
    {several > 1 && act && <fieldset><legend>{several} selected</legend>
      <Slider label="Apart" shown={seconds(apart)} min={0} max={1} step={0.05} value={apart} onChange={setApart} />
      <button type="button" className="button small outline" title="In the order they start, then from top to bottom" onClick={() => { if (act('stagger', { gap: apart })) show?.(item.start, item.start + Math.min(item.length, apart * several + 1.2)) }}>Arrive one after another</button>
      <p className="edit-hint">Each keeps its own way of arriving, or rises if it has none. The rest of this panel is for one of them.</p>
    </fieldset>}
    {item.kind !== 'layer' && <>
      {ROWS.map(row)}
      {note && <p className="edit-hint" role="status">{note}</p>}
      <Slider label="Motion blur" shown={`${Math.round(p.motionBlur ?? 0)}%`} min={0} max={100} step={1} value={p.motionBlur ?? 0} title="Smears what moves, as a camera does" onChange={value => update({ motionBlur: value || undefined }, `${item.id}motionBlur`)} onCommit={finish} />
      <fieldset><legend>Follows</legend>
        <Choice bare label="Follows" value={leader?.id ?? ''} options={[{ value: '', label: 'Nothing' }, ...others.map(other => ({ value: other.id, label: itemName(doc, other) }))]}
          onChange={id => attempt(() => update(followPatch(doc, item, findItem(doc, id), Math.min(Math.max(time, item.start), item.start + item.length), p.follow?.fade)))} />
        {p.follow && leader && <Toggle label="Fades with it" on={!!p.follow.fade} onChange={fade => update({ follow: { ...p.follow!, fade } })} />}
        {!p.follow && <p className="edit-hint">Moves, turns and grows together with another item.</p>}
      </fieldset>
      <fieldset><legend>Path</legend>
        {!path ? <button type="button" className="button small outline" onClick={() => { const { x, y } = position(p, at); update({ path: newPath(x, y, item.length) }) }}>Move along a path</button> : <>
          {!p.follow && <p className="edit-hint">Drag the points on the picture. The small ones between them add a bend.</p>}
          <Slider label="Sets off" shown={seconds(Math.max(0, path.start))} min={0} max={Math.max(0.1, item.length)} step={0.05} value={Math.max(0, path.start)} onChange={start => route({ start }, 'start')} onCommit={finish} />
          <Slider label="Takes" shown={seconds(path.length)} min={0.1} max={Math.max(0.2, item.length)} step={0.05} value={path.length} onChange={length => route({ length }, 'length')} onCommit={finish} />
          <Choice label="Pace" value={path.pace} options={paces} onChange={pace => route({ pace })} />
          <Toggle label="Face where it is going" on={!!path.turn} onChange={turn => route({ turn })} />
          <div className="edit-actions">
            <button type="button" className="button small outline" disabled={path.points.length >= MAX_POINTS} onClick={addPoint}>Add a point</button>
            <button type="button" className="button small outline" disabled={path.points.length <= 2} onClick={() => route({ points: path.points.slice(0, -1) })}>Remove the last</button>
            <button type="button" className="button small outline" onClick={() => update({ path: undefined })}>Remove path</button>
          </div>
        </>}
      </fieldset>
    </>}
    <details className="motion-more" open={!!p.keys || item.kind === 'layer' || undefined}><summary>Keyframes</summary>
      <Choice label="Property" value={picked} options={[{ value: '', label: item.kind === 'layer' ? 'Everything' : 'Place and opacity' }, ...can.map(value => ({ value, label: channelOf(value)!.label + (all.includes(value) ? ' ◆' : '') }))]} onChange={choose} />
      <div className="key-steps">
        <button type="button" className="icon-button compact" aria-label="Go to the keyframe before" title="The keyframe before" disabled={before === undefined} onClick={() => seek(item.start + before!)}><ChevronLeft size={14} aria-hidden="true" /></button>
        <button type="button" className="button small outline" title="Remembers how it is here, and changes between the keyframes" onClick={() => act?.(here !== undefined ? 'remove-keyframe' : 'add-keyframe', { item: item.id, at: item.start + at, ...(picked ? { property: picked } : {}) })}><DiamondPlus size={14} aria-hidden="true" /> {here !== undefined ? 'Remove' : 'Add'} keyframe</button>
        <button type="button" className="icon-button compact" aria-label="Go to the keyframe after" title="The keyframe after" disabled={after === undefined} onClick={() => seek(item.start + after!)}><ChevronRight size={14} aria-hidden="true" /></button>
      </div>
      {here !== undefined && <div className="ui-field"><span>This keyframe is at (s)</span>
        <Figure label="Time of this keyframe, in seconds from the start of the item" value={here} min={0} max={item.length} decimals={2} step={0.05} onChange={to => { update({ keys: shiftKeys(p, here, to, false, names).keys }); seek(item.start + to) }} /></div>}
      {!!all.length && <Choice label="Easing" value={p.easing ?? 'Linear'} options={['Linear', 'Smooth', 'Hold'].map(value => ({ value, label: value }))} onChange={easing => update({ easing })} />}
      {list.length > 1 && act && <div className="ui-field"><span>{picked ? channelOf(picked)!.label : 'Motion'} curve from {list[stretch].at.toFixed(2)}s to {list[stretch + 1].at.toFixed(2)}s</span>
        <EditCurve key={`${curved}${stretch}${JSON.stringify(list[stretch].curve)}`} curve={list[stretch].curve} onCommit={(curve, preset) => act('set-curve', { item: item.id, at: item.start + list[stretch].at, ...(picked ? { property: picked } : {}), ...(preset && preset in CURVE_PRESETS ? { preset } : { x1: curve![0], y1: curve![1], x2: curve![2], y2: curve![3] }) })} /></div>}
      {!all.length && <p className="edit-hint">{item.kind === 'layer' ? 'Changes the strength of the layer over time.' : `The diamond beside a slider sets a keyframe for that one property. K sets ${PLACE.length} at once.`}</p>}
    </details>
    {item.kind !== 'layer' && <fieldset><legend>My moves</legend>
      {saved.length > 0 && <ul className="volume-point-list">{saved.map(move => <li key={move.name}>
        <button type="button" className="text-button" title="Use this move here" onClick={() => attempt(() => update(moveProps(item, move)))}>{move.name}</button>
        <span />
        <button type="button" className="icon-button compact" aria-label={`Delete the move ${move.name}`} title="Delete" onClick={() => { const rest = saved.filter(other => other !== move); if (keepMoves(rest)) setSaved(rest) }}><Trash2 size={12} aria-hidden="true" /></button>
      </li>)}</ul>}
      <div className="motion-save">
        <input type="text" aria-label="Name for this move" placeholder="Name this movement" maxLength={MAX_MOVE_NAME} value={name} onChange={event => setName(event.target.value)} />
        <button type="button" className="button small outline" disabled={!name.trim()} onClick={() => attempt(() => {
          const move = saveMove(item, name)
          const next = [move, ...saved.filter(other => other.name.toLowerCase() !== move.name.toLowerCase())]
          if (next.length > MAX_SAVED) throw Error(`You can keep ${MAX_SAVED} moves. Delete one first.`)
          if (!keepMoves(next)) throw Error('It could not be saved on this device.')
          setSaved(next); setName('')
        })}>Save</button>
      </div>
    </fieldset>}
    {act && (all.length > 0 || path || p.moves || p.animation) && <button type="button" className="button small outline" onClick={() => act('clear-motion', { item: item.id })}>Stop all movement</button>}
  </>
}
