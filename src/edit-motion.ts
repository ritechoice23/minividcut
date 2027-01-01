import { pointsAt, type Track } from './edit-vision.ts'
// How an item is at one moment: its keyframes, path, moves and the item it follows, worked out into plain
// settings. The preview and the export both draw from this, so nothing else has to know that anything moves.

import { titleSize } from './edit-title-styles.ts'
import type { EditDocument, Item } from './edit-doc.ts'
import { CURVE_PRESETS, PACES, type Curve } from './edit-ease.ts'
import { baseValue, channelAt, channelOf, channelsFor, cutKeys, laterKeys, moveKeys, parseKeys, putKey, SAME_KEY, valueAt, within, withValue, type Key, type Keys } from './edit-keys.ts'
import { gapOf, hasSide, kindsOf, moveTimes, MOVE_LENGTH, newMove, parseMoves, partsOf, PASSES, shiftAt, type Move, type Moves, type Part, type Phase, type Shift, type Side } from './edit-moves.ts'
import { movePath, parsePath, pathAt, type Path } from './edit-path.ts'
import { ranges } from './edit-ranges.ts'
import { position, properties, type Follow, type Pose, type Props } from './edit-properties.ts'

const rad = Math.PI / 180
const round = (value: number) => Math.round(value * 1000) / 1000
type Shape = Pick<EditDocument, 'format'>
export const aspectOf = (doc: Shape) => doc.format === 'landscape' ? 16 / 9 : 9 / 16
/** Seconds the entrances from before there were moves take. */
const OLD_ENTRANCE = 0.35

/** Whether a move of this item goes by the parts of its text. */
const byParts = (item: Item, move: Move) => item.kind === 'text' && !item.props?.sticker && !!move.by
export const partCount = (item: Item) => (by: Part) => item.kind === 'text' && !item.props?.sticker ? partsOf(item.text, by).length : 1
/** The moves that go letter by letter, word by word or line by line, which only the drawing of the text can do. */
export const partMoves = (item: Item): Moves | undefined => {
  const moves = item.props?.moves
  return moves && Object.values(moves).some(move => byParts(item, move)) ? moves : undefined
}
/** What the moves that go by lines, words or letters do to one of those parts. */
export const partShift = (item: Item, at: number, by: Part, index: number): Shift =>
  shiftAt(item.props!.moves!, at, item.length, move => move.by === by, index, partCount(item))

/** How far the parts of a text go between two moments, as a share of the height of the frame. */
export function partTravel(item: Item, from: number, to: number, aspect: number): number {
  const moves = partMoves(item)
  if (!moves || item.kind !== 'text') return 0
  const letter = titleSize(item.props, aspect > 1 ? 'landscape' : 'portrait') / 480
  let most = 0
  for (const by of new Set(Object.values(moves).flatMap(move => byParts(item, move) ? [move.by!] : []))) {
    const parts = partsOf(item.text, by)
    for (let index = 0; index < parts.length; index++) {
      const a = partShift(item, from, by, index), b = partShift(item, to, by, index)
      if (a === b) continue
      const reach = letter * parts[index].text.length / 3
      most = Math.max(most, Math.hypot((b.ex - a.ex) * letter + (b.x - a.x) / 100 * aspect, (b.ey - a.ey) * letter + (b.y - a.y) / 100) + reach * (Math.abs(b.scale - a.scale) + Math.abs(b.turn - a.turn) * rad))
    }
  }
  return most
}

export type Shown = { item: Item; hidden: number; side: Side }

/**
 * What an item is followed by. It arrives and leaves for its followers only when they are not on screen before or
 * after it, or they would be left out of the frame or unseen once it has gone.
 */
function leading(doc: Pick<EditDocument, 'items'>, leader: Item, follow: Follow, item: Item): Item {
  const p = leader.props
  if (!p || !(p.moves?.in || p.moves?.out || p.animation)) return leader
  let start = leader.start, end = leader.start + leader.length
  if (p.partOf || leader.id === follow.item) for (const other of doc.items) if (other.id === follow.item || other.props?.partOf === follow.item) { start = Math.min(start, other.start); end = Math.max(end, other.start + other.length) }
  const before = item.start < start - 0.05, after = item.start + item.length > end + 0.05
  if (!before && !(after && p.moves?.out)) return leader
  return { ...leader, props: { ...p, ...(before ? { animation: undefined } : {}), ...(p.moves ? { moves: { ...(p.moves.in && !before ? { in: p.moves.in } : {}), ...(p.moves.out && !after ? { out: p.moves.out } : {}), ...(p.moves.loop ? { loop: p.moves.loop } : {}) } } : {}) } } as Item
}

