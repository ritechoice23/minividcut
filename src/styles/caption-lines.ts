// The caption lines of a recording as they are edited by hand: where each breaks in the video, and
// which of its words show as a card.

import type { CaptionCue } from '../captions.ts'
import { mediaById, type EditDocument } from '../edit-doc.ts'
import { writeLine } from '../edit-words.ts'
import { breakSaid, momentOf, showSaid, type CardKind, type Moment } from './moments.ts'

type Spoken = { text: string; start: number; end: number }
/** The written words of a line. Without word times a line is one piece, which cannot be taken apart. */
const wordsOf = (cue: CaptionCue): Spoken[] => cue.words?.length ? cue.words : [cue]
export const shownLines = (doc: EditDocument, mediaId: string): readonly CaptionCue[] => {
  const media = mediaById(doc, mediaId)
  return media?.translations?.find(entry => entry.language === media.language)?.cues ?? media?.transcript ?? []
}

/** A line with a line break wherever it breaks in the video. */
export function brokenText(doc: EditDocument, mediaId: string, cue: CaptionCue): string {
  if (!doc.breaks?.length || !cue.words?.length) return cue.text
  const begins = (word: Spoken) => doc.breaks!.some(entry => entry.media === mediaId && Math.abs(entry.at - word.start) < 0.005)
  return cue.words.map((word, at) => (at ? begins(word) ? '\n' : ' ' : '') + word.text.trim()).join('')
}
/** The card of a line, when one of its words belongs to one, and what it reads. */
export function cardOf(doc: EditDocument, mediaId: string, cue: CaptionCue): { moment?: Moment; card: string } {
  if (!doc.moments?.length) return { card: '' }
  const words = wordsOf(cue).map(word => ({ word, moment: momentOf(doc, { media: mediaId, start: word.start, end: word.end }) }))
  const moment = words.find(entry => entry.moment)?.moment
  return { moment, card: moment ? words.filter(entry => entry.moment === moment).map(entry => entry.word.text.trim()).join(' ') : '' }
}

/** Writes a line as it was typed, and breaks it in the video where the person pressed Enter. */
export function writeBroken(doc: EditDocument, mediaId: string, line: number, typed: string): EditDocument {
  const rows = typed.split('\n').map(row => row.trim()).filter(Boolean)
  const next = writeLine(doc, mediaId, line, rows.join(' '))
  const cue = shownLines(next, mediaId)[line]
  if (!cue?.words?.length) return next
  const words = cue.words
  const firsts = rows.slice(0, -1).map((_, row) => rows.slice(0, row + 1).join(' ').split(/\s+/).length)
  // A timed word can hold two written ones, so the written words are counted along.
  let count = 0
  const starts = new Map<number, number>()
  for (const word of words) { starts.set(count, word.start); count += word.text.trim().split(/\s+/).length }
  // A line that already begins by hand keeps that: only breaks inside it are set here.
  return breakSaid(next, { media: mediaId, start: words[0].start + 0.01, end: cue.end }, firsts.flatMap(at => { const start = starts.get(at); return start === undefined ? [] : [start] }))
}

/** Shows a line, or the picked letters of it widened to whole words, as a card or as a caption again. */
export function showLineAs(doc: EditDocument, mediaId: string, cue: CaptionCue, as: CardKind | 'normal', picked?: readonly [number, number]): EditDocument {
  const words = wordsOf(cue), old = cardOf(doc, mediaId, cue).moment
  if (as === 'normal' && old) return showSaid(doc, { media: mediaId, start: old.start, end: old.end }, { as })
  let at = 0
  const inside = !picked ? words : words.filter(word => { const from = at; at += word.text.trim().length + 1; return from < picked[1] && at - 1 > picked[0] })
  const chosen = inside.length ? inside : words
  // Another kind for a line that has a card already is for the same words, unless others were picked.
  const same = old && !(picked && inside.length)
  return showSaid(doc, { media: mediaId, start: same ? old.start : chosen[0].start, end: same ? old.end : chosen.at(-1)!.end }, { as, ...(old?.head ? { head: old.head } : {}), ...(old?.place ? { place: old.place } : {}) })
}
