// The words of the edit as it plays now, numbered so the assistant can point at them.
// It never works out times itself: it names words, and the times come from here.

import type { CaptionWord } from '../captions'
import type { Range } from '../clip'
import { isClip, isTimed, mediaById, rippleDelete, timelineToSource, trackWords, type EditDocument } from '../edit-doc.ts'
import { validLanes } from '../edit-precision.ts'

export type Spoken = CaptionWord & { track: string }
/** One look at the words. Numbers only mean something for the words they were given to. */
export type Reading = { number: number; words: Spoken[] }
export type WordSpan = { from: number; to: number; first: string; last: string }

const plain = (text: string) => text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '')

/** Everything said on tracks that are heard, on the one with most words unless another is named. */
export function spokenWords(doc: EditDocument, track?: string): Spoken[] {
  const heard = doc.tracks.filter(entry => !entry.muted && (!track || entry.id === track))
    .map(entry => trackWords(doc, entry.id).map(word => ({ ...word, track: entry.id })))
  return heard.reduce<Spoken[]>((most, words) => words.length > most.length ? words : most, [])
}

export const sameWords = (a: readonly Spoken[], b: readonly Spoken[]) =>
  a.length === b.length && a.every((word, at) => word.text === b[at].text && Math.abs(word.start - b[at].start) < 0.002 && word.track === b[at].track)