/** The item as it is `at` seconds into it, before what it follows is counted. */
function alone(doc: Shape, item: Item, at: number): Shown {
  const p = item.props
  if (item.kind === 'audio' || !p || !(p.keys || p.path || p.moves || p.animation)) return { item, hidden: 0, side: 'Left' }
  let now: Item = item
  for (const [name, keys] of Object.entries(p.keys ?? {})) if (keys.length) now = withValue(now, name, valueAt(keys, at, p.easing))
  const pose = position({ ...now.props, keys: undefined }, at)
  if (p.path) {
    const { x, y, angle } = pathAt(p.path, at, aspectOf(doc))
    pose.x = x; pose.y = y
    if (p.path.turn) pose.rotation += angle
  }
  let soften = now.props?.soften ?? 0
  let hidden = 0, side: Side = 'Left'
  if (p.animation && !p.moves?.in) {
    const ramp = Math.min(1, at / OLD_ENTRANCE)
    if (p.animation === 'Pop') pose.scale *= 0.65 + 0.35 * ramp
    if (p.animation === 'Rise') pose.y += (1 - ramp) * 10
    if (p.animation === 'Fade') pose.opacity *= ramp
  }
  if (p.moves) {
    const shift = shiftAt(p.moves, at, item.length, move => !byParts(item, move), 0, partCount(item))
    pose.x += shift.x; pose.y += shift.y; pose.scale *= shift.scale; pose.rotation += shift.turn; pose.opacity *= shift.opacity
    soften = Math.min(100, soften + shift.soften)
    hidden = shift.hidden; side = shift.side
  }
  const { keys: _keys, path: _path, animation: _animation, ...rest } = now.props ?? {}
  return {
    item: { ...now, props: { ...rest, x: pose.x, y: pose.y, scale: Math.max(0, pose.scale), rotation: pose.rotation, opacity: Math.min(100, Math.max(0, pose.opacity)), ...(soften ? { soften } : {}) } } as Item,
    hidden, side,
  }
}

/** The item another one follows at a moment: the piece of it that is on screen then, or the nearest one. */
export function leaderOf(doc: Pick<EditDocument, 'items'>, follow: Follow, time: number): Item | undefined {
  const away = (item: Item) => Math.max(0, item.start - time, time - item.start - item.length)
  return doc.items.filter(item => item.id === follow.item || item.props?.partOf === follow.item).sort((a, b) => away(a) - away(b))[0]
}

/** Where something placed against `rest` comes to be when that has moved to `now`. Positions are percent of the frame. */
export function carried(pose: Pose, rest: Omit<Pose, 'at' | 'opacity'>, now: Omit<Pose, 'at' | 'opacity'>, aspect: number): Pose {
  const grown = now.scale / rest.scale, turned = now.rotation - rest.rotation
  const [dx, dy] = [(pose.x - rest.x) * aspect * grown, (pose.y - rest.y) * grown]
  const [cos, sin] = [Math.cos(turned * rad), Math.sin(turned * rad)]
  return { ...pose, x: now.x + (dx * cos - dy * sin) / aspect, y: now.y + dx * sin + dy * cos, scale: pose.scale * grown, rotation: pose.rotation + turned }
}

/** The item as it is drawn at a time of the edit. */
export function shownAt(doc: Shape & Pick<EditDocument, 'items'>, item: Item, time: number, trail: readonly string[] = []): Shown {
  const own = alone(doc, item, time - item.start)
  const follow = item.props?.follow
  if (!follow || trail.includes(item.id)) return own
  const leader = leaderOf(doc, follow, time)
  if (!leader || leader.id === item.id || leader.kind === 'audio') return own
  const then = Math.min(Math.max(time, leader.start), leader.start + leader.length - 0.001)
  const lead = position(shownAt(doc, leading(doc, leader, follow, item), then, [...trail, item.id]).item.props ?? {}, 0)
  const pose = carried(position(own.item.props ?? {}, 0), follow, lead, aspectOf(doc))
  return { ...own, item: { ...own.item, props: { ...own.item.props, x: pose.x, y: pose.y, scale: pose.scale, rotation: pose.rotation, ...(follow.fade ? { opacity: pose.opacity * lead.opacity / 100 } : {}) } } as Item }
}
export const poseAt = (doc: Shape & Pick<EditDocument, 'items'>, item: Item, time: number): Pose => position(shownAt(doc, item, time).item.props ?? {}, 0)

