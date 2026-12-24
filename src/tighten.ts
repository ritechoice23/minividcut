// Finds the dead air and filler words ("um", "uh") in a clip so they can be cut
// out, using the words the speech engine already heard. Everything is in source
// time. Nothing here touches the video: it only says which ranges to remove.

import type { CaptionCue, CaptionWord } from './captions'
import type { Range } from './clip'
import { breathOf, joinRanges, quietRuns, touches, without, type Heard } from './listening.ts'

export type TightenOptions = {
  /** A pause longer than this is shortened. */
  minPause: number
  /** How much of a shortened pause is left, so speech still breathes. */
  keepPause: number
  /** Also remove "um", "uh" and similar. */
  fillers: boolean
  /** A gap longer than this is left alone, for when nobody knows what is heard in it. */
  longest?: number
}

export const DEFAULT_TIGHTEN: TightenOptions = { minPause: 0.7, keepPause: 0.25, fillers: true }
/** Cuts shorter than this are not worth a jump in the picture. */
export const MIN_CUT = 0.15
/** Each kept stretch is read from the file on its own, so one clip is only cut this many times. */
export const MAX_CUTS = 60

const FILLER = /^(?:u+h+|u+m+|e+r+m*|a+h+m*|h+m+|m+h*m+)$/i

export function isFiller(text: string) {
  return FILLER.test(text.trim().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
}

/** Every word heard in `range`, in order. A cue without word timings counts as one word. */
export function wordsIn(cues: readonly CaptionCue[], range: Range): CaptionWord[] {
  const words: CaptionWord[] = []
  // Cues arrive in time order, so jump straight to the first one that can overlap the
  // range instead of scanning a whole transcript for every clip on the timeline.
  let lo = 0, hi = cues.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].end <= range.start) lo = mid + 1
    else hi = mid
  }
  let i = lo
  while (i > 0 && cues[i - 1].end > range.start) i--
  for (; i < cues.length && cues[i].start < range.end; i++) {
    const cue = cues[i]
    for (const word of cue.words?.length ? cue.words : [cue]) {
      if (word.text.trim() && word.end > range.start && word.start < range.end) words.push(word)
    }
  }
  return words.sort((a, b) => a.start - b.start)
}

/** A caption without word timings is listed as one "word" holding the whole line. */
export function isWholeCaption(word: CaptionWord) {
  return /\S\s+\S/.test(word.text.trim())
}

/** The stretch a selection of words would remove, or null when nothing is selected. */
export function selectionSpan(words: readonly CaptionWord[], from: number, to: number): Range | null {
  const first = words[Math.min(from, to)]
  const last = words[Math.max(from, to)]
  return first && last ? { start: first.start, end: last.end } : null
}

function merge(ranges: Range[]) {
  const merged: Range[] = []
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1]
    if (last && range.start <= last.end + 1e-6) last.end = Math.max(last.end, range.end)
    else merged.push({ ...range })
  }
  return merged
}

/**
 * The parts of `range` to remove. A pause is cut down to `keepPause` (half on
 * each side of the cut), the silence before the first word and after the last is
 * trimmed the same way, and filler words are cut with the pauses around them.
 * Returns nothing when no words are known, because without them silence cannot
 * be told apart from speech the engine missed.
 */
export function findCuts(cues: readonly CaptionCue[], range: Range, options: TightenOptions = DEFAULT_TIGHTEN): Range[] {
  const words = wordsIn(cues, range)
  if (!words.length) return []
  const { minPause, keepPause, longest = Infinity } = options
  const dead = (gap: number) => gap > minPause && gap <= longest
  const edge = keepPause / 2
  const cuts: Range[] = []
  // Words are never allowed to be cut, so pauses are measured between the ones kept.
  const kept = options.fillers ? words.filter(word => !isFiller(word.text)) : words
  if (options.fillers) {
    for (const word of words) if (isFiller(word.text)) cuts.push({ start: word.start, end: word.end })
  }
  if (!kept.length) return []
  const lead = kept[0].start - range.start
  if (dead(lead)) cuts.push({ start: range.start, end: kept[0].start - edge })
  const tail = range.end - kept[kept.length - 1].end
  if (dead(tail)) cuts.push({ start: kept[kept.length - 1].end + edge, end: range.end })
  for (let index = 1; index < kept.length; index++) {
    const gap = kept[index].start - kept[index - 1].end
    if (dead(gap)) cuts.push({ start: kept[index - 1].end + edge, end: kept[index].start - edge })
  }
  return mostUseful(cuts, range)
}

