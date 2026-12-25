// How far into its file an item is at each moment. Every place in Edits that turns time on the timeline
// into time in a file, or back, does it here, so a clip whose speed changes stays right everywhere.
//
// Speed points count from the start of the item, on the timeline. Between two points the speed changes
// evenly; before the first and after the last it holds. With points, the plain `rate` is not used.

export type Speed = { at: number; rate: number }
export const RATE_MIN = 0.25
export const RATE_MAX = 4
export const MAX_SPEEDS = 60
/** How long a change of speed takes when nobody says. */
export const DEFAULT_SPEED_RAMP = 0.5

/** Anything that plays part of a file. */
export type Paced = { start: number; length: number; sourceStart: number; props?: Pace }
type Pace = { rate?: number; speeds?: Speed[] }

const round = (value: number) => Math.round(value * 1000) / 1000
const clamp = (rate: number) => Math.min(RATE_MAX, Math.max(RATE_MIN, rate))

export function parseSpeeds(raw: unknown): Speed[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_SPEEDS) return undefined
  const speeds: Speed[] = []
  for (const entry of raw) {
    const { at, rate } = (entry ?? {}) as Record<string, unknown>
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || typeof rate !== 'number' || !(rate >= RATE_MIN && rate <= RATE_MAX)) return undefined
    speeds.push({ at, rate })
  }
  return speeds.sort((a, b) => a.at - b.at)
}

/** The speed `elapsed` seconds into an item. */
export function rateAt(props: Pace | undefined, elapsed: number): number {
  const speeds = props?.speeds
  if (!speeds?.length) return props?.rate ?? 1
  const next = speeds.findIndex(speed => speed.at > elapsed)
  if (next < 0) return speeds[speeds.length - 1].rate
  if (!next) return speeds[0].rate
  const [a, b] = [speeds[next - 1], speeds[next]]
  return a.rate + (b.rate - a.rate) * (elapsed - a.at) / (b.at - a.at)
}

/** Stretches of even change that cover all of time, each with the speed at both ends. */
function stretches(speeds: readonly Speed[]) {
  const first = speeds[0], last = speeds[speeds.length - 1]
  return [
    { from: -Infinity, to: first.at, a: first.rate, b: first.rate },
    ...speeds.slice(1).map((speed, at) => ({ from: speeds[at].at, to: speed.at, a: speeds[at].rate, b: speed.rate })),
    { from: last.at, to: Infinity, a: last.rate, b: last.rate },
  ]
}

/** Seconds of the file played `elapsed` seconds into an item. Below zero, the seconds before its start. */
export function played(props: Pace | undefined, elapsed: number): number {
  const speeds = props?.speeds
  if (!speeds?.length) return elapsed * (props?.rate ?? 1)
  const [from, to] = elapsed < 0 ? [elapsed, 0] : [0, elapsed]
  let sum = 0
  for (const part of stretches(speeds)) {
    const [start, end] = [Math.max(from, part.from), Math.min(to, part.to)]
    if (end > start) sum += (end - start) * rateAt(props, (start + end) / 2)
  }
  return elapsed < 0 ? -sum : sum
}

/** The other way round: how far into an item `seconds` of its file have been played. */
export function elapsedAt(props: Pace | undefined, seconds: number): number {
  const speeds = props?.speeds
  if (!speeds?.length) return seconds / (props?.rate ?? 1)
  if (seconds < 0) return seconds / rateAt(props, 0)
  let left = seconds
  for (const part of stretches(speeds)) {
    if (part.to <= 0) continue
    const start = Math.max(0, part.from)
    const [rate, end] = [rateAt(props, start), part.b]
    const long = part.to - start
    const holds = long * (rate + end) / 2
    if (left > holds) { left -= holds; continue }
    const slope = Number.isFinite(long) && long > 0 ? (end - rate) / long : 0
    // Solves rate·t + slope·t²/2 = left, in the form that stays exact for a tiny slope.
    return start + 2 * left / (rate + Math.sqrt(Math.max(0, rate * rate + 2 * slope * left)))
  }
  return seconds
}

