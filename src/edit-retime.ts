// Speed presets, freeze frames and reversing: the timing tools for one clip.

import { freshId, isClip, MAX_EDIT_ITEMS, splitAt, timelineToSource, type ClipItem, type EditDocument, type Item } from './edit-doc.ts'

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
  delete props.reverse
  delete props.motion
  delete props.animation
  const still: ClipItem = { id: freshId({ items: moved }), track: clip.track, kind: 'clip', media: clip.media, start: round(at), length: round(hold), sourceStart: round(source), effects: [...clip.effects], props }
  if (clip.link) still.link = clip.link
  return { doc: { ...next, items: [...moved, still], updatedAt: Date.now() }, id: still.id }
}
