// Markers, snapping and closing gaps: the small timeline helpers the toolbar, the timeline view,
// the keyboard and the assistant all share. Times are in seconds.

import { MAX_MARKERS, type EditDocument, type Item, type Marker } from './edit-doc.ts'

const round = (value: number) => Math.round(value * 1000) / 1000
const nextKey = (markers: readonly Marker[]) => 'k' + (markers.reduce((top, marker) => Math.max(top, Number(marker.id.slice(1)) || 0), 0) + 1)
const touch = (doc: EditDocument, patch: Partial<EditDocument>): EditDocument => ({ ...doc, ...patch, updatedAt: Date.now() })

export const markersOf = (doc: EditDocument): readonly Marker[] => doc.markers ?? []

/** Adds a marker. One already within a frame of the same time is kept, so pressing the key twice does nothing. */
export function addMarker(doc: EditDocument, at: number, label = '', color?: string): EditDocument {
  const time = round(Math.max(0, at))
  const markers = markersOf(doc)
  if (markers.length >= MAX_MARKERS || markers.some(marker => Math.abs(marker.at - time) < 0.03)) return doc
  const marker: Marker = { id: nextKey(markers), at: time, label: label.trim().slice(0, 60), ...(color ? { color } : {}) }
  return touch(doc, { markers: [...markers, marker].sort((a, b) => a.at - b.at) })
}

export function removeMarker(doc: EditDocument, id: string): EditDocument {
  const markers = markersOf(doc)
  if (!markers.some(marker => marker.id === id)) return doc
  const rest = markers.filter(marker => marker.id !== id)
  if (!rest.length) return clearMarkers(doc)
  return touch(doc, { markers: rest })
}

export function updateMarker(doc: EditDocument, id: string, patch: Partial<Pick<Marker, 'label' | 'at' | 'color'>>): EditDocument {
  const markers = markersOf(doc)
  const found = markers.find(marker => marker.id === id)
  if (!found) return doc
  const next = { ...found, ...(patch.label !== undefined ? { label: patch.label.trim().slice(0, 60) } : {}), ...(patch.at !== undefined ? { at: round(Math.max(0, patch.at)) } : {}), ...(patch.color ? { color: patch.color } : {}) }
  return touch(doc, { markers: markers.map(marker => marker.id === id ? next : marker).sort((a, b) => a.at - b.at) })
}

export function clearMarkers(doc: EditDocument): EditDocument {
  if (!markersOf(doc).length) return doc
  const { markers: _gone, ...without } = doc
  return touch(without as EditDocument, {})
}

/** The marker nearest a time, within `within` seconds. */
export function markerNear(doc: EditDocument, time: number, within = 0.25): Marker | undefined {
  let best: Marker | undefined
  for (const marker of markersOf(doc)) if (Math.abs(marker.at - time) <= within && (!best || Math.abs(marker.at - time) < Math.abs(best.at - time))) best = marker
  return best
}

/** The next marker after a time, or the one before it when `back` is set. */
export function stepMarker(doc: EditDocument, time: number, back = false): Marker | undefined {
  const list = markersOf(doc)
  return back ? [...list].reverse().find(marker => marker.at < time - 0.03) : list.find(marker => marker.at > time + 0.03)
}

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

/** Which snap point, if any, a dragged item's start or end lands on. */
export function snapItem(start: number, length: number, points: readonly number[], threshold: number): { start: number; at: number | null } {
  let best: { start: number; at: number; gap: number } | null = null
  for (const point of points) {
    for (const [value, offset] of [[start, 0], [start + length, length]] as const) {
      const gap = Math.abs(point - value)
      if (gap <= threshold && (!best || gap < best.gap)) best = { start: point - offset, at: point, gap }
    }
  }
  return best ? { start: Math.max(0, round(best.start)), at: best.at } : { start, at: null }
}

/** Removes an item of any kind and closes the gap on its own track. Locks are honoured by the caller. */
export function rippleRemove(doc: EditDocument, id: string): EditDocument {
  const item = doc.items.find(entry => entry.id === id)
  if (!item) return doc
  const gap = item.length
  const items: Item[] = doc.items.filter(entry => entry.id !== id).map(entry => entry.track === item.track && entry.start >= item.start + item.length - 1e-6 ? { ...entry, start: round(entry.start - gap) } : entry)
  return touch(doc, { items })
}
