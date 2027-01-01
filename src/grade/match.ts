// Makes footage look like an approved picture, whatever light it was filmed in. What is compared is
// the face: how bright it is in shadow, middle and light, and its color there. The host's own
// approved picture is the target, so a complexion is brought back to itself and never past it.

import { bright, colorOf, type Grade, type Point, type Rgb } from './grade.ts'

/** What was measured of a picture, all from 0 to 1. */
export type Measured = {
  /** The color of the face in shadow, middle and light. Missing when no face was found. */
  skin?: [Rgb, Rgb, Rgb]
  black: number
  white: number
  /** The middle color of what is behind the person. */
  room?: Rgb
}
const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value))
const isRgb = (value: unknown): value is Rgb => Array.isArray(value) && value.length === 3 && value.every(entry => typeof entry === 'number' && entry >= 0 && entry <= 1)
export function readMeasured(raw: unknown): Measured | undefined {
  const { skin, black, white, room } = (raw ?? {}) as Record<string, unknown>
  if (typeof black !== 'number' || typeof white !== 'number' || black < 0 || white > 1 || white - black < 0.05) return undefined
  return { black, white, ...(Array.isArray(skin) && skin.length === 3 && skin.every(isRgb) ? { skin: skin as Measured['skin'] } : {}), ...(isRgb(room) ? { room } : {}) }
}

/** The head of the person in an outline, in pixels: its top, its middle and how wide it is. */
export function headIn(alpha: ArrayLike<number>, width: number, height: number, step = 1, offset = 0): { top: number; middle: number; wide: number } | undefined {
  let top = -1, best = 0, middle = 0, rows = 0
  for (let y = 0; y < height; y += 2) {
    let first = -1, last = -1
    for (let x = 0; x < width; x++) if (alpha[(y * width + x) * step + offset] > 127) { if (first < 0) first = x; last = x }
    if (last - first < width * 0.037) continue
    rows++
    if (top < 0) top = y
    if (last - first > best) { best = last - first; middle = (first + last) / 2 } else if (last - first < best * 0.93) break
  }
  return rows >= 8 && best > width * 0.08 ? { top, middle, wide: best } : undefined
}

/** Measures a picture as four bytes for each pixel. `alpha` is the outline of the person in the same size. */
export function measure(pixels: ArrayLike<number>, width: number, height: number, alpha?: ArrayLike<number>): Measured {
  const of = (at: number): Rgb => [pixels[at * 4] / 255, pixels[at * 4 + 1] / 255, pixels[at * 4 + 2] / 255]
  const all: number[] = [], jump = Math.max(1, Math.floor(width * height / 40_000))
  for (let at = 0; at < width * height; at += jump) all.push(bright(of(at)))
  all.sort((a, b) => a - b)
  const share = (p: number) => all[Math.min(all.length - 1, Math.floor(all.length * p))]
  const found: Measured = { black: share(0.005), white: Math.max(share(0.99), share(0.005) + 0.06) }
  const head = alpha && headIn(alpha, width, height)
  if (!alpha || !head) return found
  const median = (list: Rgb[]): Rgb => [0, 1, 2].map(at => list.map(c => c[at]).sort((a, b) => a - b)[list.length >> 1]) as Rgb
  const face: Rgb[] = [], room: Rgb[] = []
  // From the brow to the chin, which leaves out hair, ears and collar.
  for (let y = Math.floor(head.top + head.wide * 0.38); y < Math.min(height, head.top + head.wide * 0.95); y++) for (let x = Math.floor(head.middle - head.wide * 0.27); x < head.middle + head.wide * 0.27; x++) if (x >= 0 && x < width && alpha[y * width + x] > 200) face.push(of(y * width + x))
  for (let at = 0; at < width * (height >> 1); at += jump) if (alpha[at] < 5) room.push(of(at))
  if (face.length > 50) {
    face.sort((a, b) => bright(a) - bright(b))
    const near = (p: number) => median(face.slice(Math.floor(face.length * (p - 0.04)), Math.max(Math.floor(face.length * (p + 0.04)), Math.floor(face.length * (p - 0.04)) + 1)))
    found.skin = [near(0.2), near(0.5), near(0.85)]
  }
  if (room.length > 50) found.room = median(room)
  return found
}

/** The middle of several measurements, so that one odd moment does not decide. */
export function middleOf(list: readonly Measured[]): Measured {
  const mid = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]
  const rgb = (values: Rgb[]) => [0, 1, 2].map(at => mid(values.map(c => c[at]))) as Rgb
  const faces = list.flatMap(entry => entry.skin ? [entry.skin] : []), rooms = list.flatMap(entry => entry.room ? [entry.room] : [])
  return { black: mid(list.map(entry => entry.black)), white: mid(list.map(entry => entry.white)), ...(faces.length ? { skin: [0, 1, 2].map(at => rgb(faces.map(face => face[at]))) as Measured['skin'] } : {}), ...(rooms.length ? { room: rgb(rooms) } : {}) }
}

/** The most a face is lifted. Past this, noise and blocks come up with it. */
export const MAX_LIFT = 1.6

