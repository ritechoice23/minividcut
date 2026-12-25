// Timeline actions shared by the Clips screen's parts: zooming, bringing a time into view, picking
// a clip and closing the clip preview.
import type { Clip } from '../clip.ts'
import { playbackClock } from '../editor-store.ts'
import { MAX_TIMELINE_ZOOM, timelineWindow, zoomTimeline } from '../timeline.ts'
import { timelineScaleNow } from './derived.ts'
import { jumpTime, type Jump } from '../timeline-jump.ts'
import { clipDocument, documentSetters } from './document-store.ts'
import { seek, stopSequence } from './playback-actions.ts'
import { videoElement } from './session-store.ts'
import { playingMoment } from './speech-store.ts'
import { setClipActions, setClipPreview, setTimelineStart, setTimelineZoom, timelinePanned, ui } from './ui-store.ts'

const EDGE = 0.000001

function visibleNow() {
  const scale = timelineScaleNow()
  const { timelineZoom, timelineStart } = ui.getState()
  return { scale, zoom: timelineZoom, visible: timelineWindow(scale.duration, timelineZoom, timelineStart) }
}

/** Whether a source time shows on the timeline as it is scrolled now. */
export function timeInView(sourceTime: number) {
  const { scale, visible } = visibleNow()
  const at = scale.toView(sourceTime)
  return at >= visible.start - EDGE && at <= visible.end + EDGE
}

/** Zooms around the playhead when it shows, otherwise around the middle of the view. */
export function zoomTimelineTo(requested: number) {
  const { scale, zoom: current, visible } = visibleNow()
  const zoom = Math.max(1, Math.min(MAX_TIMELINE_ZOOM, requested))
  if (zoom === current) return
  const now = playbackClock.get()
  const anchor = timeInView(now) ? scale.toView(now) : (visible.start + visible.end) / 2
  setTimelineZoom(zoom)
  setTimelineStart(zoomTimeline(scale.duration, zoom, anchor))
}

/** Scrolls the timeline to a source time if it is off screen, and follows the playhead again. */
export function revealTimelineTime(sourceTime: number) {
  timelinePanned.current = false
  if (timeInView(sourceTime)) return
  const { scale, zoom } = visibleNow()
  setTimelineStart(zoomTimeline(scale.duration, zoom, scale.toView(sourceTime)))
}

/** Moves the playhead to the start, the end, or the nearest frame, clip edge or marker, and scrolls to it. */
export function jumpPlayhead(jump: Jump) {
  const { scale } = visibleNow()
  const { clips, range, marks } = clipDocument.getState()
  const edges = [range, ...clips].flatMap(part => [scale.toView(part.start), scale.toView(part.end)])
  const to = jumpTime(jump, scale.toView(playbackClock.get()), scale.duration, edges, marks.map(mark => scale.toView(mark.at)))
  if (to === null) return
  const source = scale.toSource(to)
  videoElement.current?.pause()
  revealTimelineTime(source)
  seek(source)
}

export function closeClipPreview() {
  setClipPreview(null)
  stopSequence()
}

/** Selects a clip: its range becomes the In and Out, and the playhead moves to its start. */
export function selectClip(clip: Clip) {
  setClipPreview(null)
  playingMoment.current = null
  setClipActions(null)
  videoElement.current?.pause()
  documentSetters.setRange({ start: clip.start, end: clip.end })
  documentSetters.setSelectedId(clip.id)
  documentSetters.setReviewIndex(null)
  revealTimelineTime(clip.start)
  seek(clip.start)
}

/** Panels stay put; closing one returns focus to its rail button. */
export function closePanel(closed: string) {
  requestAnimationFrame(() => document.getElementById(`rail-${closed}`)?.focus())
}
