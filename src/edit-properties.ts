import { GRAPHICS, parseParts, type PartColors } from './edit-graphics.ts'
import { TITLE_LOOKS } from './edit-title-styles.ts'
import { filters } from './edit-filters.ts'
import { parseLevels, type Level } from './edit-levels.ts'
import { parseSpeeds, type Speed } from './edit-time.ts'
import { CAPTION_BOXES, CAPTION_CASES, CAPTION_EMPHASIS, CAPTION_MOTIONS, captionStyles } from './edit-caption-look.ts'

export { filters }
export const titles: string[] = TITLE_LOOKS.map(look => look.name)
export const captions = [...captionStyles, 'Off']
export const stickers = ['Alpine stamp', 'Location', 'Explore', 'Compass', 'Sunshine', 'Flight', 'Camera', 'Arrow']
export const symbols = ['⛰', '📍', 'Explore!', '🧭', '☀️', '✈️', '📷', '↗']
export const ranges = {
  x: [-100, 100, 0],
  y: [-100, 100, 0],
  scale: [5, 400, 100],
  rotation: [-180, 180, 0],
  opacity: [0, 100, 100],
  warmth: [-100, 100, 0],
  contrast: [-100, 100, 0],
  saturation: [-100, 100, 0],
  brightness: [-100, 100, 0],
  intensity: [0, 100, 100],
  size: [8, 200, 56],
  gain: [-60, 12, 0],
  fadeIn: [0, 30, 0],
  fadeOut: [0, 30, 0],
  rate: [0.25, 4, 1],
  crop: [0, 45, 0],
  duckLevel: [-40, 0, -12],
  /** How much noise is taken out, in dB, when the sound is cleaned up. */
  noise: [3, 30, 10],
  /** Size of the captions against how they are normally drawn, in percent. */
  captionSize: [50, 200, 100],
  /** How far down the picture captions sit, in percent. */
  captionY: [5, 95, 84],
  /** The most caption words shown at once; 0 shows the whole line. */
  captionWords: [0, 12, 0],
  captionOutline: [0, 30, 0],
  captionShadow: [0, 100, 70],
  captionBox: [0, 100, 0],
  captionRound: [0, 50, 0],
  captionSpacing: [-10, 50, 0],
  tracking: [-10, 50, 0],
  outline: [0, 30, 0],
  boxOpacity: [0, 100, 0],
}
export type Numeric = keyof typeof ranges
/** A cubic Bézier easing for the stretch from one keyframe to the next: the two inner control points, as in CSS. */
export type Curve = [number, number, number, number]
export type Motion = { at: number; x: number; y: number; scale: number; rotation: number; opacity: number; curve?: Curve }
/** Take out a colour (usually a green or blue screen) so what is beneath shows through. */
export type Chroma = { color: string; tolerance: number; softness: number }
/**
 * Shows only the person, with something else behind them: `below` is whatever the tracks under this
 * one show, `blur` is the picture's own background out of focus, and a color fills it. `edge` moves
 * the outline in (above 0) or out, and `soft` is how gradual it is.
 */
