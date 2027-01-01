// Color grading: a list of plain settings that together say what every color of a picture becomes.
// They are worked out once into a table of colors, which the graphics card looks up for each pixel,
// so a new control costs nothing while a video plays. The stages that need the pixels around a
// pixel, or its place in the picture, are `clean`, `sharpen` and `light`, and are drawn by render.ts.

import { readTableUse, tableColor, type TableUse } from './table.ts'

export type Rgb = [number, number, number]
export type Point = [number, number]
/** What is changed about one family of colors: its hue, how strong and how bright it is. */
export type Band = { h: number; s: number; l: number }
export type Light = { x: number; y: number; size: number; inside: number; outside: number }

/** Least, most and what it is when it was never set. */
export const GRADE_NUMBERS = {
  /** In stops: 1 is twice the light. */
  exposure: [-3, 3, 0],
  temperature: [-100, 100, 0], tint: [-100, 100, 0],
  contrast: [-100, 100, 0], highlights: [-100, 100, 0], shadows: [-100, 100, 0], whites: [-100, 100, 0], blacks: [-100, 100, 0],
  /** In percent of the color that is there. */
  saturation: [0, 200, 100],
  /** How much of that is left in the darkest parts. */
  darkSaturation: [0, 200, 100],
  /** Adds color where there is little, and leaves skin and strong colors alone. */
  vibrance: [-100, 100, 0],
  /** Eases what is brighter than white back in, as film does, in place of cutting it off. */
  rolloff: [0, 100, 0],
  /** Takes color out of dark things that are not skin: clothes and equipment. */
  calm: [0, 100, 0],
  /** Takes the grain out of even areas and leaves edges. */
  clean: [0, 100, 0],
  sharpen: [0, 100, 0],
  amount: [0, 100, 100],
} as const
export type GradeNumber = keyof typeof GRADE_NUMBERS
export const BANDS = ['reds', 'oranges', 'yellows', 'greens', 'aquas', 'blues', 'purples', 'pinks'] as const
export type BandName = (typeof BANDS)[number]
const BAND_AT: Record<BandName, number> = { reds: 0, oranges: 30, yellows: 58, greens: 120, aquas: 180, blues: 225, purples: 270, pinks: 320 }
export const CURVES = ['curve', 'brightness', 'red', 'green', 'blue'] as const
export type CurveName = (typeof CURVES)[number]
export type Grade = Partial<Record<GradeNumber, number>> & {
  /** What black and white of the picture measure, for each color, from 0 to 1. */
  levels?: { from: Rgb; to: Rgb }
  /** How much of red, green and blue goes into each of the three. */
  mix?: [Rgb, Rgb, Rgb]
  /** `curve` bends all three colors, `brightness` only how bright it is, and the rest one color each. */
  curves?: Partial<Record<CurveName, Point[]>>
  bands?: Partial<Record<BandName, Band>>
  /** A soft light on the picture: bright inside, darker outside. */
  light?: Light
  /** A ready-made color file. */
  table?: TableUse
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const clamp = (value: number, least = 0, most = 1) => Math.min(most, Math.max(least, value))
const smooth = (from: number, to: number, value: number) => { const t = clamp((value - from) / (to - from)); return t * t * (3 - 2 * t) }
/** How bright a color looks, by the weights of the picture's own space. */
export const bright = (c: readonly number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]

const isRgb = (value: unknown, least: number, most: number): value is Rgb => Array.isArray(value) && value.length === 3 && value.every(entry => finite(entry) && entry >= least && entry <= most)
export const MAX_POINTS = 16
const isCurve = (value: unknown): value is Point[] => Array.isArray(value) && value.length >= 2 && value.length <= MAX_POINTS
  && value.every((point, at) => Array.isArray(point) && point.length === 2 && point.every(entry => finite(entry) && entry >= 0 && entry <= 1) && (!at || point[0] > value[at - 1][0]))

/** Reads a saved grade. `left` is called for each part that cannot be used. Nothing comes back when nothing is changed. */
export function readGrade(raw: unknown, left: () => void = () => {}): Grade | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const grade: Grade = {}
  for (const [key, value] of Object.entries(raw)) {
    const r = value as Record<string, unknown> | null
    if (Object.hasOwn(GRADE_NUMBERS, key)) {
      const [least, most, normal] = GRADE_NUMBERS[key as GradeNumber]
      if (!finite(value) || value < least || value > most) left(); else if (value !== normal) grade[key as GradeNumber] = value
    } else if (key === 'levels' && r && isRgb(r.from, 0, 1) && isRgb(r.to, 0, 1) && r.from.every((low, at) => (r.to as Rgb)[at] - low >= 0.05)) grade.levels = { from: [...r.from], to: [...r.to] }
    else if (key === 'mix' && Array.isArray(value) && value.length === 3 && value.every(row => isRgb(row, -3, 3))) grade.mix = value.map(row => [...row]) as Grade['mix']
    else if (key === 'curves' && r) {
      for (const [name, points] of Object.entries(r)) if ((CURVES as readonly string[]).includes(name) && isCurve(points)) (grade.curves ??= {})[name as CurveName] = points.map(point => [...point] as Point); else left()
    } else if (key === 'bands' && r) {
      for (const [name, band] of Object.entries(r)) {
        const { h, s, l } = (band ?? {}) as Record<string, unknown>
        if ((BANDS as readonly string[]).includes(name) && [h, s, l].every(entry => finite(entry) && Math.abs(entry) <= 100)) { if (h || s || l) (grade.bands ??= {})[name as BandName] = { h, s, l } as Band } else left()
      }
    } else if (key === 'light' && r && [r.x, r.y].every(entry => finite(entry) && entry >= -50 && entry <= 150) && finite(r.size) && r.size >= 10 && r.size <= 300 && [r.inside, r.outside].every(entry => finite(entry) && entry >= 0 && entry <= 200)) {
      grade.light = { x: r.x, y: r.y, size: r.size, inside: r.inside, outside: r.outside } as Light
    } else if (key === 'table' && readTableUse(value)) grade.table = readTableUse(value)
    else left()
  }
  return Object.keys(grade).some(key => key !== 'amount') ? grade : undefined
}

