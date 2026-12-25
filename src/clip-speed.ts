// Per-clip speed. A clip stores its speed as `rate` (2 = twice as fast); no `rate` means normal speed.
// Everything stored on a clip stays in source seconds. Only the exported file, which plays faster or
// slower, is shorter or longer, so the export maps clip-relative seconds to file seconds by dividing by the rate.

import type { CaptionTrack } from './captions.ts'
import { clipSegments, type Clip, type Range } from './clip.ts'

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

/** A stretch of source footage and the speed it plays at; no `rate` means normal speed. */
export type RatedRange = Range & { rate?: number }

/** The ranges with each part that belongs to one of these clips playing at that clip's speed. */
export function atClipSpeed(ranges: readonly Range[], clips: readonly Clip[]): RatedRange[] {
  if (clips.every(clip => clipRate(clip) === 1)) return [...ranges]
  const owned = clips.flatMap(clip => clipSegments(clip).map(part => ({ start: part.start, end: part.end, rate: clipRate(clip) })))
  const edges = [...new Set(owned.flatMap(part => [part.start, part.end]))].sort((first, second) => first - second)
  return ranges.flatMap(range => {
    const marks = [range.start, ...edges.filter(edge => edge > range.start && edge < range.end), range.end]
    const parts: RatedRange[] = []
    for (let index = 1; index < marks.length; index++) {
      const [start, end] = [marks[index - 1], marks[index]]
      const middle = (start + end) / 2
      const rate = owned.find(part => middle >= part.start && middle < part.end)?.rate ?? 1
      const last = parts.at(-1)
      // Footage that carries on at the same speed stays one part, so the preview does not seek inside it.
      if (last && clipRate(last) === rate) last.end = end
      else parts.push({ start, end, ...(rate === 1 ? {} : { rate }) })
    }
    return parts
  })
}

/** Captions on joined footage moved to when each part really plays, where parts can have different speeds. */
export function captionsAtSpeed(track: CaptionTrack | undefined, parts: readonly RatedRange[]): CaptionTrack | undefined {
  if (!track || parts.every(part => clipRate(part) === 1)) return track
  const playedAt = (time: number) => {
    let [footage, played] = [0, 0]
    for (const part of parts) {
      const length = part.end - part.start
      if (time <= footage + length) return played + (time - footage) / clipRate(part)
      footage += length
      played += length / clipRate(part)
    }
    return played
  }
  const move = <T extends Range>(item: T) => ({ ...item, start: playedAt(item.start), end: playedAt(item.end) })
  return { ...track, cues: track.cues.map(cue => ({ ...move(cue), ...(cue.words ? { words: cue.words.map(move) } : {}) })) }
}

/** "2×", "0.5×": how a speed reads on a button or a badge. */
export const rateLabel = (rate: number) => `${Number(rate.toFixed(2))}×`
