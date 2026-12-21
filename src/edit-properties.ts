export const filters = {
  'Golden hour': 'sepia(.32) saturate(1.32) contrast(1.08)',
  Nordic: 'saturate(.62) hue-rotate(18deg)',
  Vivid: 'contrast(1.32) saturate(1.45)',
  Noir: 'grayscale(1) contrast(1.25)',
  'Faded film': 'contrast(.75) sepia(.2)',
  Amber: 'sepia(.55) saturate(1.8)',
  'Deep sea': 'hue-rotate(-25deg) brightness(.8)',
  Airy: 'brightness(1.25) saturate(.68)',
}
export const titles = ['Bold', 'Journal', 'Editorial', 'Highlight', 'Typewriter', 'Motion', 'Lower third', 'Callout']
export const captions = ['Highlight', 'Soft box', 'Serif', 'Bold yellow', 'Minimal', 'Word by word', 'Off']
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
  gain: [-60, 0, 0],
  fadeIn: [0, 30, 0],
  fadeOut: [0, 30, 0],
  rate: [0.5, 2, 1],
  crop: [0, 45, 0],
  duckLevel: [-40, 0, -12],
}
export type Numeric = keyof typeof ranges
export type Motion = { at: number; x: number; y: number; scale: number; rotation: number; opacity: number }
export type Props = Partial<Record<Numeric, number>> & {
  filter?: string
  title?: string
  caption?: string
  sticker?: string
  badgeOrigin?:string
  color?: string
  font?: string
  fit?: boolean
  muted?: boolean
  duck?: boolean
  enhance?: boolean
  motion?: Motion[]
  easing?: string
  direction?: string
  animation?: string
  blend?: string
  /** How strongly each look effect shows, 0 to 100, where it differs from `intensity`. */
  fx?: Record<string, number>
  /** Look effects kept on the item but switched off. */
  fxOff?: string[]
}
const choices = {
  filter: Object.keys(filters),
  title: titles,
  caption: captions,
  sticker: [...stickers,'Badge'],
  badgeOrigin:['assistant','manual'],
  font: ['Arial', 'Georgia', 'Open Sans', 'Consolas'],
  easing: ['Linear', 'Smooth', 'Hold'],
  direction: ['Left', 'Right', 'Up', 'Down'],
  animation: ['None', 'Fade', 'Pop', 'Rise'],
  blend: ['source-over', 'screen', 'multiply', 'overlay'],
}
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
    } else if (Object.hasOwn(choices, k) && choices[k as keyof typeof choices].includes(v)) {
      out[k as keyof typeof choices] = v
    } else if (k === 'fx' && v && typeof v === 'object' && !Array.isArray(v)) {
      const entries = Object.entries(v as Record<string, unknown>)
      if (entries.length > 16 || entries.some(([name, amount]) => !/^[a-z-]{1,24}$/.test(name) || typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 100)) throw Error('Invalid item value')
      out.fx = Object.fromEntries(entries) as Record<string, number>
    } else if (k === 'fxOff' && Array.isArray(v) && v.length <= 16 && v.every(name => typeof name === 'string' && /^[a-z-]{1,24}$/.test(name))) {
      out.fxOff = [...new Set(v as string[])]
    } else if (k === 'color' && typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) out.color = v
    else if ((k === 'muted' || k === 'duck' || k === 'enhance' || k === 'fit') && typeof v === 'boolean') out[k] = v
    else if (k === 'motion' && Array.isArray(v) && v.length <= 2000) {
      out.motion = v
        .map(({ at, x, y, scale, rotation, opacity }) => {
          if (!Number.isFinite(at) || at < 0) throw Error('Invalid keyframe')
          properties({ x, y, scale, rotation, opacity })
          return { at, x, y, scale, rotation, opacity }
        })
        .sort((a, b) => a.at - b.at)
    } else throw Error('Unknown property')
  }
  return out
}
export function position(p: Props, at: number): Motion {
  const { x = 0, y = 0, rotation = 0, scale = 100, opacity = 100, motion = [] } = p
  const base = { x, y, rotation, scale, opacity, at }
  if (!motion.length) return base
  const index = motion.findIndex((key) => key.at > at)
  if (index < 0) return { ...motion[motion.length - 1], at }
  if (!index) return { ...motion[0], at }
  const a = motion[index - 1],
    b = motion[index]
  const f = (at - a.at) / (b.at - a.at)
  const t = p.easing === 'Hold' ? 0 : p.easing === 'Smooth' ? f * f * (3 - 2 * f) : f
  for (const key of ['x', 'y', 'rotation', 'scale', 'opacity'] as const) base[key] = a[key] + (b[key] - a[key]) * t
  return base
}
