// Marks on a time axis: the list logic behind Edits markers and Clips markers.
// Every function takes and returns a plain list and returns the same list object when nothing
// changed, so callers can tell "no change" apart from "changed" by identity. Times are in seconds.

/** How far a note on the timeline is: asked for, done and waiting to be looked at, or accepted by the person. */
export const MARK_STATES = ['todo', 'ready', 'approved'] as const
export type MarkState = (typeof MARK_STATES)[number]
export type Mark = { id: string; at: number; label: string; color?: string; state?: MarkState }
export const MAX_MARKS = 200

const round = (value: number) => Math.round(value * 1000) / 1000
const nextKey = (marks: readonly Mark[]) => 'k' + (marks.reduce((top, mark) => Math.max(top, Number(mark.id.slice(1)) || 0), 0) + 1)
const byTime = (a: Mark, b: Mark) => a.at - b.at

/** Adds a mark. One already within a frame of the same time is kept, so pressing the key twice does nothing. */
export function addMark(marks: readonly Mark[], at: number, label = '', color?: string): readonly Mark[] {
  const time = round(Math.max(0, at))
  if (marks.length >= MAX_MARKS || marks.some(mark => Math.abs(mark.at - time) < 0.03)) return marks
  const mark: Mark = { id: nextKey(marks), at: time, label: label.trim().slice(0, 60), ...(color ? { color } : {}) }
  return [...marks, mark].sort(byTime)
}

/** Removes a mark. The list is empty afterwards when it was the last one. */
export function removeMark(marks: readonly Mark[], id: string): readonly Mark[] {
  return marks.some(mark => mark.id === id) ? marks.filter(mark => mark.id !== id) : marks
}

export function updateMark(marks: readonly Mark[], id: string, patch: Partial<Pick<Mark, 'label' | 'at' | 'color'>>): readonly Mark[] {
  const found = marks.find(mark => mark.id === id)
  if (!found) return marks
  const next = { ...found, ...(patch.label !== undefined ? { label: patch.label.trim().slice(0, 60) } : {}), ...(patch.at !== undefined ? { at: round(Math.max(0, patch.at)) } : {}), ...(patch.color ? { color: patch.color } : {}) }
  return marks.map(mark => mark.id === id ? next : mark).sort(byTime)
}

/** Sets how far a mark is, or makes it an ordinary mark again. */
export function setMarkState(marks: readonly Mark[], id: string, state?: MarkState): readonly Mark[] {
  const found = marks.find(mark => mark.id === id)
  if (!found || found.state === state) return marks
  const { state: _old, ...plain } = found
  return marks.map(mark => mark.id === id ? state ? { ...plain, state } : plain : mark)
}

/** The mark nearest a time, within `within` seconds. */
export function markNear(marks: readonly Mark[], time: number, within = 0.25): Mark | undefined {
  let best: Mark | undefined
  for (const mark of marks) if (Math.abs(mark.at - time) <= within && (!best || Math.abs(mark.at - time) < Math.abs(best.at - time))) best = mark
  return best
}

/** The next mark after a time, or the one before it when `back` is set. */
export function stepMark(marks: readonly Mark[], time: number, back = false): Mark | undefined {
  return back ? [...marks].reverse().find(mark => mark.at < time - 0.03) : marks.find(mark => mark.at > time + 0.03)
}

/**
 * Reads marks from saved data. Anything that is not a mark is dropped, ids are made unique,
 * times are made finite and non-negative, and the list is sorted and capped.
 */
export function readMarks(value: unknown, limit = Infinity): Mark[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const marks: Mark[] = []
  for (const entry of value.slice(0, MAX_MARKS)) {
    if (!entry || typeof entry !== 'object') continue
    const { id, at, label, color } = entry as Record<string, unknown>
    if (typeof id !== 'string' || !id || id.length > 40 || seen.has(id) || typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > limit) continue
    seen.add(id)
    marks.push({ id, at: round(at), label: typeof label === 'string' ? label.trim().slice(0, 60) : '', ...(typeof color === 'string' && color.length <= 32 ? { color } : {}) })
  }
  return marks.sort(byTime)
}
