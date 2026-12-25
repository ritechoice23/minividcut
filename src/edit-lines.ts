// Lines the person records again, or for the first time. The new words go where they were asked for,
// and what was said there before is silenced.

import { addMedia, addTrack, isClip, isTimed, laneOf, mediaById, placeMedia, splitAt, type EditDocument, type Item, type Media, type Timed } from './edit-doc.ts'
import { MAX_LINES, MAX_LINE_SECONDS, MAX_LINE_TEXT, type Line } from './edit-line-type.ts'
import { setProps } from './edit-render.ts'
import { sourceRange } from './edit-time.ts'
import { levelsOf, STEP } from './listening.ts'

const EDGE = 0.05
const end = (item: { start: number; length: number }) => item.start + item.length
const withLines = (doc: EditDocument, lines: Line[]): EditDocument => ({ ...doc, lines: lines.length ? lines : undefined, updatedAt: Date.now() })

export function askLine(doc: EditDocument, { text, at, until }: Omit<Line, 'id'>): EditDocument {
  const words = text.replace(/\s+/g, ' ').trim()
  if (!words) throw Error('Say which words to record.')
  if (words.length > MAX_LINE_TEXT) throw Error(`A line can have at most ${MAX_LINE_TEXT} characters. Ask for it in parts.`)
  if (until !== undefined && (until - at < 0.2 || until - at > MAX_LINE_SECONDS)) throw Error(`The words to replace must last between 0.2 and ${MAX_LINE_SECONDS} seconds.`)
  const lines = doc.lines ?? []
  if (lines.length >= MAX_LINES) throw Error(`${MAX_LINES} lines are waiting already. Record or remove some first.`)
  const id = `v${Math.max(0, ...lines.map(line => Number(line.id.slice(1)))) + 1}`
  return withLines(doc, [...lines, { id, text: words, at, ...(until !== undefined && { until }) }].sort((a, b) => a.at - b.at))
}
export function dropLine(doc: EditDocument, id: string): EditDocument {
  if (!doc.lines?.some(line => line.id === id)) throw Error(`There is no line ${id}.`)
  return withLines(doc, doc.lines.filter(line => line.id !== id))
}

/** Where the talking in a take begins and ends, so the silence around it is left out. */
export function takeSpan(steps: Uint8Array | undefined, duration: number): { from: number; length: number } {
  if (!steps?.length || levelsOf(steps).steady) return { from: 0, length: duration }
  const loud = Math.max(...steps) * 0.45
  // A click of the mouse is over at once, while a word is not.
  const speaks = (at: number) => steps[at] >= loud && [1, 2, 3].every(next => (steps[at + next] ?? 0) >= loud * 0.7)
  let [first, last] = [0, steps.length - 1]
  while (first < steps.length && !speaks(first)) first++
  while (last > first && steps[last] < loud) last--
  if (last <= first) return { from: 0, length: duration }
  const from = Math.max(0, first * STEP - 0.12)
  return { from, length: Math.max(0.2, Math.min(duration, (last + 1) * STEP + 0.18) - from) }
}

/** Speech from a video, whether still in the clip or taken out of it. Music and earlier takes are left alone. */
const speech = (doc: EditDocument, item: Item): item is Timed => isTimed(item) && !item.props?.muted && !item.props?.freeze && mediaById(doc, item.media)?.kind === 'video'
  && !doc.tracks.find(track => track.id === item.track)?.muted

/** The recording that is heard where a line goes, or else the first one, for matching how loud it is. */
export function besideLine(doc: EditDocument, line: Pick<Line, 'at'>): { media: Media; start: number; seconds: number } | undefined {
  const items = doc.items.filter(item => speech(doc, item)) as Timed[]
  const item = items.find(item => item.start <= line.at + 0.1 && end(item) > line.at) ?? items[0]
  if (!item) return undefined
  const range = sourceRange(item)
  return { media: mediaById(doc, item.media)!, start: range.start, seconds: Math.min(120, Math.max(0.5, range.end - range.start)) }
}

