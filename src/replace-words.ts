// Finding words in what was said and writing them differently, for captions and transcripts.
// Only the wording changes: every word keeps its moment, so nothing on the timeline moves.

import type { CaptionCue, CaptionWord } from './captions.ts'

export type FindOptions = {
  /** Tell capital letters from small ones. */
  matchCase?: boolean
  /** Only whole words: “cat” does not find “catch”. */
  whole?: boolean
}
/** A match: the first and last word it touches, and what of those words lies outside it. */
type Match = { from: number; to: number; before: string; after: string }

const LETTER = "[\\p{L}\\p{N}'’]"
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** What was typed, as a pattern. Between two words any space or punctuation may stand. */
function patternOf(find: string, { matchCase, whole }: FindOptions): RegExp | null {
  const parts = find.trim().split(/\s+/).filter(Boolean).map(part => escaped(part).replace(/['’]/g, "['’]"))
  if (!parts.length) return null
  const body = parts.join("[^\\p{L}\\p{N}'’]+")
  return RegExp(whole ? `(?<!${LETTER})${body}(?!${LETTER})` : body, matchCase ? 'gu' : 'giu')
}

function matchesIn(texts: readonly string[], find: string, options: FindOptions): Match[] {
  const pattern = patternOf(find, options)
  if (!pattern) return []
  const words = texts.map(text => text.replace(/\s+/g, ' ').trim())
  const starts: number[] = []
  let length = 0
  for (const word of words) { starts.push(length); length += word.length + 1 }
  const found: Match[] = []
  let word = 0
  for (const hit of words.join(' ').matchAll(pattern)) {
    const end = hit.index + hit[0].length
    while (word + 1 < starts.length && starts[word + 1] <= hit.index) word++
    let to = word
    while (to + 1 < starts.length && starts[to + 1] < end) to++
    found.push({ from: word, to, before: words[word].slice(0, hit.index - starts[word]), after: words[to].slice(end - starts[to]) })
  }
  return found
}

/** Where words are found, as the first and last word of each place. */
export const findWords = (words: readonly { text: string }[], find: string, options: FindOptions = {}) =>
  matchesIn(words.map(word => word.text), find, options).map(({ from, to }) => ({ from, to }))

/** The words of a cue. One that was never timed word by word counts as evenly spoken. */
function wordsOf(cue: CaptionCue): CaptionWord[] {
  if (cue.words?.length) return cue.words
  const words = cue.text.split(/\s+/).filter(Boolean)
  const step = (cue.end - cue.start) / Math.max(1, words.length)
  return words.map((text, at) => ({ text, start: cue.start + step * at, end: cue.start + step * (at + 1) }))
}

/**
 * Writes what was found differently, exactly as typed. A phrase may run over two caption lines.
 * `at` limits it to the one place spoken at that moment. With nothing to put there, the words go
 * from the captions, and a line left empty goes with them; `gone` says which lines those were.
 */
export function replaceInCues(cues: readonly CaptionCue[], find: string, replacement: string, options: FindOptions & { at?: number } = {}): { cues: CaptionCue[]; count: number; gone: number[] } {
  const all = cues.flatMap((cue, line) => wordsOf(cue).map(word => ({ ...word, line })))
  const { at } = options
  const matches = matchesIn(all.map(word => word.text), find, options)
    .filter(({ from, to }) => at === undefined || (at >= all[from].start - 0.001 && at <= all[to].end + 0.001))
    .slice(0, at === undefined ? undefined : 1)
  if (!matches.length) return { cues: [...cues], count: 0, gone: [] }
  const lines = new Map<number, CaptionWord[]>()
  const put = (line: number, word: CaptionWord) => lines.set(line, [...lines.get(line) ?? [], word])
  const touched = new Set<number>()
  const fresh = replacement.replace(/\s+/g, ' ').trim()
  let next = 0
  for (let first = 0; first < matches.length;) {
    // Places that share a word are written together, or the second would undo the first.
    let last = first
    while (last + 1 < matches.length && matches[last + 1].from <= matches[last].to) last++
    const [from, to] = [matches[first].from, matches[last].to]
    for (; next < from; next++) put(all[next].line, all[next])
    let text = matches[first].before + fresh
    for (let index = first; index < last; index++) {
      const shared = all[matches[index].to].text.trim()
      text += shared.slice(shared.length - matches[index].after.length, matches[index + 1].before.length) + fresh
    }
    text += matches[last].after
    for (let index = from; index <= to; index++) touched.add(all[index].line)
    write(all.slice(from, to + 1), text.split(' ').filter(part => /[\p{L}\p{N}\p{S}]/u.test(part) || (part && fresh)), put)
    next = to + 1
    first = last + 1
  }
  for (; next < all.length; next++) put(all[next].line, all[next])
  return {
    count: matches.length,
    gone: [...touched].filter(line => !lines.has(line)),
    cues: cues.flatMap((cue, line) => {
      if (!touched.has(line)) return [cue]
      const words = (lines.get(line) ?? []).map(({ text, start, end }) => ({ text, start, end }))
      if (!words.length) return []
      const { words: timed, ...rest } = cue
      return [{ ...rest, text: words.map(word => word.text.trim()).join(' '), ...(timed?.length ? { words } : {}) }]
    }),
  }
}

/** Spreads the new words over the time the old ones were spoken in, leaving out any silence between them. */
function write(old: readonly (CaptionWord & { line: number })[], fresh: readonly string[], put: (line: number, word: CaptionWord) => void) {
  if (fresh.length === old.length) { old.forEach((word, at) => put(word.line, { ...word, text: fresh[at] })); return }
  let spoken = 0
  const spans = old.map(word => { const from = spoken; spoken += Math.max(0.001, word.end - word.start); return { word, from, to: spoken } })
  const step = spoken / fresh.length
  fresh.forEach((text, at) => {
    const [from, to] = [step * at, step * (at + 1)]
    const first = spans.find(span => from < span.to - 1e-6) ?? spans[spans.length - 1]
    // A phrase over two lines stays in the line each of its words begins in.
    const last = spans.filter(span => span.word.line === first.word.line && span.from < to - 1e-6).at(-1) ?? first
    put(first.word.line, { text, start: first.word.start + from - first.from, end: Math.min(last.word.end, last.word.start + to - last.from) })
  })
}
