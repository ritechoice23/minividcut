// What can be told from the loudness of the footage, measured every 20 ms: where nobody speaks,
// where a cut is least heard, and how two recordings of the same moment line up.

import type { Range } from '../clip'
import { isClip, timelineToSource, trackWords, type ClipItem, type EditDocument } from '../edit-doc.ts'
import { joinRanges, levelsOf, quietRuns, STEP, without } from '../listening.ts'

export { levelsOf, STEP }
/** Loudness of each media, 0 to 255 against its own loudest moment. Empty when it has no sound. */
export type Sounds = ReadonlyMap<string, Uint8Array>
/** Where people sing or music leads in each media, in its own time. */
export type Songs = ReadonlyMap<string, readonly Range[]>

const rateOf = (clip: ClipItem) => clip.props?.rate ?? 1
const heard = (doc: EditDocument) => doc.items.filter(isClip).filter(clip => !clip.props?.muted && !clip.props?.freeze && !clip.props?.reverse && !doc.tracks.find(track => track.id === clip.track)?.muted)

function overlapOf(a: readonly Range[], b: readonly Range[]): Range[] {
  return a.flatMap(one => b.flatMap(two => {
    const range = { start: Math.max(one.start, two.start), end: Math.min(one.end, two.end) }
    return range.end > range.start ? [range] : []
  }))
}

function quietIn(clip: ClipItem, steps: Uint8Array, within: Range = { start: 0, end: Infinity }): Range[] {
  if (levelsOf(steps).steady) return []
  const rate = rateOf(clip)
  const [from, to] = [Math.max(0, within.start - clip.start), Math.min(clip.length, within.end - clip.start)]
  return quietRuns({ steps, from: 0 }, { start: clip.sourceStart + from * rate, end: clip.sourceStart + to * rate })
    .map(part => ({ start: clip.start + (part.start - clip.sourceStart) / rate, end: clip.start + (part.end - clip.sourceStart) / rate }))
}

/** Where people sing or music leads, as the edit plays now. */
export function songParts(doc: EditDocument, songs: Songs): Range[] {
  return joinRanges(heard(doc).flatMap(clip => (songs.get(clip.media) ?? []).flatMap(song => {
    const [start, end] = [song.start, song.end].map(time => clip.start + (time - clip.sourceStart) / rateOf(clip))
    const range = { start: Math.max(clip.start, start), end: Math.min(clip.start + clip.length, end) }
    return range.end > range.start ? [range] : []
  })), 0.05)
}

/** What fills a stretch without words. */
export function stretchOf(doc: EditDocument, sounds: Sounds, songs: readonly Range[], range: Range): 'song' | 'silence' | 'sound' | 'unknown' {
  const length = range.end - range.start
  const total = (parts: readonly Range[]) => parts.reduce((sum, part) => sum + part.end - part.start, 0)
  if (total(overlapOf(songs, [range])) > length * 0.5) return 'song'
  const clips = heard(doc).filter(clip => clip.start < range.end && clip.start + clip.length > range.start)
  if (clips.some(clip => { const steps = sounds.get(clip.media); return !steps?.length || levelsOf(steps).steady })) return 'unknown'
  const loud = without([range], joinRanges(clips.flatMap(clip => quietIn(clip, sounds.get(clip.media)!, range)), 0.1))
  return total(loud) > Math.max(0.6, length * 0.25) ? 'sound' : 'silence'
}

/** Stretches of the edit where no footage makes a sound and no word is spoken, at least `least` seconds long. */
export function quietParts(doc: EditDocument, sounds: Sounds, least: number): { parts: Range[]; unsure: string[] } {
  const unsure = new Set<string>()
  const clips = heard(doc)
  let parts: Range[] | undefined
  for (const track of doc.tracks) {
    const mine = clips.filter(clip => clip.track === track.id)
    if (!mine.length) continue
    const quiet = mine.flatMap(clip => {
      const steps = sounds.get(clip.media)
      if (!steps?.length || levelsOf(steps).steady) { unsure.add(clip.media); return [] }
      return quietIn(clip, steps)
    })
    // Where this track has no footage it makes no sound either.
    const open = without([{ start: 0, end: Infinity }], mine.map(clip => ({ start: clip.start, end: clip.start + clip.length })))
    // Steps are 20 ms, so a pause that runs over the join of two clips may miss a little there.
    const here = joinRanges([...quiet, ...open], 0.045)
    parts = parts ? overlapOf(parts, here) : here
  }
  if (!parts) return { parts: [], unsure: [] }
  const covered = joinRanges(clips.map(clip => ({ start: clip.start, end: clip.start + clip.length })), 0.001)
  const words = doc.tracks.filter(track => !track.muted).flatMap(track => trackWords(doc, track.id)).map(word => {
    const edge = (word.end - word.start) * 0.2
    return { start: word.start + edge, end: word.end - edge }
  })
  return { parts: without(overlapOf(parts, covered), words).filter(part => part.end - part.start >= least).sort((a, b) => a.start - b.start), unsure: [...unsure] }
}

