// Speed presets, freeze frames and reversing: the timing tools for one clip.

import { findItem, freshId, isClip, isTimed, laneOf, MAX_EDIT_ITEMS, splitAt, timelineToSource, type ClipItem, type EditDocument, type Item } from './edit-doc.ts'
import { validLanes } from './edit-precision.ts'
import { setProps } from './edit-render.ts'
import { heldPlace } from './edit-motion.ts'
import { bendSpeed, elapsedAt, played } from './edit-time.ts'

const round = (value: number) => Math.round(value * 1000) / 1000
export const SPEED_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4] as const
export const MAX_FREEZE = 60
export const DEFAULT_FREEZE = 2

/**
 * Holds the picture at `time` for `seconds`, as a new still item in the clip's place:
 * the clip is cut there, the held frame goes between the halves, and everything later
 * on the track moves along. Returns null when the item is not footage or `time` is not on it.
 */
export function freezeFrame(doc: EditDocument, id: string, time: number, seconds = DEFAULT_FREEZE): { doc: EditDocument; id: string } | null {
  const clip = doc.items.find(entry => entry.id === id)
  if (!clip || !isClip(clip) || doc.items.length + 2 > MAX_EDIT_ITEMS) return null
  if (!(time >= clip.start - 1e-6 && time <= clip.start + clip.length + 1e-6)) return null
  const hold = Math.min(MAX_FREEZE, Math.max(0.2, seconds))
  const source = Math.max(0, timelineToSource(clip, Math.min(time, clip.start + clip.length - 0.001)))
  let next = doc
  let at = Math.min(Math.max(time, clip.start), clip.start + clip.length)
  const inside = at > clip.start + 0.04 && at < clip.start + clip.length - 0.04
  if (inside) next = splitAt(doc, id, at)
  else if (at - clip.start <= 0.04) at = clip.start
  else at = clip.start + clip.length
  if (inside && next === doc) return null
  // Sound or overlays running across the hold are cut there too, so their later halves move with the picture.
  for (const other of doc.items) {
    if (other.id === id || other.track !== clip.track || other.kind === 'clip') continue
    if (other.start < at - 0.04 && other.start + other.length > at + 0.04) {
      const cut = splitAt(next, other.id, at)
      if (cut !== next) next = cut
    }
  }
  const moved: Item[] = next.items.map(entry => entry.track === clip.track && entry.start >= at - 1e-6 && !(inside && entry.id === id) ? { ...entry, start: round(entry.start + hold) } : entry)
  const props = { ...clip.props, freeze: true as const, muted: true as const }
  delete props.rate
  delete props.speeds
  delete props.reverse
  // What moved is held where it was, along with the picture.
  Object.assign(props, heldPlace(doc, clip, at))
  for (const key of ['keys', 'moves', 'path', 'partOf'] as const) delete props[key]
  delete props.animation
  const still: ClipItem = { id: freshId({ items: moved }), track: clip.track, kind: 'clip', media: clip.media, start: round(at), length: round(hold), sourceStart: round(source), effects: [...clip.effects], props }
  if (clip.link) still.link = clip.link
  return { doc: { ...next, items: [...moved, still], updatedAt: Date.now() }, id: still.id }
}

/**
 * Plays part of a clip or sound at another speed, with a smooth change on each side. Everything after it moves
 * along, and so do titles and cutaways that were placed over a later part of it. `change` is nothing to
 * go back to one speed. Times are on the timeline.
 */
export function rampSpeed(doc: EditDocument, id: string, change?: { from: number; to: number; rate: number; ramp?: number }): EditDocument {
  const item = findItem(doc, id)
  if (!item || !isTimed(item)) throw Error('Only footage and sound have a speed.')
  if (item.props?.freeze) throw Error('A held frame has no speed.')
  if (item.kind === 'audio' && item.loop) throw Error('A repeating sound keeps one speed. Play it once first.')
  if (!change && !item.props?.speeds) throw Error('Its speed does not change over time.')
  const patch = change
    ? { speeds: bendSpeed(item, { ...change, from: change.from - item.start, to: change.to - item.start }) }
    : { speeds: undefined, rate: 1 }
  // The sound taken out of a clip has to stay with its picture.
  const same = doc.items.filter(other => other !== item && isTimed(other) && !(other.kind === 'audio' && other.loop) && other.media === item.media && other.start === item.start && other.length === item.length && other.sourceStart === item.sourceStart)
  const next = setProps(doc, id, patch)
  const made = findItem(next, id)!
  if (next === doc || made.length < 0.04) throw Error('That would make it too short.')
  const over = (other: Item) => other.start > item.start + 0.001 && other.start < item.start + item.length - 0.001 && (other.track !== item.track || laneOf(other) !== laneOf(item))
  const old = new Map(doc.items.map(other => [other.id, other]))
  const items = next.items.map(other => {
    if (same.some(twin => twin.id === other.id)) return { ...other, length: made.length, props: { ...other.props, speeds: made.props?.speeds, rate: made.props?.rate } } as Item
    const was = old.get(other.id)!
    return over(was) ? { ...other, start: round(item.start + elapsedAt(made.props, played(item.props, was.start - item.start))) } : other
  })
  for (const other of items) if (other.props) for (const key of ['speeds', 'rate'] as const) if (other.props[key] === undefined) delete other.props[key]
  if (!validLanes(items)) throw Error('Titles, cutaways or sounds placed over it would land on top of each other. Move them apart first.')
  return { ...next, items }
}