/** The grade that brings what was filmed to the target. `keep` holds what else the look asks for, such as `calm` or `clean`. */
export function matchGrade(filmed: Measured, target: Measured, keep: Pick<Grade, 'calm' | 'clean' | 'sharpen'> = {}): Grade {
  if (!filmed.skin || !target.skin) {
    // Nobody to go by: only black and white are brought to where the target has them.
    const points: Point[] = [[0, 0], [clamp(filmed.black, 0.01, 0.5), target.black], [clamp(filmed.white, 0.55, 0.99), target.white], [1, 1]]
    return { ...keep, curves: { brightness: points } }
  }
  const before = filmed.skin.map(bright), after = target.skin.map(bright)
  const to = before.map((value, at) => value * clamp(after[at] / Math.max(value, 0.02), 0.6, MAX_LIFT))
  const points: Point[] = [[0, 0]]
  const add = (x: number, y: number) => { const [lastX, lastY] = points.at(-1)!; if (x > lastX + 0.015) points.push([+Math.min(x, 1).toFixed(4), +clamp(y, lastY, 1).toFixed(4)]) }
  add(Math.min(filmed.black, before[0] * 0.4), 0.03)
  add(before[0] * 0.62, to[0] * 0.42)
  before.forEach((value, at) => add(value, to[at]))
  if (filmed.white > before[2] + 0.08) add(filmed.white, Math.max(0.9, to[2] + 0.05))
  if (points.at(-1)![0] < 0.985) points.push([1, Math.max(0.95, points.at(-1)![1])])
  const grade: Grade = { ...keep, curves: { brightness: points } }
  // First how strong all colors are, then what the skin still lacks, in the colors of skin alone: a
  // white shirt and a grey wall would turn blue if the whole picture were balanced by a warm face.
  const aim = target.skin[1], strong = (c: Rgb) => (Math.max(...c) - Math.min(...c)) / Math.max(...c, 0.001), hue = (c: Rgb) => Math.atan2(Math.sqrt(3) * (c[1] - c[2]), 2 * c[0] - c[1] - c[2]) * 180 / Math.PI
  // Light of an odd color tints everything, so it is taken out of everything, but no more than it takes
  // to bring the face near enough for the colors of skin to do the rest.
  const start = colorOf({ curves: grade.curves })(filmed.skin[1]), scale = bright(aim) / Math.max(bright(start), 0.01)
  const off = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180)
  for (let part = 0; part <= 1 && off(hue(colorOf(grade)(filmed.skin[1])), hue(aim)) > 13; part += 0.1) {
    const gain = aim.map((value, at) => clamp(value / scale / Math.max(start[at], 0.02), 0.5, 2) ** part), even = bright(filmed.skin[1]) / bright(filmed.skin[1].map((value, at) => value * gain[at]))
    const [r, g, b] = gain.map(value => +(value * even).toFixed(4))
    grade.mix = [[r, 0, 0], [0, g, 0], [0, 0, b]]
  }
  grade.saturation = Math.round(100 * clamp(strong(aim) / strong(colorOf({ curves: grade.curves, ...(grade.mix ? { mix: grade.mix } : {}) })(filmed.skin[1])), 0.7, 1.15))
  const skin = { h: 0, s: 0, l: 0 }
  for (let round = 0; round < 30; round++) {
    const now = colorOf({ ...grade, calm: 0, bands: { reds: { ...skin, h: 0 }, oranges: skin, yellows: skin } })(filmed.skin[1])
    skin.h = clamp(skin.h + (hue(aim) - hue(now)) * 1.2, -60, 60)
    skin.s = clamp(skin.s + (strong(aim) / Math.max(strong(now), 0.01) - 1) * 50, -60, 60)
    skin.l = clamp(skin.l + (to[1] / Math.max(bright(now), 0.01) - 1) * 50, -25, 25)
  }
  const band = { h: +skin.h.toFixed(1), s: +skin.s.toFixed(1), l: +skin.l.toFixed(1) }
  if (Object.values(band).some(value => Math.abs(value) >= 1)) grade.bands = { reds: { ...band, h: 0 }, oranges: { ...band }, yellows: { ...band } }
  if (grade.saturation === 100) delete grade.saturation
  return grade
}

/** How much of the picture's light a soft light leaves, on average over the upper half, where a room is measured. */
function lightOf({ light }: Pick<Grade, 'light'>, aspect: number) {
  if (!light) return 1
  let sum = 0
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
    const short = Math.min(aspect, 1), dx = ((x + 0.5) / 12 - light.x / 100) * aspect / short, dy = ((y + 0.5) / 24 - light.y / 100) / short
    sum += light.outside + (light.inside - light.outside) * Math.exp(-1.5 * (dx * dx + dy * dy) / (light.size / 100) ** 2)
  }
  return sum / 14_400
}
/** The grade that gives a room the color the approved one has. `aspect` is the width of the frame against its height. */
export function matchRoom(filmed: Measured, target: Measured, keep: Grade = {}, aspect = 9 / 16): Grade {
  if (!filmed.room || !target.room) return keep
  const aim = target.room.map(value => Math.min(0.98, value / lightOf(keep, aspect))) as Rgb, from = filmed.room
  const [a, b] = [bright(from), bright(aim)]
  // The three channels are brought level with each other at the brightness the wall was filmed at.
  const mix = from.map((value, at) => clamp(aim[at] / b * a / Math.max(value, 0.02), 0.4, 2.5))
  const { mix: _mix, curves: _curves, levels: _levels, saturation: _saturation, darkSaturation: _dark, bands: _bands, calm: _calm, table: _table, ...rest } = keep
  const x = clamp(a, 0.05, 0.95), y = clamp(b, 0.03, 0.98)
  return { ...rest, saturation: 60, mix: [[+mix[0].toFixed(4), 0, 0], [0, +mix[1].toFixed(4), 0], [0, 0, +mix[2].toFixed(4)]], curves: { brightness: [[0, 0], [+x.toFixed(4), +y.toFixed(4)], [1, 1]] } }
}