/** Where an item comes to rest, about the middle of its time, without its moves. */
export function restingPlace(doc: Shape & Pick<EditDocument, 'items'>, item: Item): Pick<Pose, 'x' | 'y' | 'scale'> {
  const { x, y, scale } = poseAt(doc, { ...item, props: { ...item.props, moves: undefined, animation: undefined } } as Item, item.start + item.length / 2)
  return { x, y, scale }
}
/** Where a clip is when its picture is held there. */
export function heldPlace(doc: Shape, item: Item, time: number): Props {
  const at = Math.min(item.length, Math.max(0, time - item.start))
  let held: Item = item
  for (const [name, keys] of Object.entries(item.props?.keys ?? {})) held = withValue(held, name, valueAt(keys, at, item.props!.easing))
  const names = Object.keys(item.props?.keys ?? {}).filter((name): name is keyof typeof ranges => name in ranges)
  const on = item.props?.path && pathAt(item.props.path, at, aspectOf(doc))
  const inside = (name: keyof typeof ranges, value: number) => Math.min(ranges[name][1], Math.max(ranges[name][0], round(value)))
  return { ...Object.fromEntries(names.map(name => [name, inside(name, baseValue(held, name) as number)])), ...(on ? { x: inside('x', on.x), y: inside('y', on.y) } : {}) }
}
/** Takes away what would override a place that is set by hand. */
export function unmoved(p: Props | undefined, names: readonly string[] = ['x', 'y']): Props {
  const kept = Object.entries(p?.keys ?? {}).filter(([name]) => !names.includes(name))
  return { keys: kept.length ? Object.fromEntries(kept) : undefined, path: undefined }
}
/** How the item's own place has to change for it to be shown `x`, `y` percent further on, with what it follows counted. */
export function ownShift(doc: Shape & Pick<EditDocument, 'items'>, item: Item, time: number, x: number, y: number): { x: number; y: number } {
  const own = alone(doc, item, time - item.start).item.props ?? {}, seen = poseAt(doc, item, time)
  const grown = seen.scale / (own.scale || 100) || 1, turned = -(seen.rotation - (own.rotation ?? 0)) * rad, aspect = aspectOf(doc)
  return { x: (x * aspect * Math.cos(turned) - y * Math.sin(turned)) / aspect / grown, y: (x * aspect * Math.sin(turned) + y * Math.cos(turned)) / grown }
}
/** Puts an item where it was dragged to, or gives it a size, on the keyframes or path it has or in its settings. */
export function placePatch(doc: EditDocument, item: Item, time: number, wanted: { x?: number; y?: number; scale?: number }): Props {
  const at = Math.min(item.length, Math.max(0, time - item.start)), seen = poseAt(doc, item, time), p = item.props ?? {}
  const by = ownShift(doc, item, time, (wanted.x ?? seen.x) - seen.x, (wanted.y ?? seen.y) - seen.y)
  const patch: Props = {}
  let keys = p.keys
  const set = (name: 'x' | 'y' | 'scale', value: number) => {
    if (keys?.[name]?.length) { keys = putKey(keys, name, { at, v: round(within(name, value)) }); patch.keys = keys }
    else patch[name] = Math.min(ranges[name][1], Math.max(ranges[name][0], round(value)))
  }
  if (wanted.x !== undefined || wanted.y !== undefined) {
    if (p.path) patch.path = movePath(p.path, by.x, by.y)
    else { set('x', (channelAt(item, 'x', at) as number) + by.x); set('y', (channelAt(item, 'y', at) as number) + by.y) }
  }
  if (wanted.scale !== undefined && seen.scale > 0) set('scale', (channelAt(item, 'scale', at) as number) * wanted.scale / seen.scale)
  return patch
}

// ----------------------------------------------------------------- following and groups

const still = (item: Item) => ({ ...item, props: { ...item.props, moves: undefined, animation: undefined } }) as Item
const during = (item: Item, time: number) => Math.min(Math.max(time, item.start), item.start + item.length - 0.001)
/** Lets an item go, staying where what it followed has brought it by then. */
export function releasePatch(doc: Shape & Pick<EditDocument, 'items'>, item: Item, time: number): Props {
  const p = item.props ?? {}, follow = p.follow
  const leader = follow && leaderOf(doc, follow, time)
  if (!follow || !leader || leader.id === item.id) return { follow: undefined }
  const lead = poseAt(doc, still(leader), during(leader, time))
  const base = position({ ...p, keys: undefined }, 0)
  const grown = lead.scale / follow.scale, turned = lead.rotation - follow.rotation
  const put = (x: number, y: number) => carried({ ...base, x, y }, follow, lead, aspectOf(doc))
  const inside = (name: 'x' | 'y' | 'scale' | 'rotation', value: number) => Math.min(ranges[name][1], Math.max(ranges[name][0], round(value)))
  const change = { x: (v: number) => put(v, base.y).x, y: (v: number) => put(base.x, v).y, scale: (v: number) => v * grown, rotation: (v: number) => v + turned }
  const patch: Props = { follow: undefined }, keys: Keys = { ...p.keys }
  const spot = put(base.x, base.y)
  for (const name of ['x', 'y', 'scale', 'rotation'] as const) {
    if (keys[name]?.length) keys[name] = keys[name].map(key => ({ ...key, v: round(within(name, change[name](key.v as number))) }))
    else {
      const value = inside(name, name === 'rotation' ? ((spot.rotation + 180) % 360 + 360) % 360 - 180 : spot[name])
      if (Math.abs(value - base[name]) > 0.001) patch[name] = value
    }
  }
  if (p.keys) patch.keys = keys
  if (p.path) patch.path = { ...p.path, points: p.path.points.map(([x, y]) => { const to = put(x, y); return [Math.max(-200, Math.min(200, round(to.x))), Math.max(-200, Math.min(200, round(to.y)))] }) }
  return patch
}

