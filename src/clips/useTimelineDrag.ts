// Pointer work on the timeline: scrubbing, dragging the playhead, clip edges and the track, and seeking from the ruler.
import type { PointerEvent as ReactPointerEvent } from 'react'
import { captionSlice } from '../captions'
import { resizeClipEdge, type Clip, type Range } from '../clip'
import { playbackClock } from '../editor-store'
import { panTimeline, timelineTime } from '../timeline'
import { recordEdit } from './edit-actions'
import { setClips, setRange } from './editor-shared'
import { seek, sequenceNow } from './playback-actions'
import { clipEdgeDrag, playheadOffset, setDragRanges, setGrabbingTimeline, setTimelineStart, timelineDrag, timelinePanned, timelineTrack, trimDrag, useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { selectDuration, useSession, videoElement } from './session-store'
import { useClipDocument } from './document-store'
import { useSelectedLocked } from './derived'

export type TimelineDragContext = {
  compact: boolean
  editBoundary: (side: keyof Range, value: number, original?: Range) => boolean
  joined: Range[]
  pct: (value: number) => number
  snapView: (wanted: number, skip: number | null, bypass: boolean) => number
  timelineDuration: number
  toSource: (time: number) => number
  toView: (time: number) => number
  visibleTime: { start: number; end: number; span: number; maxStart: number; }
}

export function useTimelineDrag(context: TimelineDragContext) {
  const { compact, editBoundary, joined, pct, snapView, timelineDuration, toSource, toView, visibleTime } = context
  const busy = useExportState(selectBusy)
  const duration = useSession(selectDuration)
  const loading = useSession(state => state.loading)
  const range = useClipDocument(state => state.range)
  const selectedLocked = useSelectedLocked()
  const source = useSession(state => state.source)
  const timelineZoom = useUi(state => state.timelineZoom)
  const video = videoElement
  const track = timelineTrack
  const startClipEdgeDrag = (event: ReactPointerEvent, clip: Clip, side: 'start' | 'end') => {
    if (!source || loading || selectedLocked || busy || event.button !== 0 || !track.current) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    video.current?.pause()
    const rect = track.current.getBoundingClientRect()
    const pointer = timelineTime(visibleTime.start, visibleTime.span, (event.clientX - rect.left) / rect.width)
    if (compact) setDragRanges(joined)
    clipEdgeDrag.current = { clip, side, axisPointer: pointer, value: toView(clip[side]), recorded: false }
    seek(clip[side])
  }

  const moveClipEdgeDrag = (event: ReactPointerEvent) => {
    const drag = clipEdgeDrag.current
    if (!drag || busy || !track.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    const rect = track.current.getBoundingClientRect()
    const pointer = timelineTime(visibleTime.start, visibleTime.span, (event.clientX - rect.left) / rect.width)
    const raw = toSource(snapView(drag.value + pointer - drag.axisPointer, drag.clip.id, event.altKey))
    const value = Math.max(0, Math.min(duration, raw))
    const next = resizeClipEdge(drag.clip, drag.side, value, duration)
    if (!next) return
    if (!drag.recorded) {
      recordEdit()
      drag.recorded = true
    }
    const updated = { ...next, captions: captionSlice(next.captions, next) }
    setClips(items => items.map(clip => clip.id === next.id ? updated : clip))
    setRange({ start: next.start, end: next.end })
    seek(value)
  }

  const scrub = (event: ReactPointerEvent, edge?: keyof Range, offset = 0) => {
    if (!track.current || !source || loading || (edge && selectedLocked)) return
    const rect = track.current.getBoundingClientRect()
    const pointer = timelineTime(visibleTime.start, visibleTime.span, (event.clientX - rect.left - offset) / rect.width)
    const drag = edge ? trimDrag.current : null
    const wanted = pointer - (drag?.offset ?? 0)
    const raw = toSource(edge && drag ? snapView(wanted, null, event.altKey) : wanted)
    const time = Math.max(0, Math.min(duration, raw))
    if (edge && drag) editBoundary(edge, time, drag.range)
    seek(time)
  }

  const startScrub = (event: ReactPointerEvent, edge?: keyof Range) => {
    if (!source || !track.current || loading || (edge && selectedLocked) || event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    video.current?.pause()
    timelinePanned.current = true
    if (edge) {
      const rect = track.current.getBoundingClientRect()
      const pointer = timelineTime(visibleTime.start, visibleTime.span, (event.clientX - rect.left) / rect.width)
      trimDrag.current = { range, offset: pointer - toView(range[edge]) }
      seek(range[edge])
    } else scrub(event)
  }

  const startPlayheadDrag = (event: ReactPointerEvent) => {
    if (!track.current || loading || event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    video.current?.pause()
    if (sequenceNow().path) sequenceNow().player.current.pause()
    timelinePanned.current = true
    const rect = track.current.getBoundingClientRect()
    playheadOffset.current = event.clientX - rect.left - pct(playbackClock.get()) * rect.width / 100
  }

  const startTrackDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (timelineZoom === 1) {
      startScrub(event)
      return
    }
    if (!source || loading || event.button !== 0) return
    timelineDrag.current = { x: event.clientX, start: visibleTime.start, width: event.currentTarget.clientWidth, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const moveTrackDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const drag = timelineDrag.current
    if (!drag) {
      scrub(event)
      return
    }
    const delta = drag.x - event.clientX
    if (!drag.moved && Math.abs(delta) < (event.pointerType === 'mouse' ? 5 : 10)) return
    drag.moved = true
    setGrabbingTimeline(true)
    timelinePanned.current = true
    setTimelineStart(panTimeline(timelineDuration, timelineZoom, drag.start, delta / drag.width))
  }

  const finishTrackDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = timelineDrag.current
    if (drag && !drag.moved && event.currentTarget.hasPointerCapture(event.pointerId)) {
      video.current?.pause()
      const rect = event.currentTarget.getBoundingClientRect()
      seek(toSource(timelineTime(drag.start, visibleTime.span, (drag.x - rect.left) / rect.width)))
    }
  }

  const seekFromRuler = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!source || loading || event.button !== 0) return
    video.current?.pause()
    scrub(event)
  }
  return {
    startClipEdgeDrag, moveClipEdgeDrag, scrub, startScrub, startPlayheadDrag, startTrackDrag, moveTrackDrag,
    finishTrackDrag, seekFromRuler,
  }
}
