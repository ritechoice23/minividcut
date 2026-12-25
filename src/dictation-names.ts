// The speech model takes no list of names to listen for, so names from the edit often come out as
// something that sounds alike. This finds those places and offers the name; the person decides.

import { isText, type EditDocument } from './edit-doc.ts'

export type NameFix = { heard: string; name: string; at: number }
const MAX_FIXES = 3
/** Shorter names are too close to ordinary words. */
const SHORTEST = 4

const spoken = (name: string) => name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_\-.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim()
const bare = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '')

/** Names a request about this edit is likely to use: its files, tracks and markers, and names said or shown in it. */
export function namesIn(doc: EditDocument): string[] {
  const files = doc.media.map(media => spoken(media.name))
  const labels = [...doc.tracks.map(track => track.name), ...(doc.markers ?? []).map(marker => marker.label)]
  const said = [...doc.media.flatMap(media => media.transcript.map(cue => cue.text)), ...doc.items.filter(isText).map(item => item.text)]
  // A capital inside a sentence is a name; the first word has one anyway.
  const names = said.flatMap(text => [...text.matchAll(/(?<=[\p{Ll},;] )\p{Lu}[\p{L}'’]+(?: \p{Lu}[\p{L}'’]+)*/gu)].map(match => match[0]))
  return [...new Map([...files, ...labels, ...names].filter((name): name is string => !!name && bare(name).length >= SHORTEST && /\p{L}{3}/u.test(name) && !/^(?:track|audio|captions?|video) ?\d*$/i.test(name)).map(name => [bare(name), name])).values()]
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, at) => at)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}
/** How a word sounds, roughly: letters that are heard alike become one, and vowels after the first are left out. */
const sound = (word: string) => {
  const same = word.replace(/ph/g, 'f').replace(/[ckq]+/g, 'k').replace(/[sz]+/g, 's').replace(/[dt]+/g, 't').replace(/[bp]+/g, 'b').replace(/[fvw]+/g, 'f').replace(/[iy]+/g, 'i').replace(/(.)\1+/g, '$1')
  return same.slice(0, 1) + same.slice(1).replace(/[aeiouh]/g, '')
}

/** Places in what was heard that are probably a name of this edit. */
export function nameFixes(text: string, names: readonly string[]): NameFix[] {
  const words = [...text.matchAll(/[\p{L}\p{N}'’]+/gu)].map(match => ({ at: match.index, end: match.index + match[0].length }))
  const known = new Set(names.map(bare))
  const found: (NameFix & { off: number })[] = []
  for (const name of names) {
    const wanted = bare(name)
    const parts = name.split(' ').length
    for (let from = 0; from < words.length; from++) for (let many = Math.max(1, parts - 1); many <= parts + 1 && from + many <= words.length; many++) {
      const heard = text.slice(words[from].at, words[from + many - 1].end)
      const got = bare(heard)
      if (known.has(got) || got.length < SHORTEST) continue
      const off = distance(got, wanted) / Math.max(got.length, wanted.length)
      if (off <= 0.2 || (off <= 0.45 && sound(got) === sound(wanted) && sound(wanted).length >= 3)) found.push({ heard, name, at: words[from].at, off })
    }
  }
  const kept: typeof found = []
  for (const fix of found.sort((a, b) => a.off - b.off)) if (!kept.some(other => fix.at < other.at + other.heard.length && other.at < fix.at + fix.heard.length)) kept.push(fix)
  return kept.slice(0, MAX_FIXES).sort((a, b) => a.at - b.at).map(({ heard, name, at }) => ({ heard, name, at }))
}

export const applyFix = (text: string, { heard, name }: NameFix) => text.replace(heard, () => name)
