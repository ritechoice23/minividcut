import { useRef, type PointerEvent } from 'react'
import type { Timed } from '../edit-doc.ts'
import { LEVEL_MAX, levelAt, setLevel, type Level } from '../edit-levels.ts'

/** The line covers this many dB below normal; anything quieter sits on the bottom edge. */
const LOWEST = -40
const heightOf = (db: number) => 100 * (LEVEL_MAX - Math.max(LOWEST, db)) / (LEVEL_MAX - LOWEST)

/**
 * The volume of a sound over time, drawn over its waveform. Double-click the line to add a point,
 * drag a point to move it, double-click a point to remove it.
 */
export function VolumeLine({ item, from, to, onChange }: {
  item: Timed
  /** The part of the item in view, in seconds on the timeline. */
  from: number
  to: number
  onChange: (levels: Level[] | undefined, done: boolean) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  /** The other points, as they were when the drag began. */
  const drag = useRef<{ rest: Level[]; moved: boolean } | null>(null)
  const levels = item.props?.levels ?? []
  const [start, end] = [from - item.start, to - item.start]
  const placeOf = (at: number) => 100 * (at - start) / (end - start)
  const spotOf = (event: { clientX: number; clientY: number }) => {
    const { left, top, width, height } = box.current!.getBoundingClientRect()
    const at = start + (end - start) * Math.min(1, Math.max(0, (event.clientX - left) / Math.max(1, width)))
    const db = LEVEL_MAX - (LEVEL_MAX - LOWEST) * Math.min(1, Math.max(0, (event.clientY - top) / Math.max(1, height)))
    // Normal volume is easy to hit again.
    return { at: Math.min(item.length, Math.max(0, at)), db: Math.abs(db) < 1.5 ? 0 : db }
  }
  const shown = levels.filter(level => level.at > start && level.at < end)
  const line = [{ at: start, db: levelAt(levels, start) }, ...shown, { at: end, db: levelAt(levels, end) }]
  const move = (event: PointerEvent) => {
    if (!drag.current) return
    drag.current.moved = true
    const { at, db } = spotOf(event)
    onChange(setLevel(drag.current.rest, at, db), false)
  }
  const stop = () => { if (drag.current?.moved) onChange(undefined, true); drag.current = null }
  return <div ref={box} className="et-volume" onDoubleClick={event => {
    event.stopPropagation()
    const { at, db } = spotOf(event)
    // The first point leaves the rest of the sound as it is, so it starts between two at the normal level.
    onChange(setLevel(levels.length ? levels : [{ at: 0, db: 0 }, { at: item.length, db: 0 }], at, db), false)
    onChange(undefined, true)
  }}>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline vectorEffect="non-scaling-stroke" points={line.map(level => `${placeOf(level.at)},${heightOf(level.db)}`).join(' ')} />
    </svg>
    {levels.map((level, index) => level.at >= start - 1e-6 && level.at <= end + 1e-6 && <span key={index} className="et-volume-point" style={{ left: `${placeOf(level.at)}%`, top: `${heightOf(level.db)}%` }}
      title={`${level.db > 0 ? '+' : ''}${level.db} dB. Drag to change, double-click to remove`}
      onPointerDown={event => {
        if (event.button !== 0) return
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { rest: levels.filter(other => other !== level), moved: false }
      }}
      onPointerMove={move} onPointerUp={event => { event.stopPropagation(); stop() }} onPointerCancel={stop}
      onDoubleClick={event => {
        event.stopPropagation()
        const rest = levels.filter(other => other !== level)
        onChange(rest.length ? rest : undefined, false)
        onChange(undefined, true)
      }} />)}
  </div>
}