/** Makes an item follow another from where both are now; nothing to follow lets it go where it is. */
export function followPatch(doc: EditDocument, item: Item, leader: Item | undefined, time: number, fade = false): Props {
  const free = releasePatch(doc, item, time)
  if (!leader) return free
  if (leader.kind === 'audio' || item.kind === 'audio' || item.kind === 'layer' || leader.kind === 'layer') throw Error('Only pictures, texts and shapes can follow each other.')
  const root = leader.props?.partOf ?? leader.id
  const seen = new Set([item.id, item.props?.partOf ?? item.id])
  for (let at: Item | undefined = leader; at; at = at.props?.follow ? leaderOf(doc, at.props.follow, time) : undefined) {
    if (seen.has(at.id)) throw Error('Those two would follow each other round in a circle.')
    seen.add(at.id)
  }
  // Where it rests, not where a move has it for a moment, or what follows would sit in the wrong place afterwards.
  const { x, y, scale, rotation } = poseAt(doc, still(leader), during(leader, time))
  return { ...free, follow: { item: root, x: round(x), y: round(y), scale: round(Math.max(0.01, scale)), rotation: round(rotation), ...(fade ? { fade } : {}) } }
}

/** How far a sound under an item has moved against it, in seconds; its beats have to move as much. */
function beatShift(before: EditDocument, after: EditDocument, was: Item, now: Item): number {
  type Sound = Extract<Item, { kind: 'audio' }>
  const near = (doc: EditDocument, item: Item, media?: string) => {
    const away = (sound: Sound) => Math.max(0, sound.start - item.start, item.start - sound.start - sound.length)
    const all = doc.items.filter((sound): sound is Sound => sound.kind === 'audio' && !sound.props?.speeds && (media ? sound.media === media : sound.start < item.start + item.length && sound.start + sound.length > item.start))
    return media ? all.sort((a, b) => away(a) - away(b))[0] : all.sort((a, b) => b.length - a.length)[0]
  }
  const known = now.props?.moves?.loop?.sound
  const first = near(before, was, known), then = first && near(after, now, first.media)
  if (!first || !then) return 0
  const heard = (sound: Sound, time: number) => sound.sourceStart / (sound.props?.rate ?? 1) + time - sound.start
  return round(heard(first, was.start) - heard(then, now.start))
}
/**
 * Puts right what a change to other items does to movement. What followed an item that is gone stays where it was,
 * and is not picked up by a later item with the same id; moves on beats stay on them when the item or the music moves.
 */
export function settleMotion(before: EditDocument, after: EditDocument): EditDocument {
  if (!after.items.some(item => item.props?.follow || item.props?.partOf || item.props?.moves?.loop?.beats)) return after
  const locked = new Set(after.tracks.filter(track => track.locked).map(track => track.id))
  const ids = new Set(after.items.map(item => item.id))
  // When the first piece of something that was cut is gone, the next piece takes its place.
  const heirs = new Map<string, string>()
  for (const item of after.items) { const root = item.props?.partOf; if (root && !ids.has(root) && !heirs.has(root)) heirs.set(root, item.id) }
  let changed = false
  const items = after.items.map(item => {
    const p = item.props
    if (!p) return item
    const patch: Props = {}
    const heir = p.partOf && heirs.get(p.partOf)
    if (heir) patch.partOf = heir === item.id ? undefined : heir
    if (p.follow && !ids.has(p.follow.item)) {
      const next = heirs.get(p.follow.item)
      if (next) patch.follow = { ...p.follow, item: next }
      else Object.assign(patch, releasePatch(before, item, item.start + item.length / 2))
    }
    const beats = p.moves?.loop?.beats
    const was = beats && !locked.has(item.track) ? before.items.find(other => other.id === item.id) : undefined
    // Beats that differ were moved by the change itself.
    if (beats && was && JSON.stringify(was.props?.moves?.loop?.beats) === JSON.stringify(beats)) {
      const by = beatShift(before, after, was, item)
      if (Math.abs(by) > 0.001) patch.moves = { ...p.moves, loop: { ...p.moves!.loop!, beats: beats.map(beat => round(beat + by)) } }
    }
    if (!Object.keys(patch).length) return item
    changed = true
    const { props: _props, ...rest } = item
    const props = settled({ ...p, ...patch })
    return (Object.keys(props).length ? { ...rest, props } : rest) as Item
  })
  return changed ? { ...after, items } : after
}

