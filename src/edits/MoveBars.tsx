import { useRef } from 'react'
import type { Item } from '../edit-doc.ts'
import { arrivalOf, partCount } from '../edit-motion.ts'
import { moveTimes } from '../edit-moves.ts'

/** How long an item takes to arrive and to leave, on its block, to be dragged longer or shorter. */
export function MoveBars({ item, from, to, timeAt, onChange }: {
  item: Item
  /** What of it is in view, in seconds of the edit. */
  from: number; to: number
  timeAt: (x: number) => number
  onChange: (phase: 'in' | 'out', length: number, done: boolean) => void
}) {
  const held = useRef(false)
  const arrive = arrivalOf(item.props), out = item.props?.moves?.out
  if (!arrive && !out) return null
  const times = moveTimes({ ...(arrive ? { in: arrive } : {}), ...(out ? { out } : {}) }, item.length, partCount(item))
  const place = (at: number) => (item.start + at - from) / (to - from) * 100
  const bar = (phase: 'in' | 'out') => {
    const { start, length } = times[phase]
    const [left, right] = [Math.max(0, place(start)), Math.min(100, place(start + length))]
    const edge = phase === 'in' ? place(start + length) : place(start)
    return <span key={phase} className={`et-move ${phase}`} aria-hidden="true">
      {right > left && <i style={{ left: `${left}%`, width: `${right - left}%` }} />}
      {edge >= 0 && edge <= 100 && <b style={{ left: `${edge}%` }} title={phase === 'in' ? 'How long it takes to arrive' : 'How long it takes to leave'}
        onPointerDown={event => { if (event.button) return; event.stopPropagation(); event.preventDefault(); held.current = true; event.currentTarget.setPointerCapture(event.pointerId) }}
        onPointerMove={event => { if (!held.current) return; const at = timeAt(event.clientX) - item.start; onChange(phase, phase === 'in' ? at - start : start + length - at, false) }}
        onPointerUp={event => event.stopPropagation()}
        onLostPointerCapture={() => { held.current = false; onChange(phase, 0, true) }} />}
    </span>
  }
  return <>{arrive && bar('in')}{out && bar('out')}</>
}
