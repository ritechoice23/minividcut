// What a style shows in every video it is used on: a tag in a corner, a logo, a name.

import { addMedia, addText, addTrack, editDuration, freshId, laneItems, type EditDocument, type Item } from '../edit-doc.ts'
import { properties, titles, type Props } from '../edit-properties.ts'
import { arranged, readPlace, type Place } from './place.ts'

export const WHEN = ['all', 'start', 'end'] as const
/** When it shows: the whole video, or so many seconds at its start or end. */
export type When = (typeof WHEN)[number]
export type Fixed = {
  id: string
  when: When
  seconds?: number
  place: Place
} & ({ kind: 'text'; text: string; title: string; set?: Props } | { kind: 'picture'; file: string; width: number; height: number })

export const MAX_FIXED = 8
export const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,99}$/
const LETTERS = ['font', 'weight', 'italic', 'color', 'tracking', 'outline', 'outlineColor', 'boxOpacity', 'boxColor']

export function readFixed(raw: unknown): Fixed | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { id, when, seconds, place: at, kind, text, title, set, file, width, height } = raw as Record<string, unknown>
  const place = readPlace(at)
  if (!place || typeof id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(id) || !WHEN.includes(when as When)) return undefined
  const base = { id, when: when as When, place, ...(typeof seconds === 'number' && seconds >= 0.5 && seconds <= 600 ? { seconds } : {}) }
  if (kind === 'picture') return typeof file === 'string' && FILE_NAME.test(file) && typeof width === 'number' && width > 0 && typeof height === 'number' && height > 0 ? { ...base, kind, file, width, height } : undefined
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
  const wanted = total >= 0.2 ? style.fixed ?? [] : []
  const parts = new Map(wanted.map(entry => [`fixed:${entry.id}`, entry]))
  const old = new Map(doc.items.filter(item => isFixed(item)).map(item => [item.by!.part, item]))
  let next: EditDocument = { ...doc, items: doc.items.filter(item => !isFixed(item) || item.by?.own || parts.has(item.by!.part)) }
  for (const [part, entry] of parts) {
    const before = old.get(part)
    if (before?.by?.own) continue
    const length = Math.round(Math.min(total, entry.when === 'all' ? total : entry.seconds ?? 5) * 1000) / 1000
    const start = entry.when === 'end' ? Math.round((total - length) * 1000) / 1000 : 0
    const by = { style: style.name, part, place: entry.place }
    const without = { ...next, items: next.items.filter(item => item !== before) }
    const lane = entry.kind === 'text' ? 'text' : 'video'
    const free = (track: string) => !laneItems(without, track, lane).some(item => item.start < start + length && item.start + item.length > start)
    // A picture has to lie over the footage, so it may not go on a track under it.
    const footage = lane === 'video' ? Math.max(-1, ...without.items.filter(item => (item.kind === 'clip' || item.kind === 'image') && !isFixed(item)).map(item => without.tracks.findIndex(track => track.id === item.track))) : -1
    const open = without.tracks.filter((track, at) => at > footage && !track.locked && !track.hidden && free(track.id))
    let track = open.find(entry => entry.id === before?.track)?.id ?? open.at(-1)?.id
    if (!track) {
      const layer = addTrack(next)
      if (!layer) throw Error('This style needs one more track, and no more can be added.')
      next = layer.doc
      track = layer.id
    }
    const id = before && before.kind === (entry.kind === 'text' ? 'text' : 'image') ? before.id : freshId(next)
    let item: Item
    if (entry.kind === 'text') item = { id, track, kind: 'text', start, length, text: entry.text, props: { title: entry.title, ...entry.set }, by }
    else {
      if (!style.folder) throw Error(`The picture ${entry.file} of the style ${style.name} is not on this computer.`)
      const added = addMedia(next, { kind: 'image', path: styleFile(style.folder, entry.file), name: entry.file, duration: 1, width: entry.width, height: entry.height })
      if (!added) throw Error('No more files can be added to this edit.')
      next = added.doc
      item = { id, track, kind: 'image', media: added.id, start, length, effects: [], by }
    }
    const placed = arranged(next, item)
    next = { ...next, items: next.items.some(other => other.id === id) ? next.items.map(other => other.id === id ? placed : other) : [...next.items, placed] }
  }
  return next
}
