import type { EditDocument } from '../edit-doc.ts'
import { TIMELINE_SPOT, type SpotQuestion, type TimelineSpot } from '../media-drag.ts'
import { clock, mediaKindOf } from './edits-format.ts'

/** The lane under a point. The space around the tracks counts as the nearest one, so files need no careful aim. */
function laneAt(point: { x: number; y: number }): HTMLElement | null {
  const under = document.elementFromPoint(point.x, point.y)
  const lane = under?.closest<HTMLElement>('.et-lane[data-track]')
  if (lane) return lane
  const pane = under?.closest('.edit-toolbar') ? null : under?.closest('.edit-bottom')
  if (!pane) return null
  const away = (element: HTMLElement) => { const box = element.getBoundingClientRect(); return Math.max(box.top - point.y, point.y - box.bottom) }
  return [...pane.querySelectorAll<HTMLElement>('.et-lane[data-track]')].reduce<HTMLElement | null>((best, element) => !best || away(element) < away(best) ? element : best, null)
}

/** The track and time under a point, or null when it is not over the timeline. */
export function spotAt(point: { x: number; y: number }): { spot: TimelineSpot; lane: HTMLElement } | null {
  const lane = laneAt(point)
  if (!lane) return null
  const detail: SpotQuestion = { clientX: point.x }
  lane.dispatchEvent(new CustomEvent(TIMELINE_SPOT, { bubbles: true, detail }))
  return detail.spot ? { spot: detail.spot, lane } : null
}

/** Dropped files in name order, "clip 2" before "clip 10", because the system hands them over in any order. */
export const inNameOrder = (paths: readonly string[]) => [...paths].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))

/** What letting go here would do, in words. */
export function dropLabel(paths: readonly string[], doc: Pick<EditDocument, 'tracks' | 'items'> | null, spot: TimelineSpot | null): string {
  const usable = paths.filter(mediaKindOf).length
  if (!usable) return 'Edits can use videos, sounds and pictures'
  const files = usable === 1 ? 'this file' : `${usable} files`
  if (!doc) return `Drop to start an edit with ${files}`
  if (!spot) return doc.items.length ? `Drop to add ${files} to Media` : `Drop to add ${files} to the edit`
  if (doc.tracks.find(track => track.id === spot.track)?.locked) return 'This track is locked'
  return `Drop to place ${files} at ${clock(spot.start)}`
}
