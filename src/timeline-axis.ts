import { clipSegments, keptParts } from './clip.ts'
import type { Clip, Range } from './clip'

/** Keep source order and show footage shared by overlapping clips only once. */
export function joinedRanges(clips: readonly Clip[], kept: readonly Range[], duration: number) {
  const parts = clips.length ? clips.flatMap(clip => keptParts(clip, kept, duration)) : [...kept]
  const ranges: Range[] = []
  for (const part of parts.sort((a, b) => a.start - b.start)) {
    const last = ranges.at(-1)
    if (last && part.start <= last.end) last.end = Math.max(last.end, part.end)
    else ranges.push({ start: part.start, end: part.end })
  }
  return ranges
}

/** The editor stores source seconds. Only the timeline measures time after cuts. */
export function timelineAxis(ranges: readonly Range[], sourceDuration: number) {
  const identity = (time: number) => time
  if (!ranges.length) return { duration: sourceDuration, toSource: identity, toView: identity }
  let duration = 0
  const spans = ranges.map(({ start, end }) => {
    const offset = duration
    duration += end - start
    return { start, end, offset }
  })
  function locate(time: number, key: 'start' | 'offset') {
    let low = 0
    let high = spans.length
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2)
      if (spans[mid][key] <= time) low = mid
      else high = mid
    }
    return spans[low]
  }
  return {
    duration,
    toView(time: number) {
      const part = locate(time, 'start')
      return part.offset + Math.max(0, Math.min(time, part.end) - part.start)
    },
    // A click exactly on a join starts the next retained piece.
    toSource(time: number) {
      const part = locate(time, 'offset')
      return Math.min(part.end, part.start + Math.max(0, time - part.offset))
    },
  }
}

/** Merge borders only when no other clip keeps footage inside this cut. */
export function visiblePieces(clip: Clip, toView: (time: number) => number) {
  const parts: Range[] = []
  for (const segment of clipSegments(clip)) {
    if (toView(segment.end) <= toView(segment.start)) continue
    const last = parts.at(-1)
    if (last && toView(segment.start) <= toView(last.end) + 1e-7) last.end = segment.end
    else parts.push({ start: segment.start, end: segment.end })
  }
  return parts
}

/** A ruler label. Under one second per tick, tenths are shown so neighbouring ticks never read the same. */
export function rulerLabel(seconds: number, step: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10))
  const whole = Math.floor(tenths / 10)
  const text = `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`
  return step < 1 ? `${text}.${tenths % 10}` : text
}
