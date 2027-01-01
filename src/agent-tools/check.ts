// Looks for mistakes in an edit the way a careful editor would before exporting. It works from
// the edit itself, so it is the same check whoever or whatever made the change.

import { sourceEnd } from '../edit-time.ts'
import { titleDrop, titleLook, titleSize } from '../edit-title-styles.ts'
import { captionLook } from '../edit-caption-look.ts'
import { editDuration, isClip, isText, isVisual, mediaById, trackCaptions, type ClipItem, type EditDocument, type TextItem } from '../edit-doc.ts'
import { wordsIn } from '../tighten.ts'
import type { Range } from '../clip'
import { joinRanges, touches } from '../listening.ts'
import { spokenWords } from './speech.ts'
import { voicesAndMusic, type Balance } from '../edit-balance.ts'
import type { Colour } from './picture.ts'
import { animates, restingPlace } from '../edit-motion.ts'
import { quietParts, type Sounds } from './sound.ts'

export type Problem = { kind: 'cut-word' | 'no-picture' | 'long-pause' | 'text-short' | 'text-wide' | 'text-overlap' | 'flash' | 'music-loud' | 'length' | 'tail' | 'text-off' | 'jump-cut' | 'same-length' | 'dark' | 'still' | 'uneven' | 'faint'; at: number; text: string }

const sec = (value: number) => `${(Math.round(value * 10) / 10).toFixed(1)}s`
/** A pause longer than this stands out in finished speech. */
const LONG_PAUSE = 1.5

/** Things worth a thought that are often meant to be so. They never hold up a finished request. */
const ADVICE = new Set<Problem['kind']>(['jump-cut', 'same-length', 'dark', 'still', 'uneven', 'faint'])
export const isAdvice = (problem: Problem) => ADVICE.has(problem.kind)

const endOf = (item: { start: number; length: number }) => item.start + item.length
/** Cuts within one shot, framed the same on both sides, that nothing covers. */
function bareCuts(doc: EditDocument): number[] {
  const seen = doc.items.filter(isVisual).filter(item => !doc.tracks.find(track => track.id === item.track)?.hidden)
  const level = (track: string) => doc.tracks.findIndex(entry => entry.id === track)
  const framing = (clip: ClipItem) => [clip.props?.x ?? 0, clip.props?.y ?? 0, clip.props?.scale ?? 100].map(Math.round).join()
  const clips = seen.filter(isClip)
  return clips.flatMap(clip => {
    const next = clips.find(other => other !== clip && other.track === clip.track && other.media === clip.media && Math.abs(other.start - endOf(clip)) < 0.02)
    if (!next || next.transition || framing(clip) !== framing(next) || animates(clip.props) || animates(next.props)) return []
    const jump = next.sourceStart - sourceEnd(clip)
    // Further apart it is most likely another shot of the same file.
    if (Math.abs(jump) < 0.1 || Math.abs(jump) > 60) return []
    const covered = seen.some(item => 'media' in item && level(item.track) > level(clip.track) && item.start <= next.start + 0.02 && endOf(item) > next.start + 0.05)
    return covered ? [] : [next.start]
  }).sort((a, b) => a - b)
}

const EVEN = 6
/** The longest run of shots that are all about the same length. */
function evenShots(doc: EditDocument): { start: number; end: number; count: number; length: number } | undefined {
  const main = doc.tracks.map(track => doc.items.filter(isClip).filter(clip => clip.track === track.id)).reduce((most, clips) => clips.length > most.length ? clips : most, [])
  const shots = [...main].sort((a, b) => a.start - b.start)
  let best: ClipItem[] = []
  let run: ClipItem[] = []
  for (const shot of shots) {
    if (run.length && (Math.abs(shot.length - run[0].length) > run[0].length * 0.1 || shot.start - endOf(run.at(-1)!) > 0.1)) run = []
    run = [...run, shot]
    if (run.length > best.length) best = run
  }
  return best.length < EVEN ? undefined : { start: best[0].start, end: endOf(best.at(-1)!), count: best.length, length: best[0].length }
}

