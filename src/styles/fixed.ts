// What a style shows in every video it is used on: a tag in a corner, a logo, a name.

import { addMedia, addText, addTrack, editDuration, freshId, laneItems, type EditDocument, type Item } from '../edit-doc.ts'
import { properties, titles, type Props } from '../edit-properties.ts'
import { readShade, shadeShape, type Shade } from './look.ts'
import { arranged, readPlace, type Place } from './place.ts'

export const WHEN = ['all', 'start', 'end', 'before', 'after'] as const
/** When it shows: the whole video, so many seconds at its start or end, or before or after everything else. */
export type When = (typeof WHEN)[number]
export type Fixed = {
  id: string
  when: When
  seconds?: number
  place: Place
  /** Stands between the person and the room behind them. */
  behind?: true
} & ({ kind: 'text'; text: string; title: string; set?: Props }
  /** `cover` fills the frame in place of keeping to a corner. */
  | { kind: 'picture'; file: string; width: number; height: number; cover?: true; blend?: string; opacity?: number }
  | ({ kind: 'shade' } & Shade)
  /** An opening or a closing of the person's own, before the first shot or after the last. */
  | { kind: 'video'; file: string; width: number; height: number; seconds: number })

export const MAX_FIXED = 8
export const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,99}$/
const LETTERS = ['font', 'weight', 'italic', 'color', 'tracking', 'outline', 'outlineColor', 'boxOpacity', 'boxColor', 'boxPadX', 'boxPadY', 'boxRound']

export function readFixed(raw: unknown): Fixed | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { id, when, seconds, place: at, kind, text, title, set, file, width, height, behind, cover, blend, opacity } = raw as Record<string, unknown>
  const place = readPlace(at) ?? (cover || kind === 'shade' || kind === 'video' ? { hold: 'center' as const, x: 0, y: 0, size: 100 } : undefined)
  if (!place || typeof id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(id) || !WHEN.includes(when as When)) return undefined
  if (when === 'before' && kind !== 'video') return undefined
  const base = { id, when: when as When, place, ...(typeof seconds === 'number' && seconds >= 0.2 && seconds <= 600 ? { seconds } : {}), ...(behind === true ? { behind: true as const } : {}) }
  const sized = typeof file === 'string' && FILE_NAME.test(file) && typeof width === 'number' && width > 0 && typeof height === 'number' && height > 0 ? { file, width, height } : undefined
  if (kind === 'shade') { const shade = readShade(raw as Record<string, unknown>); return shade && { ...base, kind, ...shade } }
  if (kind === 'video') return sized && base.seconds && (when === 'after' || when === 'before') ? { ...base, kind, ...sized, seconds: base.seconds } : undefined
  if (kind === 'picture') return sized && { ...base, kind, ...sized, ...(cover === true ? { cover: true as const } : {}), ...(typeof blend === 'string' && ['screen', 'multiply', 'overlay'].includes(blend) ? { blend } : {}), ...(typeof opacity === 'number' && opacity >= 0 && opacity < 100 ? { opacity } : {}) }
  if (kind !== 'text' || typeof text !== 'string' || !text.trim() || text.length > 200 || typeof title !== 'string' || !titles.includes(title)) return undefined
  const kept: Props = {}
  if (set && typeof set === 'object') for (const [key, value] of Object.entries(set)) if (LETTERS.includes(key)) try { Object.assign(kept, properties({ [key]: value })) } catch { /* left out */ }
  return { ...base, kind, text, title, ...(Object.keys(kept).length ? { set: kept } : {}) }
}

export const isFixed = (item: Item) => !!item.by?.part.startsWith('fixed:')
/** Where a file of a style is on this computer. */
export const styleFile = (folder: string, file: string) => { const slash = folder.includes('\\') ? '\\' : '/'; return [folder.replace(/[\\/]+$/, ''), 'files', file].join(slash) }

/**
 * Puts the fixed items of a style on the edit in place of those an earlier use of a style put there.
 * What the person has changed since is theirs: it stays, and no second one is added beside it.
 */