function mostUseful(cuts: readonly Range[], range: Range): Range[] {
  return merge(cuts.map(cut => ({
    start: Math.max(range.start, cut.start), end: Math.min(range.end, cut.end),
  })).filter(cut => cut.end > cut.start))
    .filter(cut => cut.end - cut.start >= MIN_CUT)
    // When there are more, the longest ones save the most time.
    .sort((a, b) => (b.end - b.start) - (a.end - a.start))
    .slice(0, MAX_CUTS)
    .sort((a, b) => a.start - b.start)
}

/** Silence beside singing, or around laughter, tears or applause, belongs to the moment: this much of it always stays. */
export const MOMENT = 1.5
/** A sound without words has to last this long to count as one of those. A cough or a chair does not. */
const FELT = 0.6

/**
 * The same, for a recording whose sound was measured. A gap between two words is only cut where it is
 * really quiet: music, singing the speech engine did not catch, laughter, crying and applause have no
 * words either. Nothing inside a song is touched, and a long pause keeps more of its length.
 */
export function findQuietCuts(cues: readonly CaptionCue[], range: Range, heard: Heard, options: TightenOptions = DEFAULT_TIGHTEN): Range[] {
  const words = wordsIn(cues, range)
  if (!words.length) return []
  const songs = heard.songs.filter(song => touches([song], range))
  const fillers = options.fillers ? words.filter(word => isFiller(word.text) && !touches(songs, word)) : []
  const kept = words.filter(word => !fillers.includes(word))
  if (!kept.length) return []
  const cuts: Range[] = fillers.map(({ start, end }) => ({ start, end }))
  const pause = (gap: Range, open: boolean, close: boolean) => {
    if (gap.end - gap.start <= options.minPause) return
    const calm = joinRanges([...quietRuns(heard, gap), ...fillers.filter(word => word.start >= gap.start && word.end <= gap.end)], 0.1)
    // The edges of words are never exact, so a little sound there is only the word itself.
    const felt = without([{ start: gap.start + 0.3, end: gap.end - 0.3 }], calm).some(sound => sound.end - sound.start >= FELT)
    for (const part of without(calm, songs)) {
      const length = part.end - part.start
      if (length <= options.minPause) continue
      const keep = felt || touches(songs, part, 1) ? Math.max(MOMENT, breathOf(length)) : breathOf(length, options.keepPause)
      // Before the first word and after the last one there is only one side to breathe on.
      const first = open && part.start <= gap.start + 0.05
      const last = close && part.end >= gap.end - 0.05
      cuts.push({ start: part.start + (first ? 0 : keep / 2), end: part.end - (last ? 0 : keep / 2) })
    }
  }
  let before = range.start
  kept.forEach((word, at) => {
    pause({ start: before, end: word.start }, at === 0, false)
    before = Math.max(before, word.end)
  })
  pause({ start: before, end: range.end }, false, true)
  return mostUseful(cuts, range)
}

/** What to take out of a stretch. When the sound could not be measured, only short gaps are trusted to be silence. */
export const tightenCuts = (cues: readonly CaptionCue[], range: Range, heard: Heard | undefined) =>
  heard ? findQuietCuts(cues, range, heard) : findCuts(cues, range, { ...DEFAULT_TIGHTEN, longest: 2.5 })

/** Says what was left alone because people sing or music plays there, or nothing. */
export function songsKept(heard: Heard | undefined, ranges: readonly Range[]) {
  return heard?.songs.some(song => touches(ranges, song)) ? 'Singing and music were left whole.' : ''
}

/** Takes the cuts out of a list of ranges, keeping the rest in order. */
export function removeCuts(ranges: readonly Range[], cuts: readonly Range[]): Range[] {
  let remaining = ranges.map(range => ({ ...range }))
  for (const cut of cuts) {
    remaining = remaining.flatMap(range => {
      if (cut.end <= range.start || cut.start >= range.end) return [range]
      return [
        { start: range.start, end: Math.min(range.end, cut.start) },
        { start: Math.max(range.start, cut.end), end: range.end },
      ].filter(part => part.end - part.start > 1e-6)
    })
  }
  return remaining
}

export function cutTotal(cuts: readonly Range[]) {
  return cuts.reduce((total, cut) => total + cut.end - cut.start, 0)
}

/** "Tighten this edit" and the short ways of saying the same: handled without an assistant. */
export const isTightenRequest = (request: string) =>
  /^tighten(?:\s+(?:up\s+)?(?:this|the)\s+(?:edit|video|clip|timeline))?(?:\s+(?:please|now))?[.!]?$/i.test(request.trim())
