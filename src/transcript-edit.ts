import { deleteFromRanges, keptDuration, rangesOverlap, validRange } from './clip.ts'
import { wordsIn } from './tighten.ts'
import type { CaptionCue, CaptionWord } from './captions'
import type { Range } from './clip'

export function transcriptWords(cues: readonly CaptionCue[], scope: readonly Range[]): CaptionWord[] {
  if (!scope.length) return []
  const words = wordsIn(cues, { start: scope[0].start, end: scope[scope.length - 1].end })
  const unique = new Map<string, CaptionWord>()
  let part = 0
  for (const word of words) {
    while (scope[part] && scope[part].end <= word.start) part++
    if (!scope[part]) break
    if (word.end <= word.start || !rangesOverlap(word, scope[part])) continue
    const key = `${word.start}:${word.end}`
    if (!unique.has(key)) unique.set(key, { start: word.start, end: word.end, text: word.text })
  }
  return [...unique.values()]
}

export function selectionRange(words: readonly CaptionWord[], anchor: number, focus: number): Range | null {
  const selected = words.slice(Math.min(anchor, focus), Math.max(anchor, focus) + 1)
  if (!selected.length) return null
  return { start: selected[0].start, end: selected.reduce((end, word) => Math.max(end, word.end), 0) }
}

export function planTranscriptEdit(segments: readonly Range[], selection: Range) {
  const remove = deleteFromRanges(segments, selection)
  const keep = segments.map(part => ({ start: Math.max(part.start, selection.start), end: Math.min(part.end, selection.end) }))
    .filter(part => validRange(part, selection.end))
  const removed = keptDuration(segments) - keptDuration(remove)
  const before = remove.filter(part => part.end <= selection.start).at(-1)
  const after = remove.find(part => part.start >= selection.end)
  const join: Range[] = []
  if (removed > 0.000001 && before) join.push({ start: Math.max(before.start, before.end - 2), end: before.end })
  if (removed > 0.000001 && after) join.push({ start: after.start, end: Math.min(after.end, after.start + 2) })
  return { remove, keep, join, removed }
}
