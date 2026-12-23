// What the timeline shows right now: the visible window, where things sit on it, markers, snapping,
// the filmstrip and sound picture, and which row each clip label takes.
import { useEffect, useMemo, useRef } from 'react'
import { clipSegments } from '../clip'
import { useEditor } from '../editor-store'
import { labelRows, snapTime, timelineFrames, timelineOverlaps, timelineWindow } from '../timeline'
import { useTimelineScale } from './derived'
import { clipDocument, useClipDocument } from './document-store'
import { followPlayhead } from './playback-actions'
import { selectDuration, useSession } from './session-store'
import { scrollEcho, setSnapAt, timelinePanned, timelineScroll, timelineTrack, useUi } from './ui-store'
import { useFilmstrip, useSoundPeaks } from './useTimelinePictures'

/**
 * Where things sit on the timeline right now: the visible window, positions as percentages, which markers show,
 * and snapping a dragged edge. No effects, so any hook or component can call it.
 */
export function useTimelineWindow() {
  const range = useClipDocument(state => state.range)
  const timelineZoom = useUi(state => state.timelineZoom)
  const timelineStart = useUi(state => state.timelineStart)
  const { joined, compact, toView, duration: timelineDuration } = useTimelineScale()
  const viewRange = { start: toView(range.start), end: toView(range.end) }
  const visibleTime = timelineWindow(timelineDuration, timelineZoom, timelineStart)
  const pct = (value: number) => visibleTime.span
    ? Math.max(0, Math.min(100, 100 * (toView(value) - visibleTime.start) / visibleTime.span)) : 0
  // Markers on the source video. One that falls in footage cut out of the joined timeline stays saved and shows again if the footage returns.
  const markShown = (at: number) => !compact || joined.some(part => at >= part.start - 1e-6 && at <= part.end + 1e-6)
  const markOnScreen = (at: number) => {
    if (!markShown(at)) return false
    const view = toView(at)
    return view >= visibleTime.start - 1e-6 && view <= visibleTime.start + visibleTime.span + 1e-6
  }
  const inView = (value: number) => toView(value) >= visibleTime.start - 0.000001 && toView(value) <= visibleTime.end + 0.000001
  /**
   * Pulls a dragged edge onto a nearby marker or the edge of another clip, in timeline seconds.
   * The playhead is left out: it follows the edge while dragging, so it would hold the edge in place.
   * Holding Alt switches snapping off.
   */
  const snapView = (wanted: number, skip: number | null, bypass: boolean) => {
    const width = timelineTrack.current?.getBoundingClientRect().width
    if (bypass || !width) { setSnapAt(null); return wanted }
    const { marks, clips } = clipDocument.getState()
    const points = [...marks.filter(mark => markShown(mark.at)).map(mark => mark.at), ...clips.filter(clip => clip.id !== skip).flatMap(clip => [clip.start, clip.end])].map(toView)
    const snapped = snapTime(wanted, points, 7 / width * visibleTime.span)
    setSnapAt(snapped !== wanted ? snapped : null)
    return snapped
  }
  return { viewRange, visibleTime, pct, markShown, markOnScreen, inView, snapView }
}

/**
 * The timeline's pictures and the effects that keep it in step: the filmstrip, the sound picture, label rows,
 * scrolling to the visible window, following the playhead and clearing the snap line. Called once, by the
 * Clips screen.
 */
export function useTimelineView() {
  const clips = useClipDocument(state => state.clips)
  const playing = useUi(state => state.playing)
  const timelineZoom = useUi(state => state.timelineZoom)
  const sequencePlaying = useEditor(state => state.sequencePlaying)
  const source = useSession(state => state.source)
  const duration = useSession(selectDuration)
  const { compact, toSource, duration: timelineDuration } = useTimelineScale()
  const timelineWindowView = useTimelineWindow()
  const { visibleTime } = timelineWindowView
  const wheelView = useRef({ duration: 0, zoom: 1, start: 0, span: 0 })
  wheelView.current = { duration: timelineDuration, zoom: timelineZoom, start: visibleTime.start, span: visibleTime.span }
  const snapAt = useUi(state => state.snapAt)
  useEffect(() => {
    if (snapAt === null) return
    const clear = () => setSnapAt(null)
    window.addEventListener('pointerup', clear)
    window.addEventListener('pointercancel', clear)
    return () => { window.removeEventListener('pointerup', clear); window.removeEventListener('pointercancel', clear) }
  }, [snapAt === null])
  const sourcePath = source?.path
  const soundPeaks = useSoundPeaks(sourcePath, duration)
  const timelinePeaks = useMemo(() => compact && soundPeaks.length
    ? soundPeaks.map((_, i) => soundPeaks[Math.min(soundPeaks.length - 1,
      Math.floor(toSource((i + 0.5) * timelineDuration / soundPeaks.length) / duration * soundPeaks.length))])
    : soundPeaks, [compact, soundPeaks, duration, timelineDuration, toSource])
  const filmTiles = timelineFrames(timelineDuration, timelineZoom, visibleTime.start)
    .map(tile => ({ ...tile, time: toSource(tile.time) })).filter(tile => tile.time <= duration)
  const overviewTiles = timelineFrames(duration, 1, 0)
  const tileTimes = filmTiles.map(tile => tile.time).join(',')
  const overlaps = useMemo(() => timelineOverlaps(clips.flatMap(clipSegments)), [clips])
  // Overlapping clips get their own label row so a short clip inside a long one stays visible and clickable.
  const labelRowOf = useMemo(() => labelRows(clips), [clips])
  const labelRowCount = Math.max(1, ...Array.from(labelRowOf.values(), row => row + 1))
  const { frames, clear: clearFilmstrip } = useFilmstrip(source, tileTimes, playing && timelineZoom > 1)
  useEffect(() => {
    const bar = timelineScroll.current
    if (!bar || !visibleTime.maxStart) return
    const left = (bar.scrollWidth - bar.clientWidth) * visibleTime.start / visibleTime.maxStart
    if (Math.abs(bar.scrollLeft - left) > 1) {
      bar.scrollLeft = left
      scrollEcho.current = bar.scrollLeft
    }
  },[visibleTime.start, visibleTime.maxStart, timelineZoom])
  // The full-clip preview plays through its own player, so follow its mapped source time too.
  useEffect(() => {
    if (!sequencePlaying) return
    timelinePanned.current = false
    return useEditor.subscribe((state, previous) => {
      if (state.previewSourceTime !== previous.previewSourceTime) followPlayhead(state.previewSourceTime, true)
    })
  }, [sequencePlaying, followPlayhead])
  // Pressing play resumes following, even after the timeline was panned by hand.
  useEffect(() => { if (playing) timelinePanned.current = false }, [playing])
  return {
    ...timelineWindowView, wheelView, soundPeaks, timelinePeaks, filmTiles, overviewTiles, overlaps, labelRowOf,
    labelRowCount, frames, clearFilmstrip,
  }
}
