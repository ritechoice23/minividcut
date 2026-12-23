import { useCallback, useEffect, useRef } from 'react'
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react'
import { panTimeline, timelineTime, ZOOM_STEPS, zoomAround } from '../timeline'

export type WheelView = { duration: number; zoom: number; start: number; span: number }

/**
 * Ctrl or Cmd with the wheel zooms the timeline around the pointer; Shift with the wheel
 * and sideways trackpad swipes pan it. A plain vertical wheel does nothing.
 * `view` must hold the timeline as last drawn.
 */
export function useTimelineWheel(body: RefObject<HTMLDivElement | null>, view: MutableRefObject<WheelView>,
  panned: MutableRefObject<boolean>, setZoom: Dispatch<SetStateAction<number>>, setStart: Dispatch<SetStateAction<number>>) {
  const zoomAccum = useRef(0)
  useEffect(() => {
    const element = body.current
    if (!element) return
    const scrollTimeline = (event: WheelEvent) => {
      if (event.target instanceof Element && event.target.closest('input')) return
      const current = view.current
      if (!element.clientWidth) return
      const zooming = event.ctrlKey || event.metaKey
      // Plain vertical wheel is inert (it used to make the filmstrip dance).
      const horizontal = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)
      if (!zooming && !horizontal) return
      const delta = zooming ? (event.deltaY || event.deltaX)
        : event.shiftKey ? (event.deltaY || event.deltaX) : event.deltaX
      if (!delta) return
      event.preventDefault()
      panned.current = true
      const pixels = event.deltaMode === 1 ? delta * 16 : event.deltaMode === 2 ? delta * element.clientWidth : delta
      if (!zooming) {
        if (current.zoom === 1) return
        setStart(start => panTimeline(current.duration, current.zoom, start, pixels / element.clientWidth))
        return
      }
      zoomAccum.current += -pixels
      if (Math.abs(zoomAccum.current) < 45) return
      const direction = Math.sign(zoomAccum.current)
      zoomAccum.current = 0
      const level = ZOOM_STEPS.findIndex(step => step >= current.zoom - 0.0001)
      const nextLevel = Math.max(0, Math.min(ZOOM_STEPS.length - 1, level + direction))
      const zoom = ZOOM_STEPS[nextLevel]
      if (zoom === current.zoom) return
      const rect = element.getBoundingClientRect()
      const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
      const anchor = timelineTime(current.start, current.span, fraction)
      const start = zoomAround(current.duration, zoom, anchor, fraction)
      // Keep the ref in sync so rapid wheel ticks accumulate instead of
      // each one restarting from the last rendered zoom.
      view.current = { ...current, zoom, start, span: current.duration / zoom }
      setZoom(zoom)
      setStart(start)
    }
    element.addEventListener('wheel', scrollTimeline, { passive: false })
    return () => element.removeEventListener('wheel', scrollTimeline)
  }, [])
  /** Forgets a half-finished wheel zoom, for when the zoom is changed another way. */
  return useCallback(() => { zoomAccum.current = 0 }, [])
}
