// The volume of a sound over time: moments with a level, and a smooth change from one to the next.
// Times count from the start of the item. Levels are in dB on top of the item's own volume, so the
// volume slider still moves the whole sound.

export type Level = { at: number; db: number }
export const LEVEL_MIN = -60
export const LEVEL_MAX = 12
export const MAX_LEVELS = 200
/** How long a change takes when nobody says. */
export const DEFAULT_RAMP = 1

const round = (value: number) => Math.round(value * 1000) / 1000
const clamp = (db: number) => Math.min(LEVEL_MAX, Math.max(LEVEL_MIN, Math.round(db * 10) / 10))

export function parseLevels(raw: unknown): Level[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_LEVELS) return undefined
  const levels: Level[] = []
  for (const entry of raw) {
    const { at, db } = (entry ?? {}) as Record<string, unknown>
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || typeof db !== 'number' || !Number.isFinite(db) || db < LEVEL_MIN || db > LEVEL_MAX) return undefined
    levels.push({ at, db })
  }
  return levels.sort((a, b) => a.at - b.at)
}

/** The change in dB at a moment of the item. Before the first point and after the last one the level holds. */
export function levelAt(levels: readonly Level[] | undefined, at: number): number {
  if (!levels?.length) return 0
  const next = levels.findIndex(level => level.at > at)
  if (next < 0) return levels[levels.length - 1].db
  if (!next) return levels[0].db
  const [a, b] = [levels[next - 1], levels[next]]
  return a.db + (b.db - a.db) * (at - a.at) / (b.at - a.at)
}

/** The points left for the part of an item from `cut` on. */
export const laterLevels = (levels: readonly Level[], cut: number): Level[] =>
  [{ at: 0, db: clamp(levelAt(levels, cut)) }, ...levels.filter(level => level.at > cut + 1e-6).map(level => ({ ...level, at: round(level.at - cut) }))]

/** The points of an item that now begins `by` seconds earlier. */
export const laterStart = (levels: readonly Level[], by: number): Level[] => levels.map(level => ({ ...level, at: round(level.at + by) }))

/** Puts a point at a moment, in place of one that is already there. */
export const setLevel = (levels: readonly Level[], at: number, db: number): Level[] =>
  [...levels.filter(level => Math.abs(level.at - at) > 0.015), { at: round(at), db: clamp(db) }].sort((a, b) => a.at - b.at)

/**
 * Brings a stretch of the item to a level, changing smoothly over `ramp` seconds on each side of it.
 * The rest keeps the level it had. A stretch that reaches the start or the end has no change on that side.
 */
export function shapeLevels(levels: readonly Level[] | undefined, length: number, given: { from: number; to: number; db: number; ramp?: number }): Level[] {
  const old = levels ?? []
  const from = Math.max(0, given.from)
  const to = Math.min(length, given.to)
  const ramp = Math.max(0.02, given.ramp ?? DEFAULT_RAMP)
  const open = Math.max(0, from - ramp)
  const close = Math.min(length, to + ramp)
  const points: Level[] = old.filter(level => level.at < open - 1e-6 || level.at > close + 1e-6)
  if (from > 0.001) points.push({ at: round(open), db: clamp(levelAt(old, open)) })
  // With no room for a change before it, the level is reached a moment after the start.
  points.push({ at: round(open === from ? from + 0.02 : from), db: clamp(given.db) })
  if (to < length - 0.001) points.push({ at: round(to), db: clamp(given.db) }, { at: round(close), db: clamp(levelAt(old, close)) })
  return points.filter((point, index) => points.findIndex(other => Math.abs(other.at - point.at) < 0.001) === index).sort((a, b) => a.at - b.at)
}