/** What only shows when the footage itself is measured: nothing to see, nothing moving, voices far apart in volume. */
export async function checkFootage(doc: EditDocument, { colour, loudness, balance, stopped }: {
  colour?: (doc: EditDocument, clip: ClipItem) => Promise<Colour>
  loudness?: (doc: EditDocument, media: string) => Promise<number | null>
  balance?: (doc: EditDocument) => Promise<Balance>
  stopped: () => boolean
}): Promise<Problem[]> {
  const found: Problem[] = []
  const clips = doc.items.filter(isClip).filter(clip => clip.length >= 1 && !doc.tracks.find(track => track.id === clip.track)?.hidden && mediaById(doc, clip.media)?.kind === 'video')
  if (colour) for (const clip of [...clips].sort((a, b) => b.length - a.length).slice(0, MEASURED)) {
    if (stopped()) return found
    // One file that cannot be read says nothing about the others.
    const seen = await colour(doc, clip).catch(() => undefined)
    if (seen?.white !== undefined && seen.white < 14) found.push({ kind: 'dark', at: clip.start, text: `${clip.id} at ${sec(clip.start)} is almost completely black.` })
    else if (seen?.still && clip.length >= 5 && !clip.props?.freeze) found.push({ kind: 'still', at: clip.start, text: `Nothing moves in ${clip.id} for ${sec(clip.length)} from ${sec(clip.start)}. Fine for a slide or a screen, wrong if the camera froze.` })
  }
  if (loudness) {
    const voices = [...new Set(doc.items.flatMap(item => (item.kind === 'clip' || item.kind === 'audio') && !item.props?.muted && !doc.tracks.find(track => track.id === item.track)?.muted && mediaById(doc, item.media)?.transcript.length ? [item.media] : []))]
    const levels: { id: string; name: string; level: number }[] = []
    for (const id of voices.slice(0, 12)) {
      if (stopped()) return found
      const level = await loudness(doc, id).catch(() => null)
      const parts = doc.items.filter(item => 'media' in item && item.media === id && !item.props?.muted)
      if (level !== null) levels.push({ id, name: mediaById(doc, id)!.name, level: level + parts.reduce((sum, item) => sum + (item.props?.gain ?? 0), 0) / parts.length })
    }
    levels.sort((a, b) => a.level - b.level)
    const [low, high] = [levels[0], levels.at(-1)]
    if (low && high && high.level - low.level >= 5) found.push({ kind: 'uneven', at: 0, text: `“${high.name}” is ${Math.round(high.level - low.level)} dB louder than “${low.name}”. match-volume evens that out.` })
    if (high && high.level < -34) found.push({ kind: 'faint', at: 0, text: `The voice is very quiet, about ${Math.round(high.level)} LUFS. Raise it with the volume, or tell the person to level the sound when they export.` })
  }
  if (balance && !stopped()) {
    const { voice, music } = voicesAndMusic(doc)
    const close = voice.length && music.length ? (await balance(doc).catch(() => undefined))?.close ?? [] : []
    if (close.length) found.push({ kind: 'music-loud', at: close[0].start, text: `Music is too close to the voice in ${close.length} spoken stretch${close.length === 1 ? '' : 'es'}, first at ${sec(close[0].start)}. balance-music lowers it there.` })
  }
  return found
}
/** Clips looked at for one check, the longest first. */
const MEASURED = 20

const middleOf = (item: TextItem) => 50 + (item.props?.y ?? 0) + titleDrop(item.props?.title)
const heightOf = (item: TextItem, format: EditDocument['format']) => titleSize(item.props, format) / 480 * 100 * 1.2 * item.text.split('\n').length * (item.props?.scale ?? 100) / 100

