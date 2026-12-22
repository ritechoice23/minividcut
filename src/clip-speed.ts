// Per-clip speed. A clip stores its speed as `rate` (2 = twice as fast); no `rate` means normal speed.
// Everything stored on a clip stays in source seconds. Only the exported file, which plays faster or
// slower, is shorter or longer, so the export maps clip-relative seconds to file seconds by dividing by the rate.

import type { CaptionTrack } from './captions.ts'
import type { Clip, Range } from './clip.ts'

export const CLIP_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const
export const MIN_RATE = 0.25
export const MAX_RATE = 4

/** The speed a clip plays and exports at: its own, if it is a usable number, otherwise normal. */
export function clipRate(clip: { rate?: unknown } | null | undefined): number {
  const rate = clip?.rate
  return typeof rate === 'number' && Number.isFinite(rate) && rate >= MIN_RATE && rate <= MAX_RATE ? rate : 1
}

/** Length in seconds of the exported file for a range that plays at the clip's speed. */
export const outputSeconds = (range: Range, clip: { rate?: unknown }) => Math.max(0, range.end - range.start) / clipRate(clip)

/** The clip at a new speed. Normal speed is stored as no field at all, so old projects and new ones match. */
export function withRate(clip: Clip, rate: number): Clip {
  const { rate: _old, ...rest } = clip
  const next = Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(rate * 100) / 100))
  return next === 1 || !Number.isFinite(next) ? rest : { ...rest, rate: next }
}

/** Captions moved onto the sped-up (or slowed) file: every time, including each word's, divided by the rate. */
export function scaleCaptions(track: CaptionTrack | undefined, rate: number): CaptionTrack | undefined {
  if (!track || rate === 1 || !(rate > 0)) return track
  const scale = <T extends Range>(item: T) => ({ ...item, start: item.start / rate, end: item.end / rate })
  return { ...track, cues: track.cues.map(cue => ({ ...scale(cue), ...(cue.words ? { words: cue.words.map(scale) } : {}) })) }
}

/** "2×", "0.5×": how a speed reads on a button or a badge. */
export const rateLabel = (rate: number) => `${Number(rate.toFixed(2))}×`
