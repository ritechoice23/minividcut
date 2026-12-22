// Snapping a dragged item to times of interest. Works on plain seconds, so any timeline can use it.

const round = (value: number) => Math.round(value * 1000) / 1000

/** Which snap point, if any, a dragged item's start or end lands on. */
export function snapItem(start: number, length: number, points: readonly number[], threshold: number): { start: number; at: number | null } {
  let best: { start: number; at: number; gap: number } | null = null
  for (const point of points) {
    for (const [value, offset] of [[start, 0], [start + length, length]] as const) {
      const gap = Math.abs(point - value)
      if (gap <= threshold && (!best || gap < best.gap)) best = { start: point - offset, at: point, gap }
    }
  }
  return best ? { start: Math.max(0, round(best.start)), at: best.at } : { start, at: null }
}
