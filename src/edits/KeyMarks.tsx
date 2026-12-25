import { useRef, useState } from 'react'
import type { Item } from '../edit-doc.ts'
import { keyTimes, type Keys } from '../edit-keys.ts'
import { shiftKeys } from '../edit-motion.ts'

/** Pixels between two marks, below which only the first is drawn. */
const APART = 7
/**
 * The keyframes of an item on its block. Dragging one moves it to another time, with Alt a copy of it; a click
 * goes there. The panel does the same from the keyboard.
 */
export function KeyMarks({ item, from, to, pixel, on, timeAt, onKeys, onSeek }: {
  item: Item
  /** What of it is in view, in seconds of the edit. */
  from: number; to: number
  /** Seconds in one pixel. */
  pixel: number
  /** Only the marks of a selected item can be held, or moving a block would catch them. */
  on: boolean
  /** The time of a place on the screen, kept to what is near when `snap` is on. */
  timeAt: (x: number, snap: boolean) => number
  onKeys: (keys: Keys, done: boolean) => void
  onSeek: (time: number) => void
}) {
  /** The keyframes as they were when the drag began, so that passing over another one does not take it away. */
  const held = useRef<{ keys: Keys; from: number; x: number; at: number; moved: boolean } | null>(null)
  const [dragged, setDragged] = useState<number | null>(null)
  const keys = item.props?.keys
  if (!keys) return null
  let last = -Infinity
  const marks = keyTimes(keys).filter(at => {
    const time = item.start + at
    if (time < from - 1e-6 || time > to + 1e-6 || (at - last) / pixel < APART) return false
    last = at
    return true
  })
  const place = (at: number) => `${(item.start + at - from) / (to - from) * 100}%`
  return <span className={`et-keys${on ? ' on' : ''}`} aria-hidden="true"
    onPointerMove={event => {
      const drag = held.current
      if (!drag || (!drag.moved && Math.abs(event.clientX - drag.x) < 3)) return
      drag.moved = true
      drag.at = Math.min(item.length, Math.max(0, timeAt(event.clientX, true) - item.start))
      setDragged(drag.at)
      onKeys(shiftKeys({ keys: drag.keys }, drag.from, drag.at, event.altKey).keys!, false)
    }}
    onLostPointerCapture={() => {
      const drag = held.current
      held.current = null
      setDragged(null)
      if (!drag) return
      if (drag.moved) { timeAt(0, false); onKeys(drag.keys, true) }
      onSeek(item.start + drag.at)
    }}>
    {marks.map((at, index) => <b key={index} style={{ left: place(at) }} title={`Keyframe at ${at.toFixed(2)} s. Drag to move it, with Alt to copy it`}
      onPointerDown={event => {
        if (event.button) return
        event.stopPropagation(); event.preventDefault()
        held.current = { keys, from: at, x: event.clientX, at, moved: false }
        // Held by the row, since the mark itself may be drawn anew on the way.
        event.currentTarget.parentElement!.setPointerCapture(event.pointerId)
      }} />)}
    {dragged !== null && <em style={{ left: place(dragged) }}>{dragged.toFixed(2)} s</em>}
  </span>
}