/** Seconds of its file an item uses. */
export const sourceLength = (item: Paced): number => played(item.props, item.length)
export const sourceEnd = (item: Paced): number => item.sourceStart + sourceLength(item)
/** The moment of the file at a moment of the timeline, for an item that plays forwards. */
export const sourceAt = (item: Paced, time: number): number => item.sourceStart + played(item.props, time - item.start)
/** The moment of the timeline at which an item that plays forwards reaches a moment of its file. */
export const timelineAt = (item: Paced, source: number): number => item.start + elapsedAt(item.props, source - item.sourceStart)
/** The part of its file an item uses. */
export const sourceRange = (item: Paced): { start: number; end: number } => ({ start: item.sourceStart, end: sourceEnd(item) })

/** The points left for the part of an item from `cut` on. */
export const laterSpeeds = (speeds: Speed[], cut: number): Speed[] =>
  [{ at: 0, rate: rateAt({ speeds }, cut) }, ...speeds.filter(speed => speed.at > cut + 1e-6).map(speed => ({ ...speed, at: speed.at - cut }))]
/** The points of an item that now begins `by` seconds earlier. */
export const earlierSpeeds = (speeds: Speed[], by: number): Speed[] => speeds.map(speed => ({ ...speed, at: speed.at + by }))

/**
 * Plays a stretch of an item, given in its own seconds, at another speed. The changes of speed happen just
 * outside the stretch, so all of it plays as asked. The rest keeps the speed it had.
 */
export function bendSpeed(item: Paced, given: { from: number; to: number; rate: number; ramp?: number }): Speed[] {
  const { props, length } = item
  const [from, to] = [Math.max(0, given.from), Math.min(length, given.to)]
  const rate = clamp(given.rate)
  const ramp = Math.max(0, given.ramp ?? DEFAULT_SPEED_RAMP)
  /** Where a change that lasts `ramp` has to begin (or end) in the old item to use up exactly the file in between. */
  const reach = (edge: number, limit: number) => {
    const side = Math.sign(limit - edge)
    let [near, far] = [0, Math.abs(limit - edge)]
    const enough = (away: number) => Math.abs(played(props, edge + side * away) - played(props, edge)) >= ramp * (rate + rateAt(props, edge + side * away)) / 2
    if (!side || ramp <= 0) return edge
    if (!enough(far)) return limit
    for (let step = 0; step < 50; step++) { const middle = (near + far) / 2; if (enough(middle)) far = middle; else near = middle }
    return edge + side * far
  }
  const file = (a: number, b: number) => Math.abs(played(props, b) - played(props, a))
  const [open, close] = [reach(from, 0), reach(to, length)]
  const old = props?.speeds ?? []
  const points: Speed[] = []
  let at = 0
  if (from > 0.001) {
    points.push({ at: 0, rate: rateAt(props, 0) }, ...old.filter(speed => speed.at > 0 && speed.at < open), { at: open, rate: rateAt(props, open) })
    at = open + (open < from ? file(open, from) * 2 / (rateAt(props, open) + rate) : 0)
  }
  points.push({ at, rate })
  at += file(from, to) / rate
  points.push({ at, rate })
  if (to < length - 0.001) {
    at += close > to ? file(to, close) * 2 / (rateAt(props, close) + rate) : 0
    points.push({ at, rate: rateAt(props, close) }, ...old.filter(speed => speed.at > close && speed.at < length).map(speed => ({ ...speed, at: speed.at - close + at })))
    points.push({ at: at + length - close, rate: rateAt(props, length) })
  }
  // A point says nothing when the speed before and after it is the same.
  return points.filter((point, index) => {
    const [before, after] = [points[index - 1], points[index + 1]]
    return !(before && after && before.rate === point.rate && after.rate === point.rate)
  }).map(point => ({ at: Math.max(0, point.at), rate: clamp(point.rate) }))
}

/** For people: the slowest and fastest an item plays. */
export function speedText(props: Pace | undefined): string {
  const rates = props?.speeds?.length ? props.speeds.map(speed => speed.rate) : [props?.rate ?? 1]
  const [low, high] = [Math.min(...rates), Math.max(...rates)].map(rate => Math.round(rate * 100) / 100)
  return low === high ? `${low}x` : `${low}x to ${high}x`
}
export { round as roundTime }