// ----------------------------------------------------------------- cutting, trimming, retiming

export const animates = (p?: Props) => !!(p?.keys || p?.path || p?.moves)
const tidy = (moves: Moves): Moves | undefined => { const kept = Object.fromEntries(Object.entries(moves).filter(([, move]) => move)) as Moves; return Object.keys(kept).length ? kept : undefined }
const settled = (p: Props): Props => Object.fromEntries(Object.entries(p).filter(([, value]) => value !== undefined)) as Props

/** What moves in the part of an item from `cut` on. A piece that was cut off does not arrive again. */
function moveTracking(p:Props, remap:(track:Track)=>Track):Partial<Props>{
  return {
    ...(p.surface?{surface:remap(p.surface)}:{}),
    ...(p.repair?.track?{repair:{...p.repair,track:remap(p.repair.track)}}:{})
  }
}

function cutTracking(track:Track,from:number,to:number):Track{
  return [
    ...track.filter(frame=>frame.at<from),
    {at:from,points:pointsAt(track,to)},
    ...track.filter(frame=>frame.at>to).map(frame=>({...frame,at:frame.at-to+from}))
  ].slice(0,2000)
}

export function laterMotion(p: Props, cut: number, piece: boolean): Props {
  const { in: arrive, out, loop } = p.moves ?? {}
  return settled({
    ...p,
    ...moveTracking(p, track=>cutTracking(track,0,cut)),
    ...(p.keys ? { keys: laterKeys(p.keys, cut, p.easing) } : {}),
    ...(p.path ? { path: { ...p.path, start: round(p.path.start - cut) } } : {}),
    ...(piece && p.animation ? { animation: undefined } : {}),
    ...(p.moves ? { moves: tidy({
      ...(arrive && !piece ? { in: arrive.wait ? { ...arrive, wait: Math.max(0, round(arrive.wait - cut)) } : arrive } : {}),
      ...(out ? { out } : {}),
      ...(loop ? { loop: loop.beats ? { ...loop, beats: loop.beats.map(beat => round(beat - cut)) } : { ...loop, from: round((loop.from ?? 0) + cut) } } : {}),
    }) } : {}),
  })
}
/** What moves in the first piece of an item that was cut in two: it does not leave at the cut. */
export const firstMotion = (p: Props): Props => p.moves?.out ? settled({ ...p, moves: tidy({ ...p.moves, out: undefined }) }) : p
/** The same movement for an item that now begins `by` seconds earlier. */
export const earlierMotion = (p: Props, by: number): Props => ({
  ...p,
  ...(p.keys ? { keys: moveKeys(p.keys, at => at + by) } : {}),
  ...(p.path ? { path: { ...p.path, start: round(p.path.start + by) } } : {}),
  ...(p.moves?.loop?.beats ? { moves: { ...p.moves, loop: { ...p.moves.loop, beats: p.moves.loop.beats.map(beat => round(beat + by)) } } } : {}),
})
/** The same movement for an item that plays at another speed. `moved` says where a moment comes to be. The music does not change speed with it, so beats stay. */
export function retimeMotion(p: Props, moved: (at: number) => number): Props {
  const start = p.path && (p.path.start < 0 ? p.path.start : moved(p.path.start))
  return {
    ...p,
    ...moveTracking(p,track=>track.map(frame=>({...frame,at:moved(frame.at)})).filter((frame,i,a)=>!i||frame.at>a[i-1].at)),
    ...(p.keys ? { keys: moveKeys(p.keys, moved) } : {}),
    ...(p.path ? { path: { ...p.path, start: round(start!), length: Math.max(0.02, round(moved(Math.max(0, p.path.start) + p.path.length) - Math.max(0, start!))) } } : {}),
  }
}
/** What is left of the movement when a stretch in the item is taken out. */
export function withoutMotion(p: Props, from: number, to: number): Props {
  if (from <= 0) return laterMotion(p, to, false)
  const beats = p.moves?.loop?.beats
  return { ...p, ...moveTracking(p,track=>cutTracking(track,from,to)), ...(p.keys ? { keys: cutKeys(p.keys, from, to, p.easing) } : {}),
    ...(beats ? { moves: { ...p.moves, loop: { ...p.moves!.loop!, beats: beats.filter(beat => beat <= from || beat >= to).map(beat => beat >= to ? round(beat - (to - from)) : beat) } } } : {}) }
}