export type Behind = { with: string; edge: number; soft: number }
export const BEHIND: Behind = { with: 'below', edge: 0, soft: 50 }
const isBehind = (value: unknown): value is Behind => {
  const { with: what, edge, soft } = (value ?? {}) as Record<string, unknown>
  return typeof what === 'string' && /^(below|blur|#[0-9a-f]{6})$/i.test(what) && finite(edge) && edge >= -100 && edge <= 100 && finite(soft) && soft >= 0 && soft <= 100
}
export const MASK_SHAPES = ['rectangle', 'ellipse', 'diamond', 'heart', 'star', 'split', 'bars', 'text'] as const
export type MaskShape = (typeof MASK_SHAPES)[number]
/** Shows only part of a picture. x and y move the mask, size is a percent of the frame. */
export type Mask = { shape: MaskShape; x: number; y: number; size: number; rotation: number; feather: number; invert: boolean; text?: string }
export const CURVE_PRESETS: Record<string, Curve | undefined> = {
  linear: undefined,
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
  back: [0.34, 1.56, 0.64, 1],
  snap: [0.9, 0, 0.1, 1],
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
export function parseCurve(raw: unknown): Curve | undefined {
  if (!Array.isArray(raw) || raw.length !== 4 || !raw.every(finite)) return undefined
  const [x1, y1, x2, y2] = raw as number[]
  if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1 || y1 < -2 || y1 > 3 || y2 < -2 || y2 > 3) return undefined
  return [x1, y1, x2, y2]
}
/** The eased progress (0 to 1, possibly overshooting) of a Bézier curve at linear progress `t`. */
export function bezierEase([x1, y1, x2, y2]: Curve, t: number): number {
  if (t <= 0) return 0
  if (t >= 1) return 1
  const at = (a: number, b: number, s: number) => 3 * a * (1 - s) * (1 - s) * s + 3 * b * (1 - s) * s * s + s * s * s
  let lo = 0, hi = 1, s = t
  for (let i = 0; i < 24; i++) {
    const x = at(x1, x2, s)
    if (Math.abs(x - t) < 1e-6) break
    if (x < t) lo = s; else hi = s
    s = (lo + hi) / 2
  }
  return at(y1, y2, s)
}
export type Props = Partial<Record<Numeric, number>> & {
  filter?: string
  title?: string
  caption?: string
  captionFont?: string
  captionWeight?: string
  captionItalic?: boolean
  /** Capitals, lowercase or as written. The transcript itself never changes. */
  captionCase?: string
  captionEmphasis?: string
  captionMotion?: string
  captionBoxShape?: string
  captionColor?: string
  captionAccent?: string
  captionOutlineColor?: string
  captionShadowColor?: string
  captionBoxColor?: string
  sticker?: string
  badgeOrigin?:string
  color?: string
  font?: string
  weight?: string
  align?: string
  italic?: boolean
  outlineColor?: string
  boxColor?: string
  fit?: boolean
  muted?: boolean
  /** Plays the picture and its sound backwards. */
  reverse?: boolean
  /** Holds one frame (the clip's first) for the whole item. */
  freeze?: boolean
  duck?: boolean
  enhance?: boolean
  motion?: Motion[]
  /** The volume at chosen moments of the item, on top of `gain`. */
  levels?: Level[]
  /** The speed at chosen moments of the item, used in place of `rate`. */
  speeds?: Speed[]
  easing?: string
  direction?: string
  animation?: string
  blend?: string
  /** How strongly each look effect shows, 0 to 100, where it differs from `intensity`. */
  fx?: Record<string, number>
  chroma?: Chroma
  behind?: Behind
  mask?: Mask
  /** The colors of a graphic's parts, where they differ from how it was drawn. */
  parts?: PartColors
  /** Look effects kept on the item but switched off. */
  fxOff?: string[]
}
export const FONTS = ['Arial', 'Georgia', 'Open Sans', 'Consolas', 'Impact', 'Segoe UI', 'Verdana', 'Trebuchet MS', 'Courier New', 'Bahnschrift', 'Tahoma', 'Calibri', 'Candara', 'Franklin Gothic Medium', 'Times New Roman', 'Cambria', 'Constantia', 'Palatino Linotype', 'Comic Sans MS', 'Segoe Print', 'Segoe Script', 'Ink Free']
export const WEIGHTS = ['Light', 'Regular', 'Bold', 'Black']
export const ALIGNS = ['Left', 'Center', 'Right']
const choices = {
  filter: Object.keys(filters),
  title: titles,
  caption: captions,
  captionFont: FONTS,
  captionWeight: WEIGHTS,
  captionCase: [...CAPTION_CASES],
  captionEmphasis: [...CAPTION_EMPHASIS],
  captionMotion: [...CAPTION_MOTIONS],
  captionBoxShape: [...CAPTION_BOXES],
  sticker: [...stickers,'Badge',...GRAPHICS.map(graphic => graphic.name)],
  badgeOrigin:['assistant','manual'],
  font: FONTS,
  weight: WEIGHTS,
  align: ALIGNS,
  easing: ['Linear', 'Smooth', 'Hold'],
  direction: ['Left', 'Right', 'Up', 'Down'],
  animation: ['None', 'Fade', 'Pop', 'Rise'],
  blend: ['source-over', 'screen', 'multiply', 'overlay'],
}
const COLORS = ['color', 'outlineColor', 'boxColor', 'captionColor', 'captionAccent', 'captionOutlineColor', 'captionShadowColor', 'captionBoxColor']
export function properties(raw: unknown): Props {
  if (!raw || typeof raw !== 'object') throw Error('Invalid item properties')
  const out: Props = {}
  for (const [k, v] of Object.entries(raw)) {
    // Edits saved before these were removed carried them. They never did anything, so they are dropped.
    if (k === 'blur' || k === 'duration') continue
    if (Object.hasOwn(ranges, k)) {
      const [min, max] = ranges[k as Numeric]
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw Error('Invalid item value')
      out[k as Numeric] = v
    } else if (Object.hasOwn(choices, k) && typeof v === 'string' && (choices[k as keyof typeof choices] as readonly string[]).includes(v)) {
      out[k as keyof typeof choices] = v
    } else if (k === 'chroma' && v && typeof v === 'object') {
      const { color, tolerance, softness } = v as Record<string, unknown>
      if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color) || !finite(tolerance) || tolerance < 0 || tolerance > 100 || !finite(softness) || softness < 0 || softness > 100) throw Error('Invalid item value')
      out.chroma = { color, tolerance, softness }
    } else if (k === 'parts') {
      const parts = parseParts(v)
      if (!parts) throw Error('Invalid item value')
      if (Object.keys(parts).length) out.parts = parts
    } else if (k === 'behind') {
      if (!isBehind(v)) throw Error('Invalid item value')
      out.behind = { with: v.with.toLowerCase(), edge: v.edge, soft: v.soft }
    } else if (k === 'mask' && v && typeof v === 'object') {
      const m = v as Record<string, unknown>
      if (!MASK_SHAPES.includes(m.shape as MaskShape) || !finite(m.x) || !finite(m.y) || !finite(m.size) || !finite(m.rotation) || !finite(m.feather)
        || m.x < -100 || m.x > 100 || m.y < -100 || m.y > 100 || m.size < 5 || m.size > 200 || m.rotation < -180 || m.rotation > 180 || m.feather < 0 || m.feather > 100 || typeof m.invert !== 'boolean') throw Error('Invalid item value')
      out.mask = { shape: m.shape as MaskShape, x: m.x, y: m.y, size: m.size, rotation: m.rotation, feather: m.feather, invert: m.invert, ...(typeof m.text === 'string' && m.text.trim() ? { text: m.text.slice(0, 40) } : {}) }
    } else if (k === 'fx' && v && typeof v === 'object' && !Array.isArray(v)) {
      const entries = Object.entries(v as Record<string, unknown>)
      if (entries.length > 80 || entries.some(([name, amount]) => !/^[a-z-]{1,24}$/.test(name) || typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 100)) throw Error('Invalid item value')
      out.fx = Object.fromEntries(entries) as Record<string, number>
    } else if (k === 'fxOff' && Array.isArray(v) && v.length <= 80 && v.every(name => typeof name === 'string' && /^[a-z-]{1,24}$/.test(name))) {
      out.fxOff = [...new Set(v as string[])]
    } else if (COLORS.includes(k) && typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) out[k as 'color'] = v
    else if ((k === 'muted' || k === 'duck' || k === 'enhance' || k === 'fit' || k === 'reverse' || k === 'freeze' || k === 'italic' || k === 'captionItalic') && typeof v === 'boolean') out[k] = v
    else if (k === 'motion' && Array.isArray(v) && v.length <= 2000) {
      out.motion = v
        .map(({ at, x, y, scale, rotation, opacity, curve }) => {
          if (!Number.isFinite(at) || at < 0) throw Error('Invalid keyframe')
          properties({ x, y, scale, rotation, opacity })
          const eased = parseCurve(curve)
          if (curve !== undefined && !eased) throw Error('Invalid keyframe')
          return { at, x, y, scale, rotation, opacity, ...(eased ? { curve: eased } : {}) }
        })
        .sort((a, b) => a.at - b.at)
    } else if (k === 'levels') {
      const levels = parseLevels(v)
      if (!levels) throw Error('Invalid volume point')
      if (levels.length) out.levels = levels
    } else if (k === 'speeds') {
      const speeds = parseSpeeds(v)
      if (!speeds) throw Error('Invalid speed point')
      if (speeds.length) out.speeds = speeds
    } else throw Error('Unknown property')
  }
  return out
}
/** The CSS filter for a picture's look, warmth, contrast, saturation and brightness. */
export function colorFilter(p: Props) {
  const look = p.filter ? filters[p.filter] : ''
  return [
    look,
    p.warmth ? 'sepia(' + Math.abs(p.warmth) / 150 + ') hue-rotate(' + (p.warmth < 0 ? 165 : 0) + 'deg)' : '',
    'contrast(' +
      (1 + (p.contrast ?? 0) / 100) +
      ') saturate(' +
      (1 + (p.saturation ?? 0) / 100) +
      ') brightness(' +
      (1 + (p.brightness ?? 0) / 100) +
      ')',
  ]
    .filter(Boolean)
    .join(' ')
}
export function position(p: Props, at: number): Motion {
  const { x = 0, y = 0, rotation = 0, scale = 100, opacity = 100, motion = [] } = p
  const base = { x, y, rotation, scale, opacity, at }
  if (!motion.length) return base
  const index = motion.findIndex((key) => key.at > at)
  const held = (key: Motion): Motion => { const { curve: _curve, ...rest } = key; return { ...rest, at } }
  if (index < 0) return held(motion[motion.length - 1])
  if (!index) return held(motion[0])
  const a = motion[index - 1],
    b = motion[index]
  const f = (at - a.at) / (b.at - a.at)
  const t = a.curve ? bezierEase(a.curve, f) : p.easing === 'Hold' ? 0 : p.easing === 'Smooth' ? f * f * (3 - 2 * f) : f
  for (const key of ['x', 'y', 'rotation', 'scale', 'opacity'] as const) base[key] = a[key] + (b[key] - a[key]) * t
  return base
}