export type Phrase = { from: number; to: number; start: number; end: number; words: Spoken[] }
/** Words up to the next pause or the end of a sentence. */
export function phrases(words: readonly Spoken[], pause = 0.5): Phrase[] {
  const found: Phrase[] = []
  let from = 0
  words.forEach((word, at) => {
    const next = words[at + 1]
    const ends = !next || next.start - word.end >= pause || (/[.?!…]["”’)]?$/.test(word.text.trim()) && at - from >= 2) || at - from >= 39
    if (!ends) return
    found.push({ from, to: at, start: words[from].start, end: word.end, words: words.slice(from, at + 1) })
    from = at + 1
  })
  return found
}

export const MAX_READ = 1500
/** The words as text. When there are more, the next part begins two lines back so no thought is split between two readings. A number stands before the first word of a line and every fourth one after it. */
export function writeWords(words: readonly Spoken[], range: Range): { text: string; next?: number } {
  const lines: string[] = []
  let shown = 0
  let before = 0
  const seen: Phrase[] = []
  for (const phrase of phrases(words)) {
    const gap = phrase.start - before
    before = phrase.end
    if (phrase.end <= range.start || phrase.start >= range.end) continue
    if (shown >= MAX_READ) return { text: lines.join('\n'), next: (seen.at(-2) ?? phrase).start }
    if (gap >= 1) lines.push(`   (${gap.toFixed(1)} s without words)`)
    lines.push(`${phrase.start.toFixed(1)}s ${phrase.words.map((word, at) => at % 4 === 0 ? `#${phrase.from + at} ${word.text.trim()}` : word.text.trim()).join(' ')}`)
    shown += phrase.words.length
    seen.push(phrase)
  }
  return { text: lines.join('\n') }
}

/** Checks a span against the words it says it means, so a slip in counting never cuts something else. */
export function spanOf(words: readonly Spoken[], span: WordSpan): [number, number] {
  const near = (at: number) => words.slice(Math.max(0, at - 3), at + 4).map((word, offset) => `#${Math.max(0, at - 3) + offset} ${word.text.trim()}`).join(' ')
  for (const [at, said] of [[span.from, span.first], [span.to, span.last]] as const) {
    if (!words[at]) throw Error(`There is no word #${at}. The last one is #${words.length - 1}.`)
    if (plain(words[at].text) !== plain(said)) throw Error(`Word #${at} is “${words[at].text.trim()}”, not “${said}”. Around it: ${near(at)}`)
  }
  if (span.to < span.from) throw Error(`Word #${span.to} comes before #${span.from}.`)
  return [span.from, span.to]
}

/** How much of the pause stays on each side of a cut, so speech still breathes. */
export const BREATH = 0.1
/** A long stretch without words may be there for the picture, so a cut takes no more than this of it. */
const REACH = 0.5

/** Silence before the first word or after the last one goes with them, up to this much. */
const LEAD = 3
/** Spans that follow each other are one cut, so the pause between them does not stay behind on its own. */
export function joinSpans(spans: readonly (readonly [number, number])[]): [number, number][] {
  const joined: [number, number][] = []
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = joined.at(-1)
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to)
    else joined.push([from, to])
  }
  return joined
}

/** The stretch to remove for some words: the words and most of the pause around them, never part of a neighbour. */
export function cutAround(words: readonly Spoken[], from: number, to: number, total = Infinity): { cut: Range; from: Range; to: Range } {
  const first = words[from]
  const last = words[to]
  const before = words[from - 1]?.end ?? 0
  const after = words[to + 1]?.start ?? last.end + BREATH
  const start = Math.max(first.start - REACH, before + Math.min(BREATH, Math.max(0, first.start - before) / 2))
  const finish = Math.min(last.end + REACH, after - Math.min(BREATH, Math.max(0, after - last.end) / 2))
  // At the very start or end there is nothing to breathe towards, only a scrap that would be left.
  if (from === 0 && first.start <= LEAD) {
    const rest = cutAround([{ ...first, start: -2, end: -1 }, ...words], 1, to + 1, total)
    return { ...rest, cut: { ...rest.cut, start: 0 }, from: { start: 0, end: 0 } }
  }
  if (to === words.length - 1 && total - last.end <= LEAD) {
    const rest = cutAround([...words, { ...last, start: total + 1, end: total + 2 }], from, to)
    return { ...rest, cut: { ...rest.cut, end: total }, to: { start: total, end: total } }
  }
  const middle = (word?: Spoken) => word ? (word.start + word.end) / 2 : undefined
  return {
    cut: { start: Math.max(0, Math.min(start, first.start)), end: Math.max(finish, last.end) },
    // Speech recognition is often a little early or late, so the quietest moment near each edge is looked for within these.
    from: { start: Math.max(0, middle(words[from - 1]) ?? 0, start - 0.15), end: Math.min(middle(first)!, start + 0.15) },
    to: { start: Math.max(middle(last)!, finish - 0.15), end: Math.min(middle(words[to + 1]) ?? Infinity, finish + 0.15) },
  }
}

/** Joins ranges that touch or leave less than `sliver` between them. */
export function joinRanges(ranges: readonly Range[], sliver = 0.12): Range[] {
  const joined: Range[] = []
  for (const range of [...ranges].filter(entry => entry.end > entry.start).sort((a, b) => a.start - b.start)) {
    const last = joined.at(-1)
    if (last && range.start - last.end <= sliver) last.end = Math.max(last.end, range.end)
    else joined.push({ ...range })
  }
  return joined
}

/**
 * Takes stretches out of the whole edit and closes the gaps. Music lying under a cut is not cut with it,
 * which would make it jump: it keeps playing and ends earlier.
 */
export function removeRanges(doc: EditDocument, wanted: readonly Range[]): EditDocument {
  const ranges = joinRanges(wanted)
  const locked = new Set(doc.tracks.filter(track => track.locked).map(track => track.id))
  const beds = doc.items.filter(item => item.kind === 'audio' && !locked.has(item.track) && !item.link && mediaById(doc, item.media)?.kind === 'audio' && !mediaById(doc, item.media)?.transcript.length
    && ranges.some(range => item.start < range.end && item.start + item.length > range.start))
  const cut = (from: EditDocument) => [...ranges].reverse().reduce((next, range) => rippleDelete(next, range), from)
  if (!beds.length) return cut(doc)
  const moved = (time: number) => time - ranges.reduce((sum, range) => sum + Math.max(0, Math.min(time, range.end) - range.start), 0)
  const rest = cut({ ...doc, items: doc.items.filter(item => !beds.includes(item)) })
  const kept = beds.flatMap(item => {
    const start = Math.round(moved(item.start) * 1000) / 1000
    const length = Math.round((moved(item.start + item.length) - moved(item.start)) * 1000) / 1000
    return length > 0.05 ? [{ ...item, start, length }] : []
  })
  const next = { ...rest, items: [...rest.items, ...kept] }
  return validLanes(next.items) ? next : cut(doc)
}

export type Retake = { earlier: Phrase; later: Phrase; alike: number }
/** Sentences that were started or said again shortly after. The later try is usually the one to keep. */
export function findRetakes(words: readonly Spoken[], within = 5): Retake[] {
  const lines = phrases(words)
  const said = lines.map(line => line.words.map(word => plain(word.text)).filter(Boolean))
  const found: Retake[] = []
  lines.forEach((earlier, at) => {
    if (said[at].length < 3) return
    for (let later = at + 1; later < Math.min(lines.length, at + 1 + within); later++) {
      const [a, b] = [said[at], said[later]]
      let opening = 0
      while (opening < a.length && opening < b.length && a[opening] === b[opening]) opening++
      const pool = [...b]
      const shared = a.filter(word => { const spot = pool.indexOf(word); if (spot >= 0) pool.splice(spot, 1); return spot >= 0 }).length
      const alike = shared / a.length
      if ((opening >= 3 && alike >= 0.5) || (a.length >= 5 && alike >= 0.75)) { found.push({ earlier, later: lines[later], alike }); break }
    }
  })
  return found
}

/** Where a word sits in its own footage. */
export function sourceOf(doc: EditDocument, word: Spoken): { media: string; start: number; end: number } | undefined {
  const middle = (word.start + word.end) / 2
  const item = doc.items.find(entry => isTimed(entry) && entry.track === word.track && (isClip(entry) || mediaById(doc, entry.media)?.kind === 'audio') && middle >= entry.start && middle < entry.start + entry.length)
  if (!item || !isTimed(item)) return undefined
  return { media: item.media, start: timelineToSource(item, word.start), end: timelineToSource(item, word.end) }
}
