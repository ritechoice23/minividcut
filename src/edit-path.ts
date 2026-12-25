// A curved way through the frame. The points are percent of the frame from its middle, like a position,
// and the item passes through each of them.

import { PACES, pace } from './edit-ease.ts'

export type Path = {
  points: [number, number][]
  /** When it sets off, in seconds from the start of the item. Below 0 after its beginning was cut away. */
  start: number
  length: number
  pace: string
  /** Turns the item to face where it is going. */
  turn?: boolean
}
export const MAX_POINTS = 20
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function parsePath(raw: unknown): Path | undefined {
  const { points, start, length, pace: speed, turn } = (raw ?? {}) as Record<string, unknown>
  if (!Array.isArray(points) || points.length < 2 || points.length > MAX_POINTS || !points.every(point => Array.isArray(point) && point.length === 2 && point.every(value => finite(value) && Math.abs(value) <= 200))) return undefined
  if (!finite(start) || Math.abs(start) > 86400 || !finite(length) || length < 0.02 || length > 86400 || !(PACES as readonly unknown[]).includes(speed)) return undefined
  return { points: points.map(([x, y]) => [x, y]), start, length, pace: speed as string, ...(turn === true ? { turn } : {}) }
}

/** Straight pieces from one point to the next. */
export const PATH_STEPS = 24
const STEPS = PATH_STEPS
type Line = { x: number; y: number; far: number }[]
const known = new WeakMap<Path['points'], Map<number, Line>>()
/** The curve as short straight pieces, each with how far along it is. `aspect` is the width of the frame over its height. */
export function pathLine(points: Path['points'], aspect: number): Line {
  const kept = known.get(points)?.get(aspect)
  if (kept) return kept
  const at = (index: number) => points[Math.min(points.length - 1, Math.max(0, index))]
  const line: Line = [{ x: points[0][0], y: points[0][1], far: 0 }]
  for (let part = 0; part < points.length - 1; part++) {
    const [a, b, c, d] = [at(part - 1), at(part), at(part + 1), at(part + 2)]
    for (let step = 1; step <= STEPS; step++) {
      const t = step / STEPS
      const on = (n: 0 | 1) => 0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t ** 3)
      const [x, y, last] = [on(0), on(1), line[line.length - 1]]
      line.push({ x, y, far: last.far + Math.hypot((x - last.x) * aspect, y - last.y) })
    }
  }
  if (!known.has(points)) known.set(points, new Map())
  known.get(points)!.set(aspect, line)
  return line
}

/** Where the item is at a moment, going at an even speed whatever the distance between the points, and which way it faces in degrees. */
export function pathAt(path: Path, at: number, aspect: number): { x: number; y: number; angle: number } {
  const line = pathLine(path.points, aspect)
  // A springy pace goes past the ends, along the direction the curve has there.
  const far = pace(path.pace, (at - path.start) / path.length) * line[line.length - 1].far
  const found = line.findIndex(point => point.far >= far)
  const next = Math.max(1, found < 0 ? line.length - 1 : found)
  const [a, b] = [line[next - 1], line[next]]
  const t = b.far > a.far ? (far - a.far) / (b.far - a.far) : 1
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.y - a.y, (b.x - a.x) * aspect) * 180 / Math.PI }
}

/** A gentle arc that ends where something is, to begin with. */
export const newPath = (x: number, y: number, length: number): Path => {
  const side = x > 0 ? 1 : -1
  const near = (value: number) => Math.max(-100, Math.min(100, value))
  return { points: [[near(x + side * 50), y], [near(x + side * 25), near(y - 20)], [x, y]], start: 0, length: Math.max(0.1, Math.round(Math.min(length, 2) * 100) / 100), pace: 'ease-in-out' }
}
export const movePath = (path: Path, x: number, y: number): Path => ({ ...path, points: path.points.map(([px, py]) => [Math.max(-200, Math.min(200, px + x)), Math.max(-200, Math.min(200, py + y))]) })