/** Loudness over a stretch in `count` parts, 0 to 1: of the edit as it plays, or of one file in its own time. */
export function loudnessOver(doc: EditDocument, sounds: Sounds, range: Range, count: number, media?: string): number[] {
  const clips = heard(doc)
  const loud = (id: string, time: number) => { const steps = sounds.get(id); return steps?.length ? (steps[Math.floor(time / STEP)] ?? 0) / 255 : 0 }
  return Array.from({ length: count }, (_, part) => {
    let most = 0
    for (let probe = 0; probe < 4; probe++) {
      const time = range.start + (range.end - range.start) * (part + (probe + 0.5) / 4) / count
      if (media) most = Math.max(most, loud(media, time))
      else for (const clip of clips) if (time >= clip.start && time < clip.start + clip.length) most = Math.max(most, loud(clip.media, timelineToSource(clip, time)))
    }
    return most
  })
}

/** The moment within `search` where a cut is heard least, close to `wanted` when several are as good. */
export function quietestMoment(doc: EditDocument, sounds: Sounds, track: string, wanted: number, search: Range): number {
  let best = wanted
  let cost = Infinity
  for (let time = search.start; time <= search.end + 1e-6; time += STEP / 2) {
    const clip = doc.items.find((item): item is ClipItem => isClip(item) && item.track === track && time >= item.start && time < item.start + item.length)
    const steps = clip && sounds.get(clip.media)
    if (!clip || !steps?.length) continue
    // Its neighbours count too, so a cut keeps a little distance from the edge of a sound.
    const at = Math.min(steps.length - 1, Math.floor(timelineToSource(clip, time) / STEP + 1e-6))
    const loud = Math.max(steps[at], steps[at - 1] ?? 0, steps[at + 1] ?? 0) / Math.max(1, levelsOf(steps).speech)
    const price = loud + Math.abs(time - wanted) * 0.6
    if (price < cost) { cost = price; best = time }
  }
  return Math.round(best * 1000) / 1000
}

const shape = (steps: Uint8Array, group: number) => {
  const out = new Float32Array(Math.floor(steps.length / group))
  for (let at = 0; at < out.length; at++) {
    let sum = 0
    for (let step = 0; step < group; step++) sum += steps[at * group + step]
    out[at] = Math.log1p(sum / group)
  }
  return out
}
function match(a: Float32Array, b: Float32Array, from: number, size: number, shift: number) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0
  for (let at = 0; at < size; at++) {
    const x = a[from + at + shift], y = b[from + at]
    if (x === undefined || y === undefined) continue
    n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y
  }
  if (n < size * 0.6) return 0
  const spread = Math.sqrt((saa - sa * sa / n) * (sbb - sb * sb / n))
  return spread > 0 ? (sab - sa * sb / n) / spread : 0
}

/** Seconds to add to a time in `other` to get the same moment in `main`, or null when they do not clearly match. */
export function soundOffset(main: Uint8Array, other: Uint8Array): number | null {
  // A minute of the shorter one is looked for in the longer one, so that it is most likely there.
  if (other.length > main.length) { const back = soundOffset(other, main); return back === null ? null : -back }
  const coarse = 5
  const [a, b] = [shape(main, coarse), shape(other, coarse)]
  const size = Math.min(600, a.length, b.length)
  if (size < 30) return null
  // The liveliest minute says the most.
  let from = 0
  let lively = -1
  for (let start = 0; start + size <= b.length; start += Math.max(1, Math.floor(size / 2))) {
    const part = b.subarray(start, start + size)
    const mean = part.reduce((sum, value) => sum + value, 0) / size
    const spread = part.reduce((sum, value) => sum + (value - mean) ** 2, 0)
    if (spread > lively) { lively = spread; from = start }
  }
  let best = 0, score = -1
  const scores: [number, number][] = []
  for (let shift = -from - Math.floor(size * 0.4); shift < a.length - from - Math.floor(size * 0.6); shift++) {
    const value = match(a, b, from, size, shift)
    scores.push([shift, value])
    if (value > score) { score = value; best = shift }
  }
  const rival = scores.reduce((top, [shift, value]) => Math.abs(shift - best) > 10 ? Math.max(top, value) : top, -1)
  if (score < 0.6 || score - rival < 0.08) return null
  const [fa, fb] = [shape(main, 1), shape(other, 1)]
  let fine = best * coarse
  score = -1
  for (let shift = best * coarse - coarse * 2; shift <= best * coarse + coarse * 2; shift++) {
    const value = match(fa, fb, from * coarse, size * coarse, shift)
    if (value > score) { score = value; fine = shift }
  }
  return Math.round(fine * STEP * 1000) / 1000
}
