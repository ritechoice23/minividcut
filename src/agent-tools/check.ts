// Looks for mistakes in an edit the way a careful editor would before exporting. It works from
// the edit itself, so it is the same check whoever or whatever made the change.

import { editDuration, isClip, isText, isVisual, mediaById, trackCaptions, type EditDocument, type TextItem } from '../edit-doc.ts'
import { wordsIn } from '../tighten.ts'
import type { Range } from '../clip'
import { joinRanges, spokenWords } from './speech.ts'
import { quietParts, type Sounds } from './sound.ts'

export type Problem = { kind: 'cut-word' | 'no-picture' | 'long-pause' | 'text-short' | 'text-wide' | 'text-overlap' | 'flash' | 'music-loud' | 'length' | 'tail'; at: number; text: string }

const sec = (value: number) => `${(Math.round(value * 10) / 10).toFixed(1)}s`
/** A pause longer than this stands out in finished speech. */
const LONG_PAUSE = 1.5

const middleOf = (item: TextItem) => 50 + (item.props?.y ?? 0) + (item.props?.title === 'Lower third' ? 30 : 0)
const heightOf = (item: TextItem) => (item.props?.size ?? 56) / 480 * 100 * 1.2 * item.text.split('\n').length * (item.props?.scale ?? 100) / 100

export function checkEdit(doc: EditDocument, sounds: Sounds = new Map(), target?: number): Problem[] {
  const found: Problem[] = []
  const add = (kind: Problem['kind'], at: number, text: string) => found.push({ kind, at, text })
  const total = editDuration(doc)
  const shown = (track: string) => !doc.tracks.find(entry => entry.id === track)?.hidden
  const pictures = doc.items.filter(isVisual).filter(item => shown(item.track))
  const clips = doc.items.filter(isClip)

  for (const clip of clips) {
    const media = mediaById(doc, clip.media)
    if (!media || clip.props?.muted || clip.props?.freeze || clip.props?.reverse || doc.tracks.find(track => track.id === clip.track)?.muted) continue
    const rate = clip.props?.rate ?? 1
    const from = clip.sourceStart
    const to = from + clip.length * rate
    const goesOn = (edge: number, time: number) => clips.some(other => other !== clip && other.media === clip.media && Math.abs(other.start - time) < 0.02 && Math.abs(other.sourceStart - edge) < 0.02)
    const cameFrom = (edge: number, time: number) => clips.some(other => other !== clip && other.media === clip.media && Math.abs(other.start + other.length - time) < 0.02 && Math.abs(other.sourceStart + other.length * (other.props?.rate ?? 1) - edge) < 0.02)
    // Word times are only good to about a tenth of a second, so only a word cut well inside counts.
    for (const word of wordsIn(media.transcript, { start: from, end: to })) {
      if (/\S\s+\S/.test(word.text.trim())) continue
      if (word.start < from - 0.1 && word.end > from + 0.1 && !cameFrom(from, clip.start)) add('cut-word', clip.start, `“${word.text.trim()}” is cut in half where ${clip.id} starts, at ${sec(clip.start)}.`)
      if (word.start < to - 0.1 && word.end > to + 0.1 && !goesOn(to, clip.start + clip.length)) add('cut-word', clip.start + clip.length, `“${word.text.trim()}” is cut in half where ${clip.id} ends, at ${sec(clip.start + clip.length)}.`)
    }
  }

  if (pictures.length) {
    let reached = 0
    for (const range of joinRanges(pictures.map(item => ({ start: item.start, end: item.start + item.length })), 0.02)) {
      if (range.start - reached > 0.04) add('no-picture', reached, `Nothing is on screen from ${sec(reached)} to ${sec(range.start)}.`)
      reached = range.end
    }
    if (total - reached > 0.1) add('tail', reached, `The picture ends at ${sec(reached)} but something else goes on until ${sec(total)}.`)
    // A flash is only seen when nothing covers it and what follows is another picture.
    for (const item of pictures) if (item.length < 0.25) add('flash', item.start, `${item.id} is on screen for only ${item.length.toFixed(2)}s, at ${sec(item.start)}.`)
  }

  const words = spokenWords(doc)
  if (words.length) {
    for (const part of quietParts(doc, sounds, LONG_PAUSE).parts) add('long-pause', part.start, `Nobody speaks from ${sec(part.start)} to ${sec(part.end)}.`)
  }

  const texts = doc.items.filter(isText).filter(item => shown(item.track) && !item.props?.sticker)
  const captions: Range[] = doc.tracks.filter(track => !track.hidden).flatMap(track => trackCaptions(doc, track.id).filter(cue =>
    clips.some(clip => clip.track === track.id && clip.props?.caption !== 'Off' && cue.start >= clip.start - 0.01 && cue.start < clip.start + clip.length)))
  for (const item of texts) {
    const letters = item.text.replace(/\s+/g, ' ').length
    const needed = 0.6 + letters / 18
    if (item.length < needed * 0.7) add('text-short', item.start, `“${item.text.slice(0, 40)}” (${item.id}) shows for ${sec(item.length)}; it takes about ${sec(needed)} to read.`)
    const longest = Math.max(...item.text.split('\n').map(line => line.length))
    const wide = longest * 0.55 * (item.props?.size ?? 56) / 480 * (item.props?.scale ?? 100) / 100
    const room = 0.9 * (doc.format === 'portrait' ? 9 / 16 : 16 / 9)
    if (wide > room * 1.3) add('text-wide', item.start, `“${item.text.slice(0, 40)}” (${item.id}) is too wide for the frame. Use a smaller size or break the line.`)
    const [middle, half] = [middleOf(item), heightOf(item) / 2]
    if (middle + half > 78 && middle - half < 91 && captions.some(cue => cue.start < item.start + item.length && cue.end > item.start)) add('text-overlap', item.start, `“${item.text.slice(0, 40)}” (${item.id}) sits on top of the captions.`)
    for (const other of texts) {
      if (other.id <= item.id || other.start >= item.start + item.length || other.start + other.length <= item.start) continue
      if (Math.abs(middleOf(other) - middle) < (heightOf(other) / 2 + half) * 0.8 && Math.abs((other.props?.x ?? 0) - (item.props?.x ?? 0)) < 40) add('text-overlap', Math.max(item.start, other.start), `${item.id} and ${other.id} are texts on top of each other.`)
    }
  }

  for (const item of doc.items) {
    if (item.kind !== 'audio' || item.props?.muted || item.props?.duck || (item.props?.gain ?? 0) <= -18) continue
    const media = mediaById(doc, item.media)
    if (!media || media.kind !== 'audio' || media.transcript.length || item.length < 5) continue
    if (words.some(word => word.start < item.start + item.length && word.end > item.start)) add('music-loud', item.start, `${item.id} (${media.name}) plays at full level under speech. Lower it with set-ducking.`)
  }

  if (target && Math.abs(total - target) > Math.max(2, target * 0.1)) add('length', total, `The edit is ${sec(total)} long; ${sec(target)} was asked for.`)
  return found.sort((a, b) => a.at - b.at)
}
