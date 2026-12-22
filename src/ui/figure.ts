/** Reading and bounding a number someone typed. No window needed, so it can be tested. */

export type Bounds = { min?: number; max?: number; decimals?: number }

/**
 * The number in what was typed, or `null` when there is none. A unit after it is ignored,
 * so "200 ms" and "1.5×" both read, and a comma works as a decimal point.
 */
export function readFigure(text: string): number | null {
  const found = text.replace(',', '.').match(/-?\d*\.?\d+/)
  if (!found) return null
  const value = Number.parseFloat(found[0])
  return Number.isFinite(value) ? value : null
}

/**
 * Holds a value inside its bounds and rounds away float dust. A missing bound is no bound:
 * the headphone delay has no ceiling, because headphones differ more than we can guess.
 */
export function clampFigure(value: number, { min, max, decimals = 0 }: Bounds): number {
  const held = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value))
  const scale = 10 ** decimals
  return Math.round(held * scale) / scale
}

/** One step up or down, ten with Shift. */
export const stepFigure = (value: number, direction: number, step: number, big: boolean, bounds: Bounds) =>
  clampFigure(value + direction * step * (big ? 10 : 1), bounds)

/**
 * How far a slider without a ceiling reaches. The usual range doubles each time its end is
 * reached, so there is always room to drag further.
 */
export const sliderReach = (usual: number, value: number) =>
  value < usual ? usual : usual * 2 ** (Math.floor(Math.log2(value / usual)) + 1)