/** A smooth curve through points that never swings past them, as a table of 1024 steps. */
export function curveTable(points: readonly Point[]): Float32Array {
  const n = points.length, slope = points.slice(1).map(([x, y], at) => (y - points[at][1]) / (x - points[at][0]))
  const turn = points.map((_, at) => {
    if (!at) return slope[0]
    if (at === n - 1) return slope[n - 2]
    const [a, b] = [slope[at - 1], slope[at]]
    if (a * b <= 0) return 0
    const [left, right] = [points[at][0] - points[at - 1][0], points[at + 1][0] - points[at][0]]
    return (left + right) * 3 / ((2 * right + left) / a + (right + 2 * left) / b)
  })
  let part = 0
  return Float32Array.from({ length: 1024 }, (_, step) => {
    const x = step / 1023
    if (x <= points[0][0]) return points[0][1]
    if (x >= points[n - 1][0]) return points[n - 1][1]
    while (x > points[part + 1][0]) part++
    const [[x0, y0], [x1, y1]] = [points[part], points[part + 1]], wide = x1 - x0, t = (x - x0) / wide
    return (2 * t ** 3 - 3 * t ** 2 + 1) * y0 + (t ** 3 - 2 * t ** 2 + t) * wide * turn[part] + (3 * t ** 2 - 2 * t ** 3) * y1 + (t ** 3 - t ** 2) * wide * turn[part + 1]
  })
}
const look = (table: Float32Array, x: number) => {
  const at = clamp(x) * 1023, low = Math.floor(at), high = Math.min(1023, low + 1)
  return table[low] + (table[high] - table[low]) * (at - low)
}