export function checkEdit(doc: EditDocument, sounds: Sounds = new Map(), target?: number, songs: readonly Range[] = []): Problem[] {
  const found: Problem[] = []
  const add = (kind: Problem['kind'], at: number, text: string) => found.push({ kind, at, text })
  const total = editDuration(doc)
  const shown = (track: string) => !doc.tracks.find(entry => entry.id === track)?.hidden
  const pictures = doc.items.filter(isVisual).filter(item => shown(item.track))
  const clips = doc.items.filter(isClip)

  for (const clip of clips) {
    const media = mediaById(doc, clip.media)
    if (!media || clip.props?.muted || clip.props?.freeze || clip.props?.reverse || doc.tracks.find(track => track.id === clip.track)?.muted) continue
    const from = clip.sourceStart
    const to = sourceEnd(clip)
    const goesOn = (edge: number, time: number) => clips.some(other => other !== clip && other.media === clip.media && Math.abs(other.start - time) < 0.02 && Math.abs(other.sourceStart - edge) < 0.02)
    const cameFrom = (edge: number, time: number) => clips.some(other => other !== clip && other.media === clip.media && Math.abs(other.start + other.length - time) < 0.02 && Math.abs(sourceEnd(other) - edge) < 0.02)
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

  const bare = bareCuts(doc)
  if (bare.length) add('jump-cut', bare[0], `${bare.length} cut${bare.length === 1 ? '' : 's'} inside one shot with nothing over the join, so the picture jumps: ${bare.slice(0, 12).map(sec).join(', ')}${bare.length > 12 ? ' and more' : ''}. Common in talking videos; a cutaway or a slightly closer framing on one side hides the ones that stand out.`)
  const even = evenShots(doc)
  if (even) add('same-length', even.start, `The ${even.count} shots from ${sec(even.start)} to ${sec(even.end)} are all about ${sec(even.length)} long, which feels mechanical unless it follows a beat.`)

  const words = spokenWords(doc)
  if (words.length) {
    // The quiet around a song belongs to it.
    for (const part of quietParts(doc, sounds, LONG_PAUSE).parts) if (!touches(songs, part, 1)) add('long-pause', part.start, `It is silent from ${sec(part.start)} to ${sec(part.end)}. Leave it if the silence is meant.`)
  }

  const texts = doc.items.filter(isText).filter(item => shown(item.track) && !item.props?.sticker)
    // Judged where they come to rest, not where a move or keyframe has them for a moment.
    .map(item => ({ ...item, props: { ...item.props, ...restingPlace(doc, item) } }))
  const captions: Range[] = doc.tracks.filter(track => !track.hidden && !track.captionsHidden).flatMap(track => trackCaptions(doc, track.id).filter(cue =>
    clips.some(clip => clip.track === track.id && clip.props?.caption !== 'Off' && cue.start >= clip.start - 0.01 && cue.start < clip.start + clip.length)))
  // Bigger captions wrap. Low ones grow upwards and high ones downwards from where a single line sits.
  const bands = clips.filter(clip => clip.props?.caption !== 'Off').map(clip => {
    const { y, size } = captionLook(clip.props)
    const more = Math.max(0, size - 100) * 0.1
    return [y - 6 - (y < 40 ? 0 : more), y + 7 + (y > 60 ? 0 : more)]
  })
  for (const item of texts) {
    const letters = item.text.replace(/\s+/g, ' ').length
    const needed = 0.6 + letters / 18
    if (item.length < needed * 0.7) add('text-short', item.start, `“${item.text.slice(0, 40)}” (${item.id}) shows for ${sec(item.length)}; it takes about ${sec(needed)} to read.`)
    // A card breaks its lines and shrinks to stay inside the picture by itself.
    const card = !!titleLook(item.props?.title).card
    const longest = Math.max(...item.text.split('\n').map(line => line.length))
    const wide = longest * 0.55 * titleSize(item.props, doc.format) / 480 * (item.props?.scale ?? 100) / 100
    const room = 0.9 * (doc.format === 'portrait' ? 9 / 16 : 16 / 9)
    if (!card && wide > room * 1.3) add('text-wide', item.start, `“${item.text.slice(0, 40)}” (${item.id}) is too wide for the frame. Use a smaller size or break the line.`)
    const [middle, half] = [middleOf(item), heightOf(item, doc.format) / 2]
    const [across, wideHalf] = [50 + (item.props?.x ?? 0), Math.min(50, wide / (doc.format === 'portrait' ? 9 / 16 : 16 / 9) * 50)]
    if (!card && (middle - half < -2 || middle + half > 102 || across - wideHalf * 0.7 < -8 || across + wideHalf * 0.7 > 108)) add('text-off', item.start, `“${item.text.slice(0, 40)}” (${item.id}) runs over the edge of the frame. Move it inwards.`)
    if (bands.some(([top, bottom]) => middle + half > top && middle - half < bottom) && captions.some(cue => cue.start < item.start + item.length && cue.end > item.start)) add('text-overlap', item.start, `“${item.text.slice(0, 40)}” (${item.id}) sits on top of the captions.`)
    for (const other of texts) {
      if (other.id <= item.id || other.start >= item.start + item.length || other.start + other.length <= item.start) continue
      if (Math.abs(middleOf(other) - middle) < (heightOf(other, doc.format) / 2 + half) * 0.8 && Math.abs((other.props?.x ?? 0) - (item.props?.x ?? 0)) < 40) add('text-overlap', Math.max(item.start, other.start), `${item.id} and ${other.id} are texts on top of each other.`)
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
