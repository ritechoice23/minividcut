// The caption lines of a recording as they are edited by hand: where each breaks in the video, and
// which of its words show as a card.

import type { CaptionCue } from '../captions.ts'
import { mediaById, type EditDocument } from '../edit-doc.ts'
import { spokenWords } from '../edit-caption-canvas.ts'
import { writeLine } from '../edit-words.ts'
import { breakSaid, hasLabel, momentOf, showSaid, type CardKind, type Moment } from './moments.ts'

type Spoken = { text: string; start: number; end: number }
/** The written words of a line. Without word times a line is one piece, which cannot be taken apart. */
const wordsOf = (cue: CaptionCue): Spoken[] => cue.words?.length ? cue.words : [cue]
export const shownLines = (doc: EditDocument, mediaId: string): readonly CaptionCue[] => {
  const media = mediaById(doc, mediaId)
  return media?.translations?.find(entry => entry.language === media.language)?.cues ?? media?.transcript ?? []
}

/** How a new row inside a caption is written where the caption is edited. */
export const ROW = '/'
/** A line with a line break wherever it breaks in the video, and a / where a row begins. */
export function brokenText(doc: EditDocument, mediaId: string, cue: CaptionCue): string {
  if (!(doc.breaks?.length || doc.rows?.length) || !cue.words?.length) return cue.text
  const begins = (word: Spoken, list: EditDocument['breaks']) => !!list?.some(entry => entry.media === mediaId && Math.abs(entry.at - word.start) < 0.005)
  return cue.words.map((word, at) => (at ? begins(word, doc.breaks) ? '\n' : begins(word, doc.rows) ? ` ${ROW} ` : ' ' : '') + word.text.trim()).join('')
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
  const said: string[] = [], firsts: Record<'breaks' | 'rows', number[]> = { breaks: [], rows: [] }
  for (const entry of typed.split('\n')) for (const [row, part] of entry.split(/\s+\/(?:\s+|$)|^\/\s+/).entries()) {
    const words = part.trim().split(/\s+/).filter(Boolean)
    if (words.length && said.length) firsts[row ? 'rows' : 'breaks'].push(said.length)
    said.push(...words)
  }
  let next = writeLine(doc, mediaId, line, said.join(' '))
  let cue = shownLines(next, mediaId)[line]
  if (!cue) return next
  if (!cue.words?.length) {
    // A line from a subtitle file has no times for its words, so its time is shared out by length.
    if (!firsts.breaks.length && !firsts.rows.length) return next
    cue = { ...cue, words: spokenWords([cue]) }
    next = withLine(next, mediaId, line, cue)
  }
  const words = cue.words!
  // A timed word can hold two written ones, so the written words are counted along.
  let count = 0
  const starts = new Map<number, number>()
  for (const word of words) { starts.set(count, word.start); count += word.text.trim().split(/\s+/).length }
  // A line that already begins by hand keeps that: only breaks inside it are set here.
  const part = { media: mediaId, start: words[0].start + 0.01, end: cue.end }
  const at = (list: number[]) => list.flatMap(first => { const start = starts.get(first); return start === undefined ? [] : [start] })
  return breakSaid(breakSaid(next, part, at(firsts.breaks)), part, at(firsts.rows), 'rows')
}

function withLine(doc: EditDocument, mediaId: string, line: number, cue: CaptionCue): EditDocument {
  const put = (cues: readonly CaptionCue[]) => cues.map((old, at) => at === line ? cue : old)
  return { ...doc, media: doc.media.map(media => media.id !== mediaId ? media : media.translations?.some(entry => entry.language === media.language)
    ? { ...media, translations: media.translations.map(entry => entry.language === media.language ? { ...entry, cues: put(entry.cues) } : entry) } : { ...media, transcript: put(media.transcript) }) }
}

/** Shows a line, or the picked letters of it widened to whole words, as a card or as a caption again. */
export function showLineAs(doc: EditDocument, mediaId: string, cue: CaptionCue, as: CardKind, picked?: readonly [number, number]): EditDocument {
  const words = wordsOf(cue), old = cardOf(doc, mediaId, cue).moment
  if (as === 'normal' && old) return showSaid(doc, { media: mediaId, start: old.start, end: old.end }, { as })
  let at = 0
  const inside = !picked ? words : words.filter(word => { const from = at; at += word.text.trim().length + 1; return from < picked[1] && at - 1 > picked[0] })
  const chosen = inside.length ? inside : words
  // Another kind for a line that has a card already is for the same words, unless others were picked.
  const same = old && !(picked && inside.length)
  return showSaid(doc, { media: mediaId, start: same ? old.start : chosen[0].start, end: same ? old.end : chosen.at(-1)!.end }, { as, ...(old?.head && hasLabel(as, doc.cards) ? { head: old.head } : {}), ...(old?.place ? { place: old.place } : {}) })
}