/** The captions follow the new words, unless the old ones are still heard somewhere else in the edit. */
function reword(doc: EditDocument, item: Timed, text: string): EditDocument {
  const media = mediaById(doc, item.media)!
  const range = sourceRange(item)
  const elsewhere = doc.items.some(other => other.id !== item.id && speech(doc, other) && other.media === item.media && sourceRange(other).start < range.end - EDGE && sourceRange(other).end > range.start + EDGE)
  if (elsewhere || media.language || !media.transcript.length) return doc
  const inside = (word: { start: number; end: number }) => { const middle = (word.start + word.end) / 2; return middle >= range.start && middle < range.end }
  const fresh = text.split(' ')
  const step = (range.end - range.start) / fresh.length
  let placed = false
  const transcript = media.transcript.flatMap(cue => {
    if (!cue.words?.some(inside)) return [cue]
    const first = cue.words.findIndex(inside)
    const added = placed ? [] : fresh.map((word, at) => ({ text: word, start: range.start + step * at, end: range.start + step * (at + 1) }))
    placed = true
    const words = [...cue.words.slice(0, first), ...added, ...cue.words.slice(first).filter(word => !inside(word))]
    return words.length ? [{ ...cue, words, text: words.map(word => word.text.trim()).join(' '), start: Math.min(cue.start, words[0].start), end: Math.max(cue.end, words.at(-1)!.end) }] : []
  })
  return placed ? { ...doc, media: doc.media.map(entry => entry === media ? { ...entry, transcript } : entry) } : doc
}

/** Puts a recorded take where its line was asked for. `over` is how far it runs past the words it replaces. */
export function placeLine(doc: EditDocument, id: string, file: Omit<Media, 'id' | 'transcript'>, take: { from: number; length: number; gain?: number }): { doc: EditDocument; id: string; over: number } {
  const line = doc.lines?.find(entry => entry.id === id)
  if (!line) throw Error('This line was already recorded or removed.')
  let next = doc
  if (line.until !== undefined) {
    const until = line.until
    for (const time of [line.at, until]) for (const item of next.items) if (speech(next, item) && item.start < time && end(item) > time) next = splitAt(next, item.id, time)
    for (const item of next.items) {
      const middle = item.start + item.length / 2
      if (!speech(next, item) || middle <= line.at || middle >= until) continue
      if (isClip(item)) next = reword(next, item, line.text)
      next = setProps(next, item.id, { muted: true })
    }
  }
  const added = addMedia(next, file)
  if (!added) throw Error('This edit cannot take more files.')
  next = added.doc
  const free = [...next.tracks].reverse().find(track => !track.locked && !track.muted && !track.hidden && !next.items.some(item => item.track === track.id && laneOf(item) === 'audio' && item.start < line.at + take.length && end(item) > line.at))
  const track = free ? { doc: next, id: free.id } : addTrack(next)
  if (!track) throw Error('Remove a track before placing the recording.')
  const placed = placeMedia(track.doc, added.id, { track: track.id, start: line.at })
  if (!placed) throw Error('The recording could not be placed.')
  next = { ...placed.doc, items: placed.doc.items.map(item => item.id === placed.id && item.kind === 'audio' ? { ...item, start: line.at, sourceStart: take.from, length: take.length } : item) }
  if (take.gain) next = setProps(next, placed.id, { gain: Math.max(-60, Math.min(12, Math.round(take.gain * 2) / 2)) })
  return { doc: dropLine(next, id), id: placed.id, over: line.until === undefined ? 0 : Math.max(0, take.length - (line.until - line.at)) }
}

const letters = (text: string) => text.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean)
/** Whether what was heard in a take is close enough to the words that were asked for. Listening makes small mistakes of its own. */
export function saidIt(wanted: string, heard: string): boolean {
  const [a, b] = [letters(wanted), letters(heard)]
  if (!a.length) return true
  let row = Array.from({ length: b.length + 1 }, (_, at) => at)
  a.forEach((word, i) => { row = row.reduce<number[]>((now, _, j) => [...now, j ? Math.min(row[j] + 1, now[j - 1] + 1, row[j - 1] + (word === b[j - 1] ? 0 : 1)) : i + 1], []) })
  return row[b.length] <= Math.max(a.length < 3 ? 0 : 1, Math.floor(a.length * 0.2))
}