export function withFixed(doc: EditDocument, style: { name: string; folder?: string; fixed?: readonly Fixed[] }): EditDocument {
  const total = editDuration({ ...doc, items: doc.items.filter(item => !isFixed(item) || item.by?.own) })
  // An opening moves everything else, so opening.ts puts it in when all of this is done.
  const wanted = total >= 0.2 ? (style.fixed ?? []).filter(entry => entry.when !== 'before') : []
  const parts = new Map(wanted.map(entry => [`fixed:${entry.id}`, entry]))
  const old = new Map(doc.items.filter(item => isFixed(item)).map(item => [item.by!.part, item]))
  let next: EditDocument = { ...doc, items: doc.items.filter(item => !isFixed(item) || item.by?.own || parts.has(item.by!.part)) }
  for (const [part, entry] of parts) {
    const before = old.get(part)
    if (before?.by?.own) continue
    const after = entry.when === 'after'
    const length = Math.round(Math.min(after ? 600 : total, entry.when === 'all' ? total : entry.seconds ?? 5) * 1000) / 1000
    const start = after ? Math.round(total * 1000) / 1000 : entry.when === 'end' ? Math.round((total - length) * 1000) / 1000 : 0
    const fills = entry.kind === 'shade' || entry.kind === 'video' || (entry.kind === 'picture' && !!entry.cover)
    const by = { style: style.name, part, ...(fills ? {} : { place: entry.place }) }
    const props: Props = entry.behind ? { tuck: true } : {}
    const without = { ...next, items: next.items.filter(item => item !== before) }
    const lane = entry.kind === 'text' || entry.kind === 'shade' ? 'text' : 'video'
    const free = (track: string) => !laneItems(without, track, lane).some(item => item.start < start + length && item.start + item.length > start)
    // A picture has to lie over the footage, so it may not go on a track under it.
    const footage = lane === 'video' && !after ? Math.max(-1, ...without.items.filter(item => (item.kind === 'clip' || item.kind === 'image') && !isFixed(item)).map(item => without.tracks.findIndex(track => track.id === item.track))) : -1
    const open = without.tracks.filter((track, at) => at > footage && !track.locked && !track.hidden && free(track.id))
    let track = open.find(entry => entry.id === before?.track)?.id ?? (after ? open[0] : open.at(-1))?.id
    if (!track) {
      const layer = addTrack(next)
      if (!layer) throw Error('This style needs one more track, and no more can be added.')
      next = layer.doc
      track = layer.id
    }
    const id = before && before.kind === ({ text: 'text', shade: 'shape', video: 'clip', picture: 'image' } as const)[entry.kind] ? before.id : freshId(next)
    let item: Item
    if (entry.kind === 'text') item = { id, track, kind: 'text', start, length, text: entry.text, props: { title: entry.title, ...entry.set, ...props }, by }
    else if (entry.kind === 'shade') {
      const { x, y, ...shape } = shadeShape(entry, doc.format === 'portrait' ? 16 / 9 : 9 / 16)
      item = { id, track, kind: 'shape', shape: 'rectangle', sides: 6, corner: 0, start, length, ...shape, props: { ...props, x, y }, by }
    } else {
      if (!style.folder) throw Error(`The picture ${entry.file} of the style ${style.name} is not on this computer.`)
      const added = addMedia(next, { kind: entry.kind === 'video' ? 'video' : 'image', path: styleFile(style.folder, entry.file), name: entry.file, duration: entry.kind === 'video' ? entry.seconds : 1, width: entry.width, height: entry.height })
      if (!added) throw Error('No more files can be added to this edit.')
      next = added.doc
      if (entry.kind === 'picture') Object.assign(props, entry.blend ? { blend: entry.blend } : {}, entry.opacity === undefined ? {} : { opacity: entry.opacity })
      const plain = { id, track, media: added.id, start, length, effects: [], by, ...(Object.keys(props).length ? { props } : {}) }
      item = entry.kind === 'video' ? { ...plain, kind: 'clip', sourceStart: 0 } : { ...plain, kind: 'image' }
    }
    const placed = arranged(next, item)
    next = { ...next, items: next.items.some(other => other.id === id) ? next.items.map(other => other.id === id ? placed : other) : [...next.items, placed] }
  }
  return next
}