// ----------------------------------------------------------------- choosing moves

export type MoveChange = Partial<Omit<Move, 'kind' | 'from'>> & { kind?: string
  /** Seconds into the item when it should be in place, or begin to leave. */
  at?: number }
const entrances: Record<string, string> = { Fade: 'Fade', Pop: 'Pop', Rise: 'Rise' }
/** The way an item arrives, with the short entrances from before there were moves counted as one. */
export const arrivalOf = (p?: Props): Move | undefined =>
  p?.moves?.in ?? (p?.animation && entrances[p.animation] ? { ...newMove('in', p.animation), length: OLD_ENTRANCE, pace: 'linear', ...(p.animation === 'Pop' ? { strength: 35 } : {}) } : undefined)

/** Gives an item a move, or changes the one it has; what is not said stays. A kind of “None” takes it away. */
export function movePatch(item: Item, phase: Phase, change: MoveChange): Props {
  if (item.kind === 'audio') throw Error('Sound has no picture to animate.')
  if (item.kind === 'layer') throw Error('An effect layer can fade with keyframes on its strength, but it has no place to move to.')
  const { kind, at, ...rest } = change
  const old = phase === 'in' ? arrivalOf(item.props) : item.props?.moves?.[phase]
  const drop = phase === 'in' ? { animation: undefined } : {}
  if (kind === 'None') return { ...drop, moves: tidy({ ...item.props?.moves, [phase]: undefined }) }
  if (!kind && !old) throw Error('Choose which move first.')
  if (kind && !kindsOf(phase).includes(kind)) throw Error(`There is no move “${kind}” for that. There are ${kindsOf(phase).join(', ')}.`)
  let move: Move = kind && kind !== old?.kind ? { ...newMove(phase, kind), ...(old?.beats ? { beats: old.beats, ...(old.sound ? { sound: old.sound } : {}), ...(old.every ? { every: old.every } : {}) } : {}) } : { ...old! }
  // New beats are not from the sound the old ones were from.
  if (rest.beats) { delete move.sound; delete move.every }
  move = { ...move, ...(settled(rest as Props) as Partial<Move>) }
  if (rest.by && rest.by !== old?.by && rest.gap === undefined) delete move.gap
  if (!hasSide(phase, move.kind)) delete move.side
  if (move.by === 'Whole' || !partsOfItem(item)) { delete move.by; delete move.gap }
  if (at !== undefined) {
    if (phase === 'loop') throw Error('Only arriving and leaving happen at a moment. Give a loop its beats instead.')
    if (at < 0 || at > item.length) throw Error('That moment is outside the item.')
    delete move.wait
    const room = phase === 'in' ? at : item.length - at
    const whole = moveTimes({ [phase]: move }, 1e6, partCount(item))[phase].length
    if (whole > room) {
      if (room < 0.05) throw Error(phase === 'in' ? 'There is no time to arrive before that. Start the item earlier.' : 'There is no time left to leave after that. Make the item longer.')
      const fit = room / whole
      move = { ...move, length: Math.max(MOVE_LENGTH[0], round(move.length * fit)), ...(move.gap ? { gap: round(move.gap * fit) } : {}) }
    } else if (room - whole > 0.001) move.wait = round(room - whole)
  }
  const moves = parseMoves({ ...item.props?.moves, [phase]: move })
  if (!moves) throw Error('A setting of that move is out of range.')
  return { ...drop, moves }
}
/** Makes arriving or leaving take `whole` seconds with every part counted. */
export function stretchMove(item: Item, phase: 'in' | 'out', whole: number): Props {
  const move = phase === 'in' ? arrivalOf(item.props) : item.props?.moves?.out
  if (!move) return {}
  const now = moveTimes({ [phase]: move }, 1e6, partCount(item))[phase].length
  const most = Math.max(0.05, item.length - (move.wait ?? 0))
  const by = Math.min(most, Math.max(0.05, whole)) / now
  return movePatch(item, phase, { length: Math.min(MOVE_LENGTH[1], Math.max(MOVE_LENGTH[0], round(move.length * by))), ...(move.by ? { gap: Math.min(5, round(gapOf(move) * by)) } : {}) })
}
/** Whether the item is a text that can be split up. */
export const partsOfItem = (item: Item) => item.kind === 'text' && !item.props?.sticker

