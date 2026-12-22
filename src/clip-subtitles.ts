// Subtitle files for Clips: what to write for a clip, and where an imported file's captions land.
// Clip captions are stored in source-video seconds; subtitle files are read against the clip they belong to.

import { captionSlice, type CaptionCue } from './captions.ts'
import { clipSegments, type Clip, type Range } from './clip.ts'
import { prepareClipExport } from './clip-export.ts'
import { clipRate, scaleCaptions } from './clip-speed.ts'

const round = (value: number) => Math.round(value * 1000) / 1000

/**
 * The captions of a clip as its exported file shows them: seconds from the start of that file,
 * with deleted footage closed up exactly as the export closes it, and the clip's speed applied.
 */
export function exportedCues(clip: Clip, kept: readonly Range[], duration: number, projectEdited: boolean): CaptionCue[] {
  const prepared = prepareClipExport(clip, kept, duration, projectEdited)
  if (!prepared) return []
  const local = captionSlice(prepared.clip.captions, prepared.clip, true)
  return (scaleCaptions(local, clipRate(clip))?.cues ?? []).filter(cue => cue.text.trim())
}

/**
 * Puts imported cues onto the video. `clip` reads their times from the start of the clip, skipping the
 * footage a clip has cut out; `video` reads them as seconds into the whole video. Cues outside the clip
 * are dropped and the rest are kept inside it. The count of dropped cues is returned so the person is told.
 */
export function placeCues(cues: readonly CaptionCue[], target: Range & { segments?: Range[] }, mode: 'clip' | 'video'): { cues: CaptionCue[]; dropped: number } {
  const segments = clipSegments(target as Clip)
  const placed: CaptionCue[] = []
  for (const cue of cues) {
    if (mode === 'video') {
      for (const segment of segments) {
        const start = Math.max(segment.start, cue.start)
        const end = Math.min(segment.end, cue.end)
        if (end > start) { placed.push({ start: round(start), end: round(end), text: cue.text }); break }
      }
      continue
    }
    let before = 0
    for (const segment of segments) {
      const length = segment.end - segment.start
      if (cue.start >= before && cue.start < before + length) {
        const start = segment.start + (cue.start - before)
        const end = segment.start + Math.min(cue.end - before, length)
        if (end > start) placed.push({ start: round(start), end: round(end), text: cue.text })
        break
      }
      before += length
    }
  }
  placed.sort((a, b) => a.start - b.start)
  return { cues: placed, dropped: cues.length - placed.length }
}

/** A file name from a clip's title: no folders or characters Windows refuses. */
export const captionFileName = (label: string, format: string) =>
  (label.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'captions') + '.' + format
