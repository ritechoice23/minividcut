// Markers, snapping and closing gaps: the small timeline helpers the toolbar, the timeline view,
// the keyboard and the assistant all share. Times are in seconds.

import { laneOf, type EditDocument, type Item, type Marker } from './edit-doc.ts'
import { addMark, markNear, removeMark, setMarkState, stepMark, updateMark, type MarkState } from './shared/marks.ts'
import { snapItem } from './shared/snap.ts'

const round = (value: number) => Math.round(value * 1000) / 1000
const touch = (doc: EditDocument, patch: Partial<EditDocument>): EditDocument => ({ ...doc, ...patch, updatedAt: Date.now() })

export const markersOf = (doc: EditDocument): readonly Marker[] => doc.markers ?? []

/** Adds a marker. One already within a frame of the same time is kept, so pressing the key twice does nothing. */
export function addMarker(doc: EditDocument, at: number, label = '', color?: string): EditDocument {
  const markers = markersOf(doc)
  const next = addMark(markers, at, label, color)
  return next === markers ? doc : touch(doc, { markers: [...next] })
}

export function removeMarker(doc: EditDocument, id: string): EditDocument {
  const markers = markersOf(doc)
  const rest = removeMark(markers, id)
  if (rest === markers) return doc
  return rest.length ? touch(doc, { markers: [...rest] }) : clearMarkers(doc)
}

export function updateMarker(doc: EditDocument, id: string, patch: Partial<Pick<Marker, 'label' | 'at' | 'color'>>): EditDocument {
  const markers = markersOf(doc)
  const next = updateMark(markers, id, patch)
  return next === markers ? doc : touch(doc, { markers: [...next] })
}

export function setMarkerState(doc: EditDocument, id: string, state?: MarkState): EditDocument {
  const markers = markersOf(doc)
  const next = setMarkState(markers, id, state)
  return next === markers ? doc : touch(doc, { markers: [...next] })
}

export function clearMarkers(doc: EditDocument): EditDocument {
  if (!markersOf(doc).length) return doc
  const { markers: _gone, ...without } = doc
  return touch(without as EditDocument, {})
}

/** The marker nearest a time, within `within` seconds. */
export const markerNear = (doc: EditDocument, time: number, within = 0.25): Marker | undefined => markNear(markersOf(doc), time, within)

/** The next marker after a time, or the one before it when `back` is set. */
export const stepMarker = (doc: EditDocument, time: number, back = false): Marker | undefined => stepMark(markersOf(doc), time, back)

/**
 * Times an item being moved or trimmed should snap to: the start and end of every other
 * item, every marker, the playhead and the start of the edit.
 */
export function snapPoints(doc: EditDocument, exclude: ReadonlySet<string>, playhead?: number): number[] {
  const points = new Set<number>([0])
  for (const item of doc.items) if (!exclude.has(item.id)) { points.add(round(item.start)); points.add(round(item.start + item.length)) }
  for (const marker of markersOf(doc)) points.add(marker.at)
  if (playhead !== undefined && Number.isFinite(playhead)) points.add(round(playhead))
  return [...points].sort((a, b) => a - b)
}

export { snapItem }

/** Removes an item of any kind and closes the gap on its own track. Locks are honoured by the caller. */
export function rippleRemove(doc: EditDocument, id: string): EditDocument {
  const item = doc.items.find(entry => entry.id === id)
  if (!item) return doc
  const gap = item.length
  const items: Item[] = doc.items.filter(entry => entry.id !== id).map(entry => entry.track === item.track && laneOf(entry) === laneOf(item) && entry.start >= item.start + item.length - 1e-6 ? { ...entry, start: round(entry.start - gap) } : entry)
  return touch(doc, { items })
}
