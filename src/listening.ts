// What the sound of a recording says about where it may be cut: how loud it is every 20 ms, where
// people sing or music leads, and where nothing is heard. Everything is in the recording's own time.

import type { CaptionWord } from './captions'
import type { Range } from './clip'

/** Seconds between two measurements of loudness. */
export const STEP = 0.02

export type Heard = {
  /** Loudness every 20 ms, 0 to 255 against its own loudest moment. */
  steps: Uint8Array
  /** Where people sing or music leads. */
  songs: readonly Range[]
  /** Second of the recording at which `steps` begins. */
  from: number
}

const levels = new WeakMap<Uint8Array, { speech: number; quiet: number; floor: number; steady: boolean }>()
/** How loud speech is in a recording, and below what it counts as quiet there. */
export function levelsOf(steps: Uint8Array) {
  const known = levels.get(steps)
  if (known) return known
  const counts = new Uint32Array(256)
  for (const step of steps) counts[step]++
  const at = (part: number) => {
    let left = steps.length * part
    for (let level = 0; level < 256; level++) { left -= counts[level]; if (left <= 0) return level }
    return 255
  }
  const speech = at(0.9)
  const floor = at(0.1)
  // Music or a loud room under the voice: then no moment is truly quiet, and cutting would make it jump.
  const steady = floor > speech * 0.3
  const result = { speech, floor, quiet: Math.min(speech * 0.3, Math.max(floor * 2, speech * 0.06)), steady }
  levels.set(steps, result)
  return result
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

/** `ranges` without the parts inside `blocks`. */
export function without(ranges: readonly Range[], blocks: readonly Range[]): Range[] {
  let left = [...ranges]
  for (const block of blocks) left = left.flatMap(range => block.end <= range.start || block.start >= range.end ? [range]
    : [{ start: range.start, end: block.start }, { start: block.end, end: range.end }].filter(part => part.end > part.start))
  return left
}
export const touches = (ranges: readonly Range[], range: Range, near = 0) => ranges.some(other => other.start < range.end + near && other.end > range.start - near)

/** Moments are judged with this many seconds on either side, because one held vowel is not a song. */
const AROUND = 5
/** Shorter than this it is a sung word or a jingle. */
const SHORTEST = 5
/** A break this short is a breath between two lines; a longer one still belongs when hardly anything is said in it. */
const BREAK = 5
const INTERLUDE = 15

/**
 * Where people sing or music leads, from three bytes for every second: how much of it has a clear
 * pitch, how much is inside a held note, and how much has tones that stand still. A voice that sings
 * holds its notes. A band or a crowd hides the voice but leaves standing tones, and so does soft music
 * under a talk; there the words tell them apart, because lyrics come far slower than speech.
 */
export function songsIn(notes: Uint8Array, words: readonly CaptionWord[], from = 0): Range[] {
  const count = Math.floor(notes.length / 3)
  const spoken = new Float64Array(count)
  for (const word of words) {
    const at = Math.floor(word.start - from)
    // A line without word times still holds all of its words.
    if (at >= 0 && at < count) spoken[at] += word.text.trim().split(/\s+/).length
  }
  const found: Range[] = []
  for (let second = 0; second < count; second++) {
    const [first, last] = [Math.max(0, second - AROUND), Math.min(count - 1, second + AROUND)]
    let voiced = 0, held = 0, still = 0, said = 0
    for (let at = first; at <= last; at++) { voiced += notes[at * 3]; held += notes[at * 3 + 1]; still += notes[at * 3 + 2]; said += spoken[at] }
    const seconds = last - first + 1
    const pace = said / seconds
    const sings = voiced / seconds > 50 && held > voiced * 0.36 && pace < 2.2
    const plays = still / seconds > 70 && pace < 1.1
    if (sings || plays) found.push({ start: from + second, end: from + second + 1 })
  }
  const songs: Range[] = []
  for (const part of joinRanges(found, BREAK).filter(range => range.end - range.start >= SHORTEST)) {
    const last = songs.at(-1)
    const between = last ? part.start - last.end : Infinity
    if (last && between <= INTERLUDE && spoken.subarray(last.end - from, part.start - from).reduce((sum, words) => sum + words, 0) < between * 1.1) last.end = part.end
    else songs.push(part)
  }
  return songs
}

/** The parts of `range` in which nothing is heard, or only the music or hum that lies under everything. */
export function quietRuns({ steps, from }: Pick<Heard, 'steps' | 'from'>, range: Range): Range[] {
  const { quiet, floor, speech, steady } = levelsOf(steps)
  const most = steady ? floor + (speech - floor) * 0.25 : quiet
  const last = Math.min(steps.length, Math.floor((range.end - from) / STEP + 1e-6))
  const found: Range[] = []
  let begin = -1
  for (let at = Math.max(0, Math.ceil((range.start - from) / STEP - 1e-6)); at <= last; at++) {
    if (at < last && steps[at] <= most) { if (begin < 0) begin = at; continue }
    if (begin >= 0) found.push({ start: from + begin * STEP, end: from + at * STEP })
    begin = -1
  }
  // A click or a breath in a pause does not end it.
  return joinRanges(found, 0.07)
}

/** How much of a pause to leave. A longer one was meant to be felt, so more of it stays. */
export const breathOf = (length: number, least = 0.25) => Math.max(least, Math.min(1, length * 0.25))
