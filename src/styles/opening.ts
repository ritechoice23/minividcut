// The opening video of a style. It plays before the first shot, so everything else starts later. It is
// lifted out before a style is applied and put back afterwards, so that applying one twice changes nothing.

import { addMedia, addTrack, freshId, isVisual, laneItems, laneOf, type EditDocument, type Item } from '../edit-doc.ts'
import { styleFile, type Fixed } from './fixed.ts'

/** No item of a style can have this name of its own. */
export const OPENING = 'fixed::opening'
export const isOpening = (item: Item) => item.by?.part === OPENING

const round = (value: number) => Math.round(value * 1000) / 1000
const end = (item: Item) => item.start + item.length
/** Everything that has a time on the timeline, later by so many seconds. */
function later(doc: EditDocument, by: number): EditDocument {
  if (!by) return doc
  const at = (time: number) => Math.max(0, round(time + by))
  return {
    ...doc, items: doc.items.map(item => ({ ...item, start: at(item.start) })),
    ...(doc.markers ? { markers: doc.markers.map(marker => ({ ...marker, at: at(marker.at) })) } : {}),
    ...(doc.thumbs ? { thumbs: doc.thumbs.map(thumb => ({ ...thumb, at: at(thumb.at) })) } : {}),
    ...(doc.lines ? { lines: doc.lines.map(line => ({ ...line, at: at(line.at), ...(line.until === undefined ? {} : { until: at(line.until) }) })) } : {}),
  }
}

/** What was taken off the front: the opening, what the person put over it, and how long it was. */
export type Lifted = { opening: Item; beside: Item[]; by: number }
export function liftOpening(doc: EditDocument): { doc: EditDocument; lifted?: Lifted } {
  const opening = doc.items.find(isOpening)
  if (!opening) return { doc }
  const over = round(end(opening)), rest = doc.items.filter(item => item !== opening)
  const beside = rest.filter(item => item.start < over - 0.001)
  return { doc: later({ ...doc, items: rest.filter(item => !beside.includes(item)) }, -over), lifted: { opening, beside, by: over } }
}

/** Puts something on its track, or on one where nothing is in its way. */
function settle(doc: EditDocument, item: Item): EditDocument {
  const free = (track: string) => !laneItems(doc, track, laneOf(item)).some(other => other.start < end(item) - 0.001 && end(other) > item.start + 0.001)
  const track = [item.track, ...doc.tracks.filter(entry => !entry.locked && !entry.hidden).map(entry => entry.id)].find(free)
  if (track) return { ...doc, items: [...doc.items, { ...item, track }] }
  const layer = addTrack(doc)
  if (!layer) throw Error('This style needs one more track, and no more can be added.')
  return { ...layer.doc, items: [...layer.doc.items, { ...item, track: layer.id }] }
}
export function putOpening(doc: EditDocument, { opening, beside, by }: Lifted): EditDocument {
  return [opening, ...beside].reduce(settle, later(doc, by))
}
/** The opening of a style in front of an edit, in place of the one `before` it, if there was one. */
export function withOpening(doc: EditDocument, style: { name: string; folder?: string; fixed?: readonly Fixed[] }, before?: Lifted): EditDocument {
  // One the person changed is theirs.
  if (before?.opening.by?.own) return putOpening(doc, before)
  const entry = style.fixed?.find(item => item.when === 'before')
  if (!entry || entry.kind !== 'video' || !doc.items.length) return before ? before.beside.reduce(settle, doc) : doc
  if (!style.folder) throw Error(`The video ${entry.file} of the style ${style.name} is not on this computer.`)
  const added = addMedia(doc, { kind: 'video', path: styleFile(style.folder, entry.file), name: entry.file, duration: entry.seconds, width: entry.width, height: entry.height })
  if (!added) throw Error('No more files can be added to this edit.')
  const length = round(entry.seconds), first = [...doc.items].filter(isVisual).sort((a, b) => a.start - b.start)[0]
  const opening: Item = { id: before?.opening.id ?? freshId(added.doc), track: first?.track ?? doc.tracks[0].id, kind: 'clip', media: added.id, start: 0, length, sourceStart: 0, effects: [], by: { style: style.name, part: OPENING } }
  return putOpening(added.doc, { opening, beside: before?.beside ?? [], by: length })
}