/** The brightness curve that the tone sliders make together. */
function toneOf(g: Grade) {
  const at = (name: 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks') => (g[name] ?? 0) / 100
  if (!at('contrast') && !at('highlights') && !at('shadows') && !at('whites') && !at('blacks')) return undefined
  return Float32Array.from({ length: 1024 }, (_, step) => {
    let x = step / 1023
    const c = at('contrast')
    // An S through the middle that leaves black and white where they are.
    if (c) x = c > 0 ? x + c * 0.9 * (x - 0.5) * 4 * x * (1 - x) * 0.8 : x + c * 0.7 * (x - 0.45) * (1 - Math.abs(2 * x - 1) ** 3 * 0.5)
    x += at('highlights') * 0.22 * smooth(0.35, 0.8, x) * (1 - smooth(0.85, 1.02, x) * 0.7)
    x += at('shadows') * 0.22 * (1 - smooth(0.15, 0.6, x)) * smooth(-0.02, 0.18, x)
    x += at('whites') * 0.16 * smooth(0.55, 1, x)
    x += at('blacks') * 0.12 * (1 - smooth(0, 0.4, x))
    return clamp(x)
  })
}

function hueOf([r, g, b]: readonly number[]) {
  const most = Math.max(r, g, b), least = Math.min(r, g, b), d = most - least
  if (d < 1e-6) return { hue: 0, strong: 0 }
  const hue = most === r ? ((g - b) / d + 6) % 6 : most === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { hue: hue * 60, strong: d / Math.max(most, 1e-6) }
}
/** Turns a color around grey without changing how bright it is. */
function turned(c: Rgb, degrees: number): Rgb {
  const a = degrees * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), Y = bright(c)
  const [x, y, z] = [c[0] - Y, c[1] - Y, c[2] - Y], k = (x + y + z) / 3, r = 1 / Math.sqrt(3)
  const out: Rgb = [x * cos + (z - y) * r * sin + k * (1 - cos), y * cos + (x - z) * r * sin + k * (1 - cos), z * cos + (y - x) * r * sin + k * (1 - cos)]
  const off = bright(out)
  return [out[0] - off + Y, out[1] - off + Y, out[2] - off + Y]
}

