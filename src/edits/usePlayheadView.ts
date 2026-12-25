import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import type { Item } from '../edit-doc.ts'
import type { TimelineView } from '../EditTimeline'
import { timelineWindow, zoomTimeline } from '../timeline.ts'

/** A zoomed timeline follows the playhead while playing, and scrolls to it when a key or button moves it out of sight. */
export function useFollowPlayhead(playing: boolean, time: number, view: TimelineView, axis: number, setView: Dispatch<SetStateAction<TimelineView>>) {
  useEffect(() => {
    if (!playing || view.zoom <= 1) return
    const span = axis / view.zoom
    if (time < view.start || time > view.start + span * 0.92) setView(current => ({ zoom: current.zoom, start: Math.max(0, Math.min(axis - span, time - span * 0.1)) }))
  }, [playing, time, view, axis])
  // Only a move of the playhead scrolls here, so the timeline can still be scrolled away from it.
  useEffect(() => {
    if (playing) return
    setView(current => {
      const shown = timelineWindow(axis, current.zoom, current.start)
      return current.zoom <= 1 || (time >= shown.start && time <= shown.end) ? current : { zoom: current.zoom, start: zoomTimeline(axis, current.zoom, time) }
    })
  }, [time])
}

/** An item to bring the playhead to once playback has adopted the new duration, including drops past the old end. */
export function useReveal(item: Item | undefined, seek: (time: number) => void) {
  const reveal = useRef<string | null>(null)
  useEffect(() => {
    if (!item || reveal.current !== item.id) return
    reveal.current = null
    seek(item.start + (item.kind === 'text' ? Math.min(.36, item.length / 2) : 0))
  }, [item, seek])
  return reveal
}

/** Lets go of picked words when the words of their track change, because their places then mean other words. */
export function useStalePick(words: readonly { text: string; start: number }[], track: string, clear: (none: null) => void) {
  const last = useRef({ words, track })
  useEffect(() => {
    const before = last.current
    last.current = { words, track }
    if (before.track === track && before.words !== words && (before.words.length !== words.length
      || words.some((word, at) => word.text !== before.words[at].text || Math.abs(word.start - before.words[at].start) > 1e-6))) clear(null)
  }, [words, track, clear])
}
