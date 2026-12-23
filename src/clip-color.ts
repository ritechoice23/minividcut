// Per-clip colour. The looks and the adjustments are the ones Edits offers, kept on a clip as `color`.
// The preview uses a CSS filter. FFmpeg's own colour filters follow other formulas, so the export is
// given the arithmetic behind each CSS function instead (`colorSteps`) and both show the same picture.

import type { Clip } from './clip.ts'
import { colorFilter, filters, ranges } from './edit-properties.ts'

export const COLOR_ADJUSTMENTS = ['warmth', 'contrast', 'saturation', 'brightness'] as const
export type ColorAdjustment = (typeof COLOR_ADJUSTMENTS)[number]
export type ClipColor = Partial<Record<ColorAdjustment | 'intensity', number>> & { look?: string }

/** Every one-click look: the Edits filters and its two colour-only effects at full strength. */
export const COLOR_LOOKS: Record<string, string> = {
  ...filters,
  'Color pop': 'saturate(1.55) contrast(1.15)',
  'Black & white': 'grayscale(1)',
}

/** The usable part of a saved colour. Values at their default are left out, and nothing left means no colour. */
export function readColor(raw: unknown): ClipColor | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const from = raw as Record<string, unknown>
  const color: ClipColor = {}
  // Projects saved before the spelling changed say "Colour pop".
  const look = from.look === 'Colour pop' ? 'Color pop' : from.look
  if (typeof look === 'string' && Object.hasOwn(COLOR_LOOKS, look)) color.look = look
  for (const name of [...COLOR_ADJUSTMENTS, 'intensity'] as const) {
    const value = from[name]
    const [min, max, normal] = ranges[name]
    if (typeof value !== 'number' || !Number.isFinite(value) || value === normal) continue
    // Intensity says how much of a look shows, so it means nothing without one.
    if (name === 'intensity' && !color.look) continue
    color[name] = Math.min(max, Math.max(min, value))
  }
  return Object.keys(color).length ? color : undefined
}

/** The clip with another colour. No colour is stored as no field at all, so old projects and new ones match. */
export function withColor(clip: Clip, next: ClipColor | undefined): Clip {
  const { color: _old, ...rest } = clip
  const color = readColor(next)
  return color ? { ...rest, color } : rest
}

type Call = { name: string; value: number }

/** The CSS functions a colour is made of, in order, with a look's intensity already worked in. */
function calls(raw: unknown): Call[] {
  const color = readColor(raw)
  if (!color) return []
  const { look = '', intensity = 100, ...adjust } = color
  const read = (css: string, percent: number): Call[] => [...css.matchAll(/([a-z-]+)\((-?[\d.]+)(?:deg)?\)/g)].flatMap(([, name, text]) => {
    const neutral = name === 'sepia' || name === 'grayscale' || name === 'hue-rotate' ? 0 : 1
    const value = Number((neutral + (Number(text) - neutral) * (percent / 100)).toFixed(4))
    return value === neutral ? [] : [{ name, value }]
  })
  // As in Edits: a filter comes first and its intensity covers the adjustments too, while the
  // two effects go on last with an intensity of their own.
  return Object.hasOwn(filters, look)
    ? read(colorFilter({ ...adjust, filter: look }), intensity)
    : [...read(colorFilter(adjust), 100), ...read(COLOR_LOOKS[look] ?? '', intensity)]
}

/** What the preview puts on the picture; undefined when the clip is as filmed. */
export const clipColorCss = (clip: { color?: unknown } | null | undefined): string | undefined =>
  calls(clip?.color).map(({ name, value }) => `${name}(${value}${name === 'hue-rotate' ? 'deg' : ''})`).join(' ') || undefined

/** One step of the export's colour: a 3 by 3 mix of red, green and blue, or a gain and offset on all three. Each is clamped to 0 to 1. */
export type ColorStep = { matrix: number[] } | { gain: number; offset: number }

/** A mix that is `at0` in full at 0 and leaves the picture alone at 1, which is how CSS defines all but hue-rotate. */
const towards = (at0: number[], amount: number) => at0.map((value, index) => value + ((index % 4 ? 0 : 1) - value) * amount)
const SEPIA = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131]
const GRAY = [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722]
const LUMA = [0.213, 0.715, 0.072, 0.213, 0.715, 0.072, 0.213, 0.715, 0.072]
const HUE_COS = [0.787, -0.715, -0.072, -0.213, 0.285, -0.072, -0.213, -0.715, 0.928]
const HUE_SIN = [-0.213, -0.715, 0.928, 0.143, 0.14, -0.283, -0.787, 0.715, 0.072]

function step({ name, value }: Call): ColorStep {
  if (name === 'contrast') return { gain: value, offset: 0.5 - 0.5 * value }
  if (name === 'brightness') return { gain: value, offset: 0 }
  if (name === 'sepia') return { matrix: towards(SEPIA, 1 - value) }
  if (name === 'grayscale') return { matrix: towards(GRAY, 1 - value) }
  if (name === 'saturate') return { matrix: towards(LUMA, value) }
  if (name === 'hue-rotate') {
    const angle = (value * Math.PI) / 180
    return { matrix: LUMA.map((base, index) => base + Math.cos(angle) * HUE_COS[index] + Math.sin(angle) * HUE_SIN[index]) }
  }
  throw Error(`No export for the colour function ${name}`)
}

/** The same colour as `clipColorCss`, as arithmetic for the export. Empty when the clip is as filmed. */
export const colorSteps = (clip: { color?: unknown } | null | undefined): ColorStep[] => calls(clip?.color).map(step)
