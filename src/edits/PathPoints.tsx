import { useRef } from 'react'
import { MAX_POINTS, PATH_STEPS, pathLine, type Path } from '../edit-path.ts'

const inside = (value: number) => Math.max(-150, Math.min(150, Math.round(value * 10) / 10))
/** The path of an item over the preview: a point to drag for each it passes through, and a smaller one between two that adds a bend. */
export function PathPoints({ path, aspect, onChange }: { path: Path; aspect: number; onChange: (path: Path | undefined, done: boolean) => void }) {
  const held = useRef<{ index: number; points: Path['points'] } | null>(null)
  /** The point pressed last and when: the layer holds the pointer, so a point never hears of a double click. */
  const pressed = useRef({ index: -1, at: 0 })
  const line = pathLine(path.points, aspect)
  const at = (x: number, y: number) => ({ left: `${Math.max(0, Math.min(100, 50 + x))}%`, top: `${Math.max(0, Math.min(100, 50 + y))}%` })
  const put = (points: Path['points'], index: number, x: number, y: number) => onChange({ ...path, points: points.map((point, n) => n === index ? [inside(x), inside(y)] : point) }, false)
  const hold = (event: React.PointerEvent<HTMLElement>, index: number, points: Path['points']) => {
    if (event.button) return
    event.stopPropagation()
    held.current = { index, points }
    // Held by the layer, since a new point is drawn anew on the way.
    event.currentTarget.parentElement!.setPointerCapture(event.pointerId)
  }
  const remove = (index: number) => { if (path.points.length > 2) { onChange({ ...path, points: path.points.filter((_, n) => n !== index) }, false); onChange(undefined, true) } }
  return <div className="path-points"
    onPointerMove={event => {
      if (!held.current) return
      const box = event.currentTarget.getBoundingClientRect()
      put(held.current.points, held.current.index, (event.clientX - box.left) / box.width * 100 - 50, (event.clientY - box.top) / box.height * 100 - 50)
    }}
    onLostPointerCapture={() => { if (held.current) { held.current = null; onChange(undefined, true) } }}>
    <svg viewBox="-50 -50 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points={line.map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')} /></svg>
    {path.points.length < MAX_POINTS && path.points.slice(1).map((_, index) => {
      const { x, y } = line[index * PATH_STEPS + PATH_STEPS / 2]
      return <i key={index} title="Drag to bend the path here" style={at(x, y)}
        onPointerDown={event => hold(event, index + 1, [...path.points.slice(0, index + 1), [inside(x), inside(y)], ...path.points.slice(index + 1)])} />
    })}
    {path.points.map(([x, y], index) => <button key={index} type="button" aria-label={`Path point ${index + 1} of ${path.points.length}`}
      title={`${index ? index === path.points.length - 1 ? 'End' : `Point ${index + 1}` : 'Start'}${path.points.length > 2 ? '. Double click or Delete removes it' : ''}`}
      // A point out of the frame stays in reach at its edge.
      style={at(x, y)}
      onPointerDown={event => {
        const twice = pressed.current.index === index && event.timeStamp - pressed.current.at < 400
        pressed.current = twice ? { index: -1, at: 0 } : { index, at: event.timeStamp }
        if (twice && path.points.length > 2) { event.stopPropagation(); remove(index) } else hold(event, index, path.points)
      }}
      onKeyDown={event => {
        if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); remove(index); return }
        const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key] ?? [0, 0]
        if (!dx && !dy) return
        event.preventDefault(); event.stopPropagation()
        put(path.points, index, x + dx * (event.shiftKey ? 10 : 1), y + dy * (event.shiftKey ? 10 : 1))
      }} />)}
  </div>
}
