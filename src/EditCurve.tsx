import { useRef, useState } from 'react'
import { CURVE_PRESETS, bezierEase, type Curve } from './edit-properties'

const W = 150
const H = 120
const PAD = 14
const LOW = -0.5
const HIGH = 1.5
const px = (x: number) => PAD + x * (W - 2 * PAD)
const py = (y: number) => H - PAD - ((y - LOW) / (HIGH - LOW)) * (H - 2 * PAD)
const unx = (value: number) => Math.min(1, Math.max(0, (value - PAD) / (W - 2 * PAD)))
const uny = (value: number) => Math.min(HIGH, Math.max(LOW, LOW + ((H - PAD - value) / (H - 2 * PAD)) * (HIGH - LOW)))

/**
 * Draws the easing between two keyframes and lets the two handles be dragged. Presets set it in one click.
 * `onCommit` gets the finished curve (undefined means a straight line).
 */
export function EditCurve({ curve, onCommit }: { curve?: Curve; onCommit: (curve: Curve | undefined, preset?: string) => void }) {
  const [live, setLive] = useState<Curve | null>(null)
  const dragging = useRef<0 | 1 | null>(null)
  const shown = live ?? curve ?? [0, 0, 1, 1]
  const [x1, y1, x2, y2] = shown
  const move = (event: React.PointerEvent<SVGSVGElement>) => {
    if (dragging.current === null) return
    const box = event.currentTarget.getBoundingClientRect()
    const x = unx(((event.clientX - box.left) / box.width) * W)
    const y = Math.round(uny(((event.clientY - box.top) / box.height) * H) * 100) / 100
    const next: Curve = dragging.current === 0 ? [Math.round(x * 100) / 100, y, x2, y2] : [x1, y1, Math.round(x * 100) / 100, y]
    setLive(next)
  }
  const end = () => {
    if (dragging.current !== null && live) onCommit(live)
    dragging.current = null
    setLive(null)
  }
  const samples = Array.from({ length: 41 }, (_, i) => {
    const t = i / 40
    return `${px(t).toFixed(1)},${py(bezierEase(shown, t)).toFixed(1)}`
  }).join(' ')
  const handle = (index: 0 | 1, x: number, y: number) => (
    <g>
      <line x1={px(index ? 1 : 0)} y1={py(index ? 1 : 0)} x2={px(x)} y2={py(y)} stroke="currentColor" strokeOpacity=".45" />
      <circle cx={px(x)} cy={py(y)} r="6" className="curve-handle" tabIndex={0} role="slider" aria-label={`Curve handle ${index + 1}`} aria-valuenow={Math.round(y * 100)}
        onPointerDown={event => { dragging.current = index; (event.currentTarget.ownerSVGElement as SVGSVGElement).setPointerCapture(event.pointerId); setLive(shown) }} />
    </g>
  )
  return (
    <div className="curve-editor">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="group" aria-label="Easing curve between this keyframe and the next" onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <rect x={px(0)} y={py(1)} width={px(1) - px(0)} height={py(0) - py(1)} fill="none" stroke="currentColor" strokeOpacity=".25" />
        <polyline points={samples} fill="none" stroke="var(--lime, #cefa72)" strokeWidth="2" />
        {handle(0, x1, y1)}
        {handle(1, x2, y2)}
      </svg>
      <div className="curve-presets" role="group" aria-label="Easing presets">
        {Object.entries(CURVE_PRESETS).map(([name, value]) => (
          <button key={name} type="button" className="text-button" aria-pressed={JSON.stringify(value) === JSON.stringify(curve)} onClick={() => onCommit(value, name)}>{name}</button>
        ))}
      </div>
    </div>
  )
}
