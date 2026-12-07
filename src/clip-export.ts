import { captionsForKept } from './captions.ts'
import { clipSegments, keptDuration, keptParts, withSegments } from './clip.ts'
import type { Clip, Range } from './clip'

/** Legacy clips can export one file per segment. A transcript edit exports the resulting clip together. */
export function prepareClipExport(clip: Clip, kept: readonly Range[], duration: number, projectEdited: boolean) {
  const original = clipSegments(clip)
  const parts = projectEdited ? keptParts(clip, kept, duration) : original
  const same = parts.length === original.length && parts.every((part, index) => part.start === original[index].start && part.end === original[index].end)
  if (same && (!clip.transcriptEdited || parts.length === 1)) return { clip, joined: false }
  const trimmed = withSegments(clip, parts, duration)
  if (!trimmed) return null
  if (parts.length === 1) return { clip: { ...trimmed, segments: undefined }, joined: false }
  return { clip: { ...trimmed, start: 0, end: keptDuration(parts), captions: captionsForKept(clip.captions, parts) }, joined: true }
}
