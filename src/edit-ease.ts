// How a change is paced between two moments: Bézier curves for keyframes, and named paces for moves.

/** A cubic Bézier easing for the stretch from one keyframe to the next: the two inner control points, as in CSS. */
export type Curve = [number, number, number, number]
export const CURVE_PRESETS: Record<string, Curve | undefined> = {
  linear: undefined,
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
  back: [0.34, 1.56, 0.64, 1],
  snap: [0.9, 0, 0.1, 1],
  smooth: [0.16, 1, 0.3, 1],
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
export function parseCurve(raw: unknown): Curve | undefined {
  if (!Array.isArray(raw) || raw.length !== 4 || !raw.every(finite)) return undefined
  const [x1, y1, x2, y2] = raw as number[]
  if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1 || y1 < -2 || y1 > 3 || y2 < -2 || y2 > 3) return undefined
  return [x1, y1, x2, y2]
}
const cubic = (a: number, b: number, s: number) => 3 * a * (1 - s) * (1 - s) * s + 3 * b * (1 - s) * s * s + s * s * s
/** Where along the curve (0 to 1) its time is `t`. */
function along([x1, , x2]: Curve, t: number): number {
  let lo = 0, hi = 1, s = t
  for (let i = 0; i < 24; i++) {
    const x = cubic(x1, x2, s)
    if (Math.abs(x - t) < 1e-6) break
    if (x < t) lo = s; else hi = s
    s = (lo + hi) / 2
  }
  return s
}
/** The eased progress (0 to 1, possibly overshooting) of a Bézier curve at linear progress `t`. */
export function bezierEase(curve: Curve, t: number): number {
  if (t <= 0) return 0
  if (t >= 1) return 1
  return cubic(curve[1], curve[3], along(curve, t))
}
/** The rest of a curve from linear progress `t` on, as a curve of its own; nothing when it cannot be one. */
export function laterCurve(curve: Curve, t: number): Curve | undefined {
  const s = along(curve, t)
  const rest = (a: number, b: number) => {
    // De Casteljau: the control points of the part after `s`, for a curve from 0 to 1.
    const mix = (from: number, to: number) => from + (to - from) * s
    const [ab, b1] = [mix(a, b), mix(b, 1)]
    const inner = mix(ab, b1)
    return [cubic(a, b, s), inner, b1] as const
  }
  const [x0, xa, xb] = rest(curve[0], curve[2])
  const [y0, ya, yb] = rest(curve[1], curve[3])
  if (1 - x0 < 1e-6 || Math.abs(1 - y0) < 1e-6) return undefined
  const unit = (value: number) => Math.min(1, Math.max(0, value))
  return parseCurve([unit((xa - x0) / (1 - x0)), (ya - y0) / (1 - y0), unit((xb - x0) / (1 - x0)), (yb - y0) / (1 - y0)])
}

/** The paces a move can have. The last two are more than one curve can draw. */
export const PACES = [...Object.keys(CURVE_PRESETS), 'bounce', 'spring'] as const
export function pace(name: string, t: number): number {
  // A hair from either end is the end: a steep pace would show the rounding of the clock.
  if (t <= 1e-9) return 0
  if (t >= 1 - 1e-9) return 1
  if (name === 'bounce') {
    const n = 7.5625, d = 2.75
    if (t < 1 / d) return n * t * t
    if (t < 2 / d) return n * (t - 1.5 / d) ** 2 + 0.75
    if (t < 2.5 / d) return n * (t - 2.25 / d) ** 2 + 0.9375
    return n * (t - 2.625 / d) ** 2 + 0.984375
  }
  if (name === 'spring') return 1 - Math.exp(-6 * t) * Math.cos(t * 4.5 * Math.PI)
  const curve = CURVE_PRESETS[name]
  return curve ? bezierEase(curve, t) : t
}