/** What the color settings of a grade do to one color, from 0 to 1 each. */
export function colorOf(g: Grade): (c: Rgb) => Rgb {
  const light = 2 ** (g.exposure ?? 0), warm = (g.temperature ?? 0) / 100, tint = (g.tint ?? 0) / 100
  const gain = [1 + warm * 0.28, 1 - tint * 0.18, 1 - warm * 0.34], even = light / bright(gain)
  const curves = Object.fromEntries(CURVES.flatMap(name => g.curves?.[name] ? [[name, curveTable(g.curves[name]!)]] : [])) as Partial<Record<CurveName, Float32Array>>
  const tone = toneOf(g), sat = (g.saturation ?? 100) / 100, dark = (g.darkSaturation ?? 100) / 100 * sat, calm = (g.calm ?? 0) / 100, vibrance = (g.vibrance ?? 0) / 100, amount = (g.amount ?? 100) / 100
  const bands = BANDS.flatMap(name => g.bands?.[name] ? [{ at: BAND_AT[name], ...g.bands[name]! }] : [])
  /** Changes how bright a color is and keeps its tint, giving way where a channel would run over. */
  const brighter = (c: Rgb, to: number, from: number): Rgb => {
    const by = to / Math.max(from, 0.004), out: Rgb = [c[0] * by, c[1] * by, c[2] * by], most = Math.max(...out)
    if (most <= 0.97) return out
    const keep = clamp((0.97 - to) / Math.max(most - to, 0.001))
    return [to + (out[0] - to) * keep, to + (out[1] - to) * keep, to + (out[2] - to) * keep]
  }
  const file = g.table && tableColor(g.table)
  return raw => {
    const from = file && g.table!.first ? file(raw) : raw
    let c: Rgb = [from[0] * gain[0] * even, from[1] * gain[1] * even, from[2] * gain[2] * even]
    if (g.levels) c = c.map((value, at) => clamp((value - g.levels!.from[at]) / (g.levels!.to[at] - g.levels!.from[at]), 0, 1.25)) as Rgb
    if (g.mix) { const [r, gr, b] = c; c = g.mix.map(row => row[0] * r + row[1] * gr + row[2] * b) as Rgb }
    if (tone || curves.brightness) {
      const from = bright(c)
      let to = clamp(from)
      if (tone) to = look(tone, to)
      if (curves.brightness) to = look(curves.brightness, to)
      c = brighter(c, to, from)
    }
    let Y = bright(c)
    let strength = dark + (sat - dark) * smooth(0.12, 0.36, Y)
    if (vibrance) {
      const { hue, strong } = hueOf(c), skin = Math.max(0, 1 - Math.abs(((hue - 25 + 540) % 360) - 180) / 30)
      strength *= 1 + vibrance * (1 - strong) * (1 - skin * 0.7)
    }
    if (strength !== 1) c = [Y + (c[0] - Y) * strength, Y + (c[1] - Y) * strength, Y + (c[2] - Y) * strength]
    c = c.map((value, at) => {
      let out = clamp(value, 0, 1.2)
      if (g.rolloff) out /= 1 + Math.max(out - 0.82, 0) * g.rolloff / 100
      if (curves.curve) out = look(curves.curve, out)
      const own = [curves.red, curves.green, curves.blue][at]
      return own ? look(own, out) : clamp(out)
    }) as Rgb
    if (bands.length) {
      const { hue, strong } = hueOf(c)
      let h = 0, s = 0, l = 0
      for (const band of bands) {
        const away = Math.abs(((hue - band.at + 540) % 360) - 180), share = clamp(1 - away / 45) * smooth(0.03, 0.18, strong)
        h += band.h * share; s += band.s * share; l += band.l * share
      }
      if (h) c = turned(c, h * 0.45)
      Y = bright(c)
      if (s) { const by = Math.max(0, 1 + s / 100); c = c.map(value => Y + (value - Y) * by) as Rgb }
      if (l) { const to = clamp(Y * 2 ** (l / 100)); c = brighter(c, to, Y) }
    }
    if (calm) {
      Y = bright(c)
      // Skin has far more red than green at every brightness, in every complexion; cloth and metal seldom do.
      // It is judged by the color it had before color was taken out of all of it, or pale skin would count as cloth.
      const full = Math.max(0.4, Math.min(1, sat)), red = Y + (c[0] - Y) / full, green = Y + (c[1] - Y) / full
      const other = calm * smooth(0.69, 0.8, green / Math.max(red, 0.001)) * (1 - smooth(0.4, 0.52, Y))
      c = [c[0] + (Y * 1.05 - c[0]) * other, c[1] + (Y * 0.99 - c[1]) * other, c[2] + (Y * 0.94 - c[2]) * other]
    }
    if (file && !g.table!.first) c = file(c)
    return [0, 1, 2].map(at => clamp(raw[at] + (clamp(c[at]) - raw[at]) * amount)) as Rgb
  }
}

/** Steps of the table for each of red, green and blue. */
export const TABLE = 33
/** Every color worked out, red fastest, as four bytes each: how the graphics card takes a 3D table. */
export function colorTable(g: Grade, steps = TABLE): Float32Array {
  const of = colorOf(g), out = new Float32Array(steps ** 3 * 4)
  let at = 0
  for (let b = 0; b < steps; b++) for (let gr = 0; gr < steps; gr++) for (let r = 0; r < steps; r++) {
    const c = of([r / (steps - 1), gr / (steps - 1), b / (steps - 1)])
    out[at++] = c[0]; out[at++] = c[1]; out[at++] = c[2]; out[at++] = 1
  }
  return out
}
/** Whether the settings of a grade change colors at all, or only clean, sharpen or light the picture. */
export const hasColor = (g: Grade) => Object.keys(g).some(key => !['clean', 'sharpen', 'light', 'amount'].includes(key))

/** A grade in a few words, for the assistant. */
export function gradeWords(g: Grade): string {
  return [
    ...Object.entries(g).flatMap(([key, value]) => typeof value === 'number' ? [`${key} ${value}`] : []),
    g.levels && 'measured black and white', g.mix && 'mixed channels', g.curves && `${Object.keys(g.curves).join(' and ')} curve`, g.bands && `own ${Object.keys(g.bands).join(', ')}`, g.light && 'a soft light', g.table && `the color file ${g.table.name}`,
  ].filter(Boolean).join(', ')
}