/** Writes a move out as keyframes, which can then be changed one by one. */
export function bakeMove(doc: Shape, item: Item, phase: Phase): Props {
  const moves = item.props?.moves
  const move = phase === 'in' ? arrivalOf(item.props) : moves?.[phase]
  if (!move) throw Error('There is no move to turn into keyframes.')
  if (byParts(item, move)) throw Error('A move by letters, words or lines has no keyframes of its own. Let the whole text move first.')
  if (phase !== 'loop' && PASSES[move.kind].still) throw Error(`${move.kind} cannot be written as keyframes.`)
  const times = moveTimes(phase === 'in' ? { ...moves, in: move } : moves!, item.length, partCount(item))
  // Only this one is counted, on top of the keyframes there are.
  const plain = { ...item, props: settled({ ...item.props, moves: { [phase]: move }, animation: undefined, follow: undefined, path: undefined }) } as Item
  let steps: { at: number; curve?: Curve }[]
  if (phase === 'loop') {
    const round8 = move.length / 8
    const count = Math.min(800, Math.ceil(item.length / round8))
    steps = move.beats ? move.beats.filter((beat, index) => index % (move.every ?? 1) === 0 && beat >= 0 && beat < item.length).flatMap(beat => [0, 0.001, 0.33, 0.66, 1].map(part => ({ at: beat + part * move.length }))) : Array.from({ length: count + 1 }, (_, at) => ({ at: at * item.length / count }))
  } else {
    const span = { start: times[phase].start, length: Math.min(times[phase].length, move.length) }
    const curve = CURVE_PRESETS[move.pace]
    const plainPace = move.pace in CURVE_PRESETS
    // Leaving runs the pace backwards, so its curve is turned round.
    const turned: Curve | undefined = curve && (phase === 'out' ? [1 - curve[2], 1 - curve[3], 1 - curve[0], 1 - curve[1]] : curve)
    steps = plainPace ? [{ at: span.start, ...(turned ? { curve: turned } : {}) }, { at: span.start + span.length }] : Array.from({ length: 17 }, (_, at) => ({ at: span.start + span.length * at / 16 }))
  }
  steps = steps.filter((step, index) => step.at <= item.length + 1e-6 && (!index || step.at > steps[index - 1].at + 0.0005))
  const rest = phase === 'loop' ? alone(doc, { ...plain, props: { ...plain.props, moves: undefined } } as Item, 0).item : undefined
  const at = (time: number, name: string) => {
    const seen = alone(doc, plain, Math.min(item.length, time)).item
    const value = channelAt(seen, name, 0) as number
    return round(within(name, value))
  }
  const keys: Keys = { ...item.props?.keys }
  const changed = ['x', 'y', 'scale', 'rotation', 'opacity', 'soften'].filter(name => steps.some(step => Math.abs(at(step.at, name) - (rest ? channelAt(rest, name, 0) as number : channelAt(item, name, step.at) as number)) > 0.01))
  for (const name of changed) {
    const [from, to] = [steps[0].at, steps[steps.length - 1].at]
    const kept = (item.props?.keys?.[name] ?? []).filter(key => key.at < from - 0.001 || key.at > to + 0.001)
    keys[name] = [...kept, ...steps.map((step): Key => ({ at: round(step.at), v: at(step.at, name), ...(step.curve ? { curve: step.curve } : {}) }))].sort((a, b) => a.at - b.at)
  }
  const parsed = parseKeys(keys)
  if (!parsed) throw Error('That move is too long to write as keyframes.')
  return { keys: Object.keys(parsed).length ? parsed : undefined, animation: phase === 'in' ? undefined : item.props?.animation, moves: tidy({ ...moves, [phase]: undefined }) }
}

/** Takes the keyframes at a moment to another one, or puts copies there. What was there already gives way. */
export function shiftKeys(p: Props, from: number, to: number, copy = false, names?: readonly string[]): Props {
  if (!p.keys || Math.abs(from - to) < 0.0005) return p
  return { ...p, keys: Object.fromEntries(Object.entries(p.keys).map(([name, list]) => {
    const held = list.find(key => Math.abs(key.at - from) < SAME_KEY)
    if (!held || (names && !names.includes(name))) return [name, list]
    return [name, [...list.filter(key => (copy || key !== held) && Math.abs(key.at - to) >= SAME_KEY), { ...held, at: round(to) }].sort((a, b) => a.at - b.at)]
  })) }
}
/** Gives several items a way of arriving, each a little after the one before: in the order they start, then as they are read. */
export function cascade(doc: EditDocument, items: readonly Item[], kind: string | undefined, gap: number): [Item, Props][] {
  const place = new Map(items.map(item => [item, restingPlace(doc, item)]))
  const row = (item: Item) => Math.round(place.get(item)!.y / 8)
  const order = [...items].sort((a, b) => a.start - b.start || row(a) - row(b) || place.get(a)!.x - place.get(b)!.x)
  return order.map((item, index) => {
    const patch = movePatch(item, 'in', { kind: kind ?? arrivalOf(item.props)?.kind ?? 'Rise' })
    const { wait: _wait, ...move } = patch.moves!.in!
    const wait = Math.max(0, round(order[0].start + gap * index - item.start))
    if (wait > item.length - 0.1) throw Error('The last of them would hardly be on screen. Make the gap shorter.')
    return [item, { ...patch, moves: { ...patch.moves, in: wait ? { ...move, wait } : move } }]
  })
}

