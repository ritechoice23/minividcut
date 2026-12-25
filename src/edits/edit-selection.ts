import { isClip, timelineToSource, type EditDocument } from '../edit-doc.ts'
import { zoomTimeline, MAX_TIMELINE_ZOOM } from '../timeline.ts'
import type { AssistSelection } from '../EditAssistant'
import type { TimelineView } from '../EditTimeline'

/** How much one press of zoom in or out changes the timeline zoom. */
export const ZOOM_STEP = 1.6

/** A run of words picked on one track's transcript, by index into that track's words. */
export type WordPick = { track: string; anchor: number; focus: number }
type Word = { start: number; end: number; text: string }

/** Items whose placement or look differs between two documents — what a preview changed, for highlighting. */
export function changedItemIds(a: EditDocument, b: EditDocument): Set<string> {
  const out = new Set<string>()
  const inB = new Map(b.items.map(i => [i.id, i]))
  const inA = new Set(a.items.map(i => i.id))
  for (const i of a.items) {
    const j = inB.get(i.id)
    if (!j || JSON.stringify(i) !== JSON.stringify(j)) out.add(i.id)
  }
  for (const i of b.items) if (!inA.has(i.id)) out.add(i.id)
  return out
}

/** The words picked, as the AI sees them: lines of one video's transcript, in that video's own time. */
export function assistSelection(doc: EditDocument | null, picked: WordPick | null, words: readonly Word[]): AssistSelection | null {
  if (!doc || !picked) return null
  const first = words[Math.min(picked.anchor, picked.focus)]
  const last = words[Math.max(picked.anchor, picked.focus)]
  if (!first || !last) return null
  const clips = doc.items.filter(isClip).filter(clip => clip.track === picked.track)
  const from = clips.find(clip => first.start >= clip.start - 1e-6 && first.start < clip.start + clip.length)
  if (!from) return null
  const to = clips.find(clip => clip.media === from.media && last.end > clip.start && last.end <= clip.start + clip.length + 1e-6) ?? from
  return {
    media: from.media,
    range: { start: timelineToSource(from, first.start), end: timelineToSource(to, Math.min(last.end, to.start + to.length)) },
    text: words.slice(Math.min(picked.anchor, picked.focus), Math.max(picked.anchor, picked.focus) + 1).map(word => word.text.trim()).join(' '),
  }
}

/** The stretch of timeline the picked words cover, for the timeline and the transcript to mark. */
export function pickedRangeOf(picked: WordPick | null, words: readonly Word[]) {
  return picked && words[Math.min(picked.anchor, picked.focus)] && words[Math.max(picked.anchor, picked.focus)]
    ? { track: picked.track, start: words[Math.min(picked.anchor, picked.focus)].start, end: words[Math.max(picked.anchor, picked.focus)].end }
    : null
}

/** Picks a word, or with `extend` stretches a pick already on the same track to it. */
export function pickWordAt(current: WordPick | null, track: string, index: number, extend: boolean): WordPick {
  return extend && current && current.track === track ? { track, anchor: current.anchor, focus: index } : { track, anchor: index, focus: index }
}

/** Every item that can be changed: those on a locked track stay out. */
export function everyItem(doc: EditDocument): string[] {
  const locked = new Set(doc.tracks.filter(track => track.locked).map(track => track.id))
  return doc.items.filter(item => !locked.has(item.track)).map(item => item.id)
}

/**
 * The items chosen together after clicking `id`: nothing clears it, `more` (shift) adds to it
 * along with the item selected before, and a plain click on one of several keeps the group.
 */
export function nextMulti(prev: string[], id: string | null, more: boolean, selected: string | null): string[] {
  return !id ? [] : more ? [...new Set([...prev, ...(selected ? [selected] : []), id])] : prev.includes(id) && prev.length > 1 ? prev : [id]
}

/** The view after zooming by `factor` around the playhead; zoomed all the way out it starts at zero. */
export function zoomViewBy(current: TimelineView, factor: number, axis: number, time: number): TimelineView {
  const zoom = Math.min(MAX_TIMELINE_ZOOM, Math.max(1, current.zoom * factor))
  return { zoom, start: zoom === 1 ? 0 : zoomTimeline(axis, zoom, time) }
}