// ----------------------------------------------------------------- moves people keep

/** The movement of one item, kept under a name to give to others. Positions are kept as the distance from where it comes to rest. */
export type SavedMove = { name: string; length: number; keys?: Keys; easing?: string; moves?: Moves; path?: Path; motionBlur?: number }
export const MAX_SAVED = 30
export const MAX_MOVE_NAME = 60

export function saveMove(item: Item, name: string): SavedMove {
  const p = item.props ?? {}
  const label = name.trim().slice(0, MAX_MOVE_NAME)
  if (!label) throw Error('Give the move a name.')
  const arrival = arrivalOf(p)
  const moves = { ...p.moves, ...(arrival ? { in: arrival } : {}) }
  if (!p.keys && !p.path && !Object.keys(moves).length) throw Error('Nothing moves yet. Add a move or keyframes first.')
  // Beats belong to one piece of music, not to the move.
  if (moves.loop?.beats) { const { beats: _beats, sound: _sound, every: _every, ...steady } = moves.loop; moves.loop = steady }
  return { name: label, length: item.length, ...(p.keys ? { keys: p.keys } : {}), ...(p.easing ? { easing: p.easing } : {}), ...(Object.keys(moves).length ? { moves } : {}), ...(p.path ? { path: p.path } : {}), ...(p.motionBlur ? { motionBlur: p.motionBlur } : {}) }
}
export function readSavedMove(raw: unknown): SavedMove | null {
  const { name, length, ...rest } = (raw ?? {}) as Record<string, unknown>
  if (typeof name !== 'string' || !name.trim() || name.length > MAX_MOVE_NAME || typeof length !== 'number' || !(length > 0) || length > 86400) return null
  try {
    const { keys, easing, moves, path, motionBlur } = properties(Object.fromEntries(['keys', 'easing', 'moves', 'path', 'motionBlur'].flatMap(key => rest[key] === undefined ? [] : [[key, rest[key]]])))
    return keys || moves || path ? { name: name.trim(), length, ...(keys ? { keys } : {}), ...(easing ? { easing } : {}), ...(moves ? { moves } : {}), ...(path ? { path } : {}), ...(motionBlur ? { motionBlur } : {}) } : null
  } catch { return null }
}
/** Gives an item a kept move in place of its own. It comes to rest where the item is, and is made shorter when the item is too short. */
export function useMove(item: Item, saved: SavedMove): Props {
  if (item.kind === 'audio' || item.kind === 'layer') throw Error('Moves are for pictures, texts and shapes.')
  const fit = Math.min(1, item.length / saved.length)
  const can = channelsFor(item)
  const at = (value: number) => round(value * fit)
  const home = (name: string) => baseValue(item, name) as number
  const keys = Object.fromEntries(Object.entries(saved.keys ?? {}).filter(([name]) => can.includes(name)).map(([name, list]) => {
    const rest = list[list.length - 1].v
    const placed = (v: Key['v']): Key['v'] => typeof v !== 'number' || typeof rest !== 'number' ? v
      : round(within(name, name === 'x' || name === 'y' || name === 'rotation' ? home(name) + v - rest : ['scale', 'size', 'width', 'height'].includes(name) && rest ? home(name) * v / rest : v))
    return [name, list.map(key => ({ ...key, at: at(key.at), v: placed(key.v) }))]
  }))
  const last = saved.path?.points.at(-1)
  const moves = saved.moves && Object.fromEntries(Object.entries(saved.moves).map(([phase, move]) => { const { by, gap, ...whole } = move; return [phase, partsOfItem(item) ? move : whole] })) as Moves | undefined
  const path = saved.path && parsePath({ ...saved.path, start: at(saved.path.start), length: Math.max(0.02, at(saved.path.length)), points: saved.path.points.map(([x, y]) => [round(within('x', x - last![0] + home('x'))), round(within('y', y - last![1] + home('y')))]) })
  return { keys: Object.keys(keys).length ? keys : undefined, easing: saved.easing, moves, path, motionBlur: saved.motionBlur, animation: undefined }
}

let own: () => readonly SavedMove[] = () => []
/** Says where the person's own moves are kept, so that everything that takes a move by name finds them. */
export const provideMoves = (read: () => readonly SavedMove[]) => { own = read }
export const ownMoves = () => own()
export { channelOf, PACES }
