// The Edits tab's document: a small multi-track timeline that both the AI and the
// person edit. Everything is pure (a function takes a document and returns a new
// one) so it can be tested without the app. Times are in seconds.
//
// An edit owns a pool of media (videos, sounds, pictures) and any number of
// tracks. A track is a stack of lanes: Video (footage, pictures), Audio (the
// footage's own sound and any sound laid on the track), Captions (the words of the
// track's footage, drawn from its transcript) and Text (pop-ups). Items are placed
// on a lane of a track, never on top of another item of the same lane, and a
// higher track covers a lower one in the picture.

import { readMaster, type Master } from './edit-master.ts'
import { keepTables, tablesFor } from './grade/table.ts'
import type { CaptionCue, CaptionWord } from './captions'
import { MARK_STATES, MAX_MARKS, type Mark, type MarkState } from './shared/marks.ts'
import type { Range } from './clip'
import { normalizeDesignLayers, DESIGN_MAX_LAYERS, type DesignLayer } from './design-layers.ts'
import { EFFECTS, TRANSITIONS, type EffectKind, type TransitionKind } from './edit-effects.ts'
import { SHAPES, type ShapeKind } from './edit-shapes.ts'
import { properties, type Props } from './edit-properties.ts'
import { animates, firstMotion, laterMotion, settleMotion, withoutMotion } from './edit-motion.ts'
import { parseLines, type Line } from './edit-line-type.ts'
import { laterLevels } from './edit-levels.ts'
import { parsePost, parseThumbs, type Post, type Thumb } from './edit-post.ts'
import { elapsedAt, laterSpeeds, played, sourceAt, sourceEnd, sourceRange, timelineAt } from './edit-time.ts'
import { isWholeCaption, wordsIn } from './tighten.ts'
import { arranged, readBy, type StyledBy } from './styles/place.ts'
import { captionLook } from './edit-caption-look.ts'
import { phrases } from './styles/rows.ts'
import { breaksAt, momentOf, readBreaks, readCards, readMoments, type Break, type Cards, type Moment } from './styles/moments.ts'
import { readFonts, type OwnFont } from './styles/font-names.ts'

/** 5 marks what an edit style put there. 6 adds grades, the master and what stands behind a person. 7 adds removed objects. */
export const EDIT_VERSION = 7
export const MAX_EDIT_ITEMS = 2000
export const MAX_EDIT_MEDIA = 60
export const MAX_EDIT_TRACKS = 12
export const MAX_EDIT_NAME = 80
export const MAX_TEXT = 200
/** Pieces shorter than this are dropped when a cut leaves them behind. */
export const MIN_ITEM = 0.04
export const DEFAULT_TEXT_LENGTH = 2.5
export const DEFAULT_IMAGE_LENGTH = 4
export const MAX_TRANSITION = 1.5
export const MIN_TRANSITION = 0.1
export const DEFAULT_TRANSITION = 0.3

export { EFFECTS, TRANSITIONS, type EffectKind, type TransitionKind } from './edit-effects.ts'
export { SHAPES, type ShapeKind } from './edit-shapes.ts'
export type MediaKind = 'video' | 'audio' | 'image'
export type Lane = 'video' | 'audio' | 'captions' | 'text'

const EFFECT_KINDS = new Set<string>(EFFECTS.map(item => item.kind))
const TRANSITION_KINDS = new Set<string>(TRANSITIONS.map(item => item.kind))
const MEDIA_KINDS = new Set<string>(['video', 'audio', 'image'])

export type Media = {
  id: string
  kind: MediaKind
  path: string
  name: string
  duration: number
  width: number
  height: number
  /** What was said, in the media's own time. Captions and the words lane are drawn from it. */
  transcript: CaptionCue[]
  translations?: {language:string; cues:CaptionCue[]}[]
  language?:string
  /** A copy the app can play smoothly, when one was made. */
  previewPath?: string
  /** How to credit the author, for a sound that needs it. Written next to every export that uses it. */
  credit?: string
  /** Size and last-changed time of the file as it was read. Derived analysis is
   * keyed on these, so a source replaced in place is measured again. */
  bytes?: number
  modified?: number
}
/** `captionsHidden` leaves the captions out of the video. Their words stay on the track, to edit, search and cut by. */
export type Track = { id: string; name: string; locked?:boolean; muted?:boolean; hidden?:boolean; captionsHidden?:boolean }
export type TrackSwitch = 'locked' | 'hidden' | 'muted' | 'captionsHidden'
export type Transition = { kind: TransitionKind; length: number }

type Placed = { link?:string; props?:Props; by?:StyledBy; id: string; track: string; start: number; length: number }
/** Footage. `sourceStart` is where in the media this stretch begins. */
export type ClipItem = Placed & { kind: 'clip'; media: string; sourceStart: number; effects: EffectKind[]; transition?: Transition; design?: DesignLayer[] }
export type ImageItem = Placed & { kind: 'image'; media: string; effects: EffectKind[]; transition?: Transition }
export type AudioItem = Placed & { kind: 'audio'; media: string; sourceStart: number; loop?: boolean }
export type TextItem = Placed & { kind: 'text'; text: string }
/** A flat colour, or a blend from one colour to another along an angle (degrees, 0 = left to right). */
export type Paint = { kind: 'solid'; color: string } | { kind: 'gradient'; from: string; to: string; angle: number; /** How solid each end is, in percent; 100 when it is not said. */ fromOpacity?: number; toOpacity?: number }
/** A drawn shape. `width` and `height` are percentages of the frame; `sides` matters for polygons and stars. */
export type ShapeItem = Placed & { kind: 'shape'; shape: ShapeKind; width: number; height: number; sides: number; corner: number; fill: Paint; stroke?: { color: string; width: number } }
export type LayerEffect = 'blur' | 'black-white' | 'warm' | 'cool' | 'dim' | 'brighten' | 'vivid' | 'invert'
export const LAYER_EFFECTS: readonly { kind: LayerEffect; label: string; hint: string }[] = [
  { kind: 'blur', label: 'Blur', hint: 'Softens everything beneath' },
  { kind: 'black-white', label: 'Black & white', hint: 'Removes the color beneath' },
  { kind: 'warm', label: 'Warm tint', hint: 'A golden cast over everything beneath' },
  { kind: 'cool', label: 'Cool tint', hint: 'A blue cast over everything beneath' },
  { kind: 'dim', label: 'Dim', hint: 'Darkens everything beneath' },
  { kind: 'brighten', label: 'Brighten', hint: 'Lifts everything beneath' },
  { kind: 'vivid', label: 'Vivid', hint: 'More contrast and color beneath' },
  { kind: 'invert', label: 'Invert', hint: 'Flips the colors beneath' },
]
/** A layer that changes the picture of everything under it, for as long as it lasts. `amount` is 0 to 100. */
export type LayerItem = Placed & { kind: 'layer'; effect: LayerEffect; amount: number }
export type Item = ClipItem | ImageItem | AudioItem | TextItem | ShapeItem | LayerItem
type Visual = ClipItem | ImageItem
export type Timed = ClipItem | AudioItem

export type EditFormat = 'portrait' | 'landscape'
/** A named point on the timeline, for jumping and snapping. */
export type Marker = Mark
export const MAX_MARKERS = MAX_MARKS
export const MARKER_COLORS = ['#cefa72', '#ff7a59', '#6cc4ff', '#f5c542', '#d28bff'] as const
export type EditDocument = {
  version: typeof EDIT_VERSION
  id: string
  name: string
  format: EditFormat
  media: Media[]
  tracks: Track[]
  items: Item[]
  markers?: Marker[]
  /** The words for posting it, and the designs of its thumbnail. */
  post?: Post
  thumbs?: Thumb[]
  /** Lines waiting to be recorded. */
  lines?: Line[]
  /** Spoken words that show as a card, where caption lines break, and how each kind of card looks here. */
  moments?: Moment[]
  breaks?: Break[]
  /** Where a caption or a card begins a new row inside itself. */
  rows?: Break[]
  cards?: Cards
  /** Font files this edit uses besides the ones on the computer. */
  fonts?: OwnFont[]
  /** How the whole mix is finished in the export. */
  master?: Master
  createdAt: number
  updatedAt: number
}

const end = (item: { start: number; length: number }) => item.start + item.length
const round = (value: number) => Math.round(value * 1000) / 1000
const touch = (doc: EditDocument, patch: Partial<EditDocument>, now = Date.now()): EditDocument => ({ ...doc, ...patch, updatedAt: now })

export const isClip = (item: Item): item is ClipItem => item.kind === 'clip'
export const isText = (item: Item): item is TextItem => item.kind === 'text'
export const isVisual = (item: Item): item is Visual => item.kind === 'clip' || item.kind === 'image'
export const isShape = (item: Item): item is ShapeItem => item.kind === 'shape'
export const isLayer = (item: Item): item is LayerItem => item.kind === 'layer'
/** Anything drawn over the footage that has no file behind it: titles, shapes and effect layers. */
export const isOverlay = (item: Item): item is TextItem | ShapeItem | LayerItem => item.kind === 'text' || item.kind === 'shape' || item.kind === 'layer'
export const isTimed = (item: Item): item is Timed => item.kind === 'clip' || item.kind === 'audio'

/** The lane an item sits on. Footage's own sound is drawn in the audio lane but belongs to the clip. */
export const laneOf = (item: Item): Lane => isOverlay(item) ? 'text' : item.kind === 'audio' ? 'audio' : 'video'

export const cleanEditName = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, MAX_EDIT_NAME)

// ------------------------------------------------------------------- ids

function nextNumber(prefix: string, ids: readonly string[]) {
  let top = 0
  for (const id of ids) {
    const number = id.startsWith(prefix) ? Number(id.slice(prefix.length)) : NaN
    if (Number.isInteger(number) && number > top) top = number
  }
  return top + 1
}
export const freshId = (doc: Pick<EditDocument, 'items'>) => `i${nextNumber('i', doc.items.map(item => item.id))}`
/** Ids that stay free for the several items one operation may create. */
function idMaker(doc: Pick<EditDocument, 'items'>) {
  let top = nextNumber('i', doc.items.map(item => item.id)) - 1
  return () => `i${++top}`
}

// -------------------------------------------------------------- creating

export function newEdit(input: { id: string; name: string; now: number }): EditDocument {
  return {
    version: EDIT_VERSION, id: input.id, name: cleanEditName(input.name) || 'Untitled edit', format: 'portrait',
    media: [], tracks: [{ id: 't1', name: 'Track 1' }], items: [], createdAt: input.now, updatedAt: input.now,
  }
}

export const mediaById = (doc: EditDocument, id: string) => doc.media.find(item => item.id === id)

/** Adds a file to the edit's media. A file already in it is not added twice. */
export function addMedia(doc: EditDocument, media: Omit<Media, 'id' | 'transcript'> & { transcript?: CaptionCue[] }): { doc: EditDocument; id: string } | null {
  const existing = doc.media.find(item => item.path === media.path)
  if (existing) return { doc, id: existing.id }
  if (doc.media.length >= MAX_EDIT_MEDIA || !MEDIA_KINDS.has(media.kind)) return null
  const id = `m${nextNumber('m', doc.media.map(item => item.id))}`
  const entry: Media = { ...media, id, transcript: media.transcript ?? [] }
  return { doc: touch(doc, { media: [...doc.media, entry] }), id }
}

export const setMediaTranscript = (doc: EditDocument, id: string, transcript: readonly CaptionCue[]) =>
  touch(doc, { media: doc.media.map(item => item.id === id ? { ...item, transcript: [...transcript], ...(item.translations?{translations:undefined,language:undefined}:{}) } : item) })
export const setMediaPreview = (doc: EditDocument, id: string, previewPath: string) =>
  touch(doc, { media: doc.media.map(item => item.id === id ? { ...item, previewPath } : item) })

/**
 * Points a source at a file that moved. The replacement must be the same kind
 * and long enough for every occurrence already on the timeline, so nothing
 * shifts. The words heard in the old file are kept; the stale proxy is dropped.
 */
export function relinkMedia(doc: EditDocument, id: string, found: Pick<Media, 'kind' | 'path' | 'name' | 'duration' | 'width' | 'height' | 'bytes' | 'modified'>): EditDocument {
  const media = mediaById(doc, id)
  if (!media) throw Error('That file is no longer in this edit.')
  if (found.kind !== media.kind) throw Error('Choose the same type of media with enough footage for every occurrence.')
  const needed = doc.items.reduce(
    (most, item) => 'sourceStart' in item && item.media === id && !(item.kind === 'audio' && item.loop)
      ? Math.max(most, sourceEnd(item)) : most,
    0,
  )
  if (needed > found.duration + 0.01) throw Error('Choose the same type of media with enough footage for every occurrence.')
  return touch(doc, { media: doc.media.map(item => item.id === id ? { ...item, ...found, previewPath: undefined } : item) })
}

/** Media that nothing on the timeline uses can be taken out of the pool. */
export function removeMedia(doc: EditDocument, id: string): EditDocument {
  if (doc.items.some(item => 'media' in item && item.media === id)) return doc
  return touch(doc, { media: doc.media.filter(item => item.id !== id) })
}

export function addTrack(doc: EditDocument): { doc: EditDocument; id: string } | null {
  if (doc.tracks.length >= MAX_EDIT_TRACKS) return null
  const number = nextNumber('t', doc.tracks.map(track => track.id))
  const track = { id: `t${number}`, name: `Track ${doc.tracks.length + 1}` }
  return { doc: touch(doc, { tracks: [...doc.tracks, track] }), id: track.id }
}

/** Takes a track out with everything on it. The last track cannot be removed. */
export function removeTrack(doc: EditDocument, id: string): EditDocument {
  if (doc.tracks.length <= 1 || !doc.tracks.some(track => track.id === id)) return doc
  return touch(doc, { tracks: doc.tracks.filter(track => track.id !== id), items: doc.items.filter(item => item.track !== id) })
}

export const renameTrack = (doc: EditDocument, id: string, name: string) => {
  const clean = cleanEditName(name)
  return clean ? touch(doc, { tracks: doc.tracks.map(track => track.id === id ? { ...track, name: clean } : track) }) : doc
}

// --------------------------------------------------------------- reading

export const findItem = (doc: EditDocument, id: string | null) => doc.items.find(item => item.id === id)
export const trackIndex = (doc: EditDocument, id: string) => doc.tracks.findIndex(track => track.id === id)

export function laneItems(doc: EditDocument, track: string, lane: Lane): Item[] {
  return doc.items.filter(item => item.track === track && laneOf(item) === lane).sort((a, b) => a.start - b.start)
}

export const editDuration = (doc: EditDocument) => doc.items.reduce((top, item) => Math.max(top, end(item)), 0)

/** Pictures showing at `time`, topmost track first. */
export function visualsAt(doc: EditDocument, time: number): Visual[] {
  return doc.items.filter(isVisual).filter(item => !doc.tracks.find(t=>t.id===item.track)?.hidden && time >= item.start && time < end(item))
    .sort((a, b) => trackIndex(doc, b.track) - trackIndex(doc, a.track))
}
/** The picture a viewer shows at `time`: the topmost track's. */
export const topVisualAt = (doc: EditDocument, time: number): Visual | undefined => visualsAt(doc, time)[0]

export function timelineToSource(item: Timed, time: number) {
  const elapsed = Math.min(Math.max(time, item.start), end(item)) - item.start
  if (item.props?.freeze) return item.sourceStart
  // A reversed item shows the end of its source range first.
  if (item.props?.reverse) return sourceEnd(item) - played(item.props, elapsed)
  return item.sourceStart + played(item.props, elapsed)
}
/** Where in the media a piece cut from an item starts, for the piece covering timeline [from, from + length]. */
export function pieceSource(item: Timed, from: number, length: number) {
  if (item.props?.freeze) return item.sourceStart
  if (item.props?.reverse) return round(sourceEnd(item) - played(item.props, from + length - item.start))
  return round(sourceAt(item, from))
}

/** Every place on the timeline that shows part of the media range. A range used twice appears twice. */
export function sourceToTimeline(doc: EditDocument, mediaId: string, range: Range): Range[] {
  const found: Range[] = []
  for (const clip of doc.items.filter(isClip)) {
    // A held picture shows one moment, and no stretch of its media.
    if (clip.media !== mediaId || clip.props?.freeze) continue
    const from = Math.max(range.start, clip.sourceStart)
    const to = Math.min(range.end, sourceEnd(clip))
    if (to - from <= 1e-6) continue
    const [start, finish] = [elapsedAt(clip.props, from - clip.sourceStart), elapsedAt(clip.props, to - clip.sourceStart)]
    // Played backwards, what comes last in the media is shown first.
    found.push(clip.props?.reverse ? { start: clip.start + elapsedAt(clip.props, sourceEnd(clip) - to), end: clip.start + elapsedAt(clip.props, sourceEnd(clip) - from) } : { start: clip.start + start, end: clip.start + finish })
  }
  return found.sort((a, b) => a.start - b.start)
}

/**
 * Per-clip word cache: edits are immutable, so an unchanged clip object keeps its words
 * across drags and keystrokes. Keyed also on the cue array identity, because a clip's
 * object survives its media gaining a transcript or a translation.
 */
const clipWordCache = new WeakMap<object, { cues: readonly CaptionCue[]; language?: string; words: CaptionWord[] }>()

/** Where each word of the timeline is said in its file. */
const wordSources = new WeakMap<CaptionWord, { media: string; start: number; end: number }>()
export const wordSource = (word: CaptionWord) => wordSources.get(word)
/** The words of a track's footage as they sit on the edited timeline. */
export function trackWords(doc: EditDocument, track: string): CaptionWord[] {
  const words: CaptionWord[] = []
  for (const clip of doc.items.filter(isTimed)) {
    if (clip.track !== track) continue
    const media = mediaById(doc, clip.media)
    // The sound taken out of a video is not the video: its words are already drawn from the clip.
    if (!media || (clip.kind === 'audio' && media.kind === 'video') || clip.props?.freeze || clip.props?.reverse) continue
    const cues=media.translations?.find(t=>t.language===media.language)?.cues??media.transcript
    const cached = clipWordCache.get(clip)
    if (cached && cached.cues === cues && cached.language === media.language) { words.push(...cached.words); continue }
    const mine: CaptionWord[] = []
    const range = sourceRange(clip)
    for (const word of wordsIn(cues, range)) {
      // A word that a cut runs through belongs to the half holding most of it, so it shows once.
      const middle = (word.start + word.end) / 2
      if (middle < range.start || middle >= range.end) continue
      const start = timelineAt(clip, Math.max(word.start, range.start))
      const finish = timelineAt(clip, Math.min(word.end, range.end))
      if (finish - start < 0.02) continue
      const said = { text: word.text, start, end: finish }
      wordSources.set(said, { media: media.id, start: word.start, end: word.end })
      mine.push(said)
    }
    clipWordCache.set(clip, { cues, language: media.language, words: mine })
    words.push(...mine)
  }
  return words.sort((a, b) => a.start - b.start)
}

/** A silence this long ends a caption, and lets music come up again. */
const SILENCE = 1.2
/** The stretches of a track in which somebody speaks, without the pauses for breath. */
export function spokenStretches(doc: EditDocument, track: string): Range[] {
  const parts: Range[] = []
  for (const { start, end: to } of trackWords(doc, track)) {
    const last = parts.at(-1)
    if (last && start - last.end <= SILENCE) last.end = Math.max(last.end, to); else parts.push({ start, end: to })
  }
  return parts
}

/**
 * The same words grouped into short caption lines. A caption that only has timing for
 * the whole line already is a line, so it stands alone and two never show together.
 * Each clip says itself how its words are split.
 */
export function trackCaptions(doc: EditDocument, track: string, perLine = 6): CaptionCue[] {
  const clips = doc.items.filter(isTimed).filter(item => item.track === track && mediaById(doc, item.media)?.transcript.length).sort((a, b) => a.start - b.start)
  const splits = clips.map(item => { const look = captionLook(item.props); return look.split === 'Phrases' ? look.words > 6 ? look.words : PHRASE : 0 })
  const words = trackWords(doc, track)
  if (splits.every(split => split === splits[0])) return splits[0] ? phraseCaptions(doc, words, splits[0]) : countCaptions(doc, words, perLine)
  const runs: { split: number; words: CaptionWord[] }[] = []
  let at = 0
  for (const word of words) {
    while (at + 1 < clips.length && clips[at + 1].start <= word.start + 0.001) at++
    if (runs.at(-1)?.split !== splits[at]) runs.push({ split: splits[at], words: [] })
    runs.at(-1)!.words.push(word)
  }
  const lines = runs.flatMap(run => run.split ? phraseCaptions(doc, run.words, run.split) : countCaptions(doc, run.words, perLine))
  return lines.map((line, n) => lines[n + 1] && line.end > lines[n + 1].start ? { ...line, end: Math.max(line.start, lines[n + 1].start) } : line)
}
function countCaptions(doc: EditDocument, words: readonly CaptionWord[], perLine: number): CaptionCue[] {
  const lines: CaptionCue[] = []
  let group: CaptionWord[] = []
  let moment: Moment | undefined
  const marked = !!(doc.moments?.length || doc.breaks?.length)
  const flush = () => {
    if (group.length) lines.push({ start: group[0].start, end: group[group.length - 1].end, text: group.map(word => word.text.trim()).join(' '), words: group })
    group = []
  }
  for (const word of words) {
    if (marked) {
      const said = wordSource(word), now = momentOf(doc, said)
      if (now !== moment || breaksAt(doc, said)) flush()
      moment = now
    }
    if (group.length && word.start - group[group.length - 1].end > SILENCE) flush()
    if (isWholeCaption(word)) {
      flush()
      lines.push({ start: word.start, end: word.end, text: word.text.trim(), words: [word] })
    } else {
      group.push(word)
      if (group.length >= perLine) flush()
    }
  }
  flush()
  return lines
}

/** The most words of a caption that ends where the speaker does. */
const PHRASE = 9
/** How long such a caption stays when nobody goes on speaking. */
const STAYS = 0.6
/** Captions that end at a sentence, a pause or a comma, and stay until the next one. */
function phraseCaptions(doc: EditDocument, words: readonly CaptionWord[], most: number): CaptionCue[] {
  const runs: CaptionWord[][] = [[]]
  let moment: Moment | undefined
  for (const word of words) {
    const said = wordSource(word), now = momentOf(doc, said)
    if (now !== moment || breaksAt(doc, said) || isWholeCaption(word) || (runs.at(-1)!.at(-1) && isWholeCaption(runs.at(-1)!.at(-1)!))) runs.push([])
    moment = now
    runs.at(-1)!.push(word)
  }
  const lines = runs.flatMap(run => {
    let at = 0
    return phrases(run, most).map((size): CaptionCue => { const words = run.slice(at, at += size); return { start: words[0].start, end: words.at(-1)!.end, text: words.map(word => word.text.trim()).join(' '), words } })
  })
  return lines.map((line, at) => ({ ...line, end: Math.max(line.end, Math.min(line.end + STAYS, lines[at + 1]?.start ?? Infinity)) }))
}

/** Does any footage on this track have words to show? */
export const trackHasWords = (doc: EditDocument, track: string) =>
  doc.items.some(item => isClip(item) && item.track === track && Boolean(mediaById(doc, item.media)?.transcript.length)) || doc.items.some(item => item.kind === 'audio' && item.track === track && mediaById(doc, item.media)?.kind === 'audio' && Boolean(mediaById(doc, item.media)?.transcript.length))

// ----------------------------------------------------------------- placing

/** The start closest to `wanted` where `length` fits between the items already on a lane. */
export function freeStart(taken: readonly { start: number; length: number }[], length: number, wanted: number) {
  const fits = (start: number) => start >= 0 && !taken.some(item => start < end(item) - 1e-6 && start + length > item.start + 1e-6)
  const options = [Math.max(0, wanted), ...taken.flatMap(item => [end(item), item.start - length])].filter(fits)
  return round(options.sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))[0] ?? Math.max(0, ...taken.map(end)))
}

/**
 * Puts media on a track at `start`, or at the nearest free place. Video brings its sound with it.
 * With `part` only that stretch of a video is used, in the video's own seconds.
 */
export function placeMedia(doc: EditDocument, mediaId: string, where: { track: string; start: number; part?: { from: number; length: number } }): { doc: EditDocument; id: string } | null {
  const media = mediaById(doc, mediaId)
  if (!media || doc.items.length >= MAX_EDIT_ITEMS || !doc.tracks.some(track => track.id === where.track) || !(media.duration > 0)) return null
  const id = freshId(doc)
  const base = { id, track: where.track }
  const part = media.kind === 'video' ? where.part : undefined
  const from = part ? round(Math.min(Math.max(0, part.from), Math.max(0, media.duration - 0.1))) : 0
  const length = media.kind === 'image' ? DEFAULT_IMAGE_LENGTH : round(Math.min(part ? Math.max(0.1, part.length) : Infinity, media.duration - from))
  const lane: Lane = media.kind === 'audio' ? 'audio' : 'video'
  const start = freeStart(laneItems(doc, where.track, lane), length, where.start)
  const item: Item = media.kind === 'video' ? { ...base, kind: 'clip', media: media.id, start, length, sourceStart: from, effects: [] }
    : media.kind === 'audio' ? { ...base, kind: 'audio', media: media.id, start, length, sourceStart: 0 }
      : { ...base, kind: 'image', media: media.id, start, length, effects: [] }
  return { doc: touch(doc, { items: [...doc.items, item] }), id }
}

/** Moves an item, along its lane and to another track. It never lands on top of another item. */
export function moveItem(doc: EditDocument, id: string, where: { start: number; track?: string }): EditDocument {
  const item = findItem(doc, id)
  if (!item) return doc
  const track = where.track && doc.tracks.some(entry => entry.id === where.track) ? where.track : item.track
  const others = laneItems(doc, track, laneOf(item)).filter(other => other.id !== id)
  const start = freeStart(others, item.length, where.start)
  if (start === item.start && track === item.track) return doc
  const moved: Item = { ...item, track, start }
  if ((moved.kind === 'clip' || moved.kind === 'image') && start <= 1e-6) delete moved.transition
  return touch(doc, { items: doc.items.map(other => other.id === id ? moved : other) })
}

export function updateText(doc: EditDocument, id: string, patch: Partial<Pick<TextItem, 'text' | 'start' | 'length'>>): EditDocument {
  const item = findItem(doc, id)
  if (!item || !isText(item)) return doc
  const length = Math.max(0.2, patch.length ?? item.length)
  const others = laneItems(doc, item.track, 'text').filter(other => other.id !== id)
  const start = patch.start === undefined ? item.start : freeStart(others, length, Math.max(0, patch.start))
  const next: TextItem = { ...item, start, length, text: (patch.text ?? item.text).slice(0, MAX_TEXT), ...(item.by && patch.text !== undefined && patch.text !== item.text ? { by: { ...item.by, own: true } } : {}) }
  return touch(doc, { items: doc.items.map(other => other.id === id ? next : other) })
}

export function addText(doc: EditDocument, where: { track: string; start: number }, text = 'Your text', length = DEFAULT_TEXT_LENGTH): { doc: EditDocument; id: string } | null {
  if (doc.items.length >= MAX_EDIT_ITEMS || !doc.tracks.some(track => track.id === where.track)) return null
  const id = freshId(doc)
  const start = freeStart(laneItems(doc, where.track, 'text'), length, where.start)
  const item: TextItem = { id, track: where.track, kind: 'text', start, length, text: text.slice(0, MAX_TEXT) }
  return { doc: touch(doc, { items: [...doc.items, item] }), id }
}

// ----------------------------------------------------------------- cutting

/** The movement of a piece that begins `cut` seconds into an item: it goes on from where it was. */
const laterChanges = (props: Props, cut: number, piece = true): Props =>
  ({ ...laterMotion(props, cut, piece),
    ...(props.levels?.length ? { levels: laterLevels(props.levels, cut) } : {}),
    ...(props.speeds?.length ? { speeds: laterSpeeds(props.speeds, cut) } : {}) })
/** Whether an item has settings that change while it plays. */
const changes = (props?: Props) => !!(animates(props) || props?.animation || props?.levels?.length || props?.speeds?.length)
/** Says which item a piece came from when another item follows that one, so it goes on following across the cut. */
const pieceOf = (doc: EditDocument, item: Item): Props => {
  const root = item.props?.partOf ?? item.id
  return doc.items.some(other => other.props?.follow?.item === root) ? { partOf: root } : {}
}
/** The settings of the piece of an item from `cut` on. */
const pieceProps = (doc: EditDocument, item: Item, cut: number): Props | undefined => {
  const props = { ...(changes(item.props) ? laterChanges(item.props!, cut) : item.props), ...pieceOf(doc, item) }
  return Object.keys(props).length ? props : undefined
}

/** Cuts one item in two at `time`. Footage keeps its effects; the second half has no transition. */
export function splitAt(doc: EditDocument, id: string, time: number): EditDocument {
  const item = findItem(doc, id)
  if (!item || time <= item.start + MIN_ITEM || time >= end(item) - MIN_ITEM || doc.items.length >= MAX_EDIT_ITEMS) return doc
  const cut = round(time - item.start)
  const second = { ...item, id: freshId(doc), start: round(item.start + cut), length: round(item.length - cut) } as Item
  if (isTimed(item) && isTimed(second)) second.sourceStart = pieceSource(item, time, round(item.length - cut))
  const later = pieceProps(doc, item, cut)
  if (later) second.props = later
  if (isVisual(second)) delete second.transition
  const first: Item = { ...item, length: cut, ...(item.props ? { props: firstMotion(item.props) } : {}) }
  if (isTimed(item) && isTimed(first) && (item.props?.reverse || item.props?.freeze)) first.sourceStart = pieceSource(item, item.start, cut)
  return touch(doc, { items: doc.items.flatMap(other => other.id === id ? [first, second] : [other]) })
}

/**
 * Takes the timeline range out and closes the gap. Items that straddle it are
 * split or shortened, and anything after it moves earlier by the length removed.
 * By default every track closes up together, which keeps them in step; pass
 * `tracks` to close the gap on some tracks only.
 */
export function rippleDelete(doc: EditDocument, range: Range, tracks?: readonly string[]): EditDocument {
  const affected = (item: Item) => !tracks || tracks.includes(item.track)
  // Rounded before anything moves: rounded apart, two pieces of one cut can end up a millisecond over each other.
  let from = round(Math.max(0, range.start))
  let to = round(Math.min(doc.items.filter(affected).reduce((top, item) => Math.max(top, end(item)), 0), range.end))
  if (to - from <= 1e-6) return doc
  // A sliver left either side of a cut is not worth keeping: take it with the cut.
  for (const item of doc.items.filter(affected)) {
    if (!isTimed(item) && !isVisual(item)) continue
    if (item.start < from && from - item.start <= MIN_ITEM && end(item) > from) from = item.start
    if (end(item) > to && end(item) - to <= MIN_ITEM && item.start < to) to = end(item)
  }
  const gap = to - from
  const nextId = idMaker(doc)
  const items: Item[] = []
  for (const item of doc.items) {
    if (!affected(item)) { items.push(item); continue }
    const finish = end(item)
    if (finish <= from + 1e-9) { items.push(item); continue }
    if (item.start >= to - 1e-9) { items.push({ ...item, start: round(item.start - gap) }); continue }
    if (item.start >= from && finish <= to) continue
    const before = from - item.start
    const after = finish - to
    if (isTimed(item)) {
      if (before > MIN_ITEM) items.push({ ...item, length: round(before), ...(item.props && after > MIN_ITEM ? { props: firstMotion(item.props) } : {}), ...(item.props?.reverse ? { sourceStart: pieceSource(item, item.start, before) } : {}) })
      if (after > MIN_ITEM) {
        const part = { ...item, id: before > MIN_ITEM ? nextId() : item.id, start: round(from), length: round(after), sourceStart: pieceSource(item, to, after) }
        // A transition belongs to the start of a clip, and this piece no longer starts where the clip did.
        if (isClip(part)) delete part.transition
        const later = before > MIN_ITEM ? pieceProps(doc, item, round(to - item.start)) : changes(item.props) ? laterChanges(item.props!, round(to - item.start), false) : item.props
        if (later) part.props = later
        items.push(part)
      }
    } else {
      const length = round((before > 0 ? before : 0) + (after > 0 ? after : 0))
      if (length >= MIN_ITEM) {
        const part = { ...item, start: round(Math.min(item.start, from)), length }
        if (after > 0 && animates(item.props)) part.props = withoutMotion(item.props!, round(Math.max(0, before)), round(to - item.start))
        if (isVisual(part) && part.start >= from) delete part.transition
        items.push(part)
      }
    }
  }
  const markers = !tracks && doc.markers?.length
    ? doc.markers.filter(marker => marker.at <= from + 1e-9 || marker.at >= to - 1e-9).map(marker => marker.at >= to - 1e-9 ? { ...marker, at: round(marker.at - gap) } : marker)
    : doc.markers
  return touch(doc, { items, ...(markers ? { markers } : {}) })
}

/** Removes an item. A clip's track closes up around it; text and sounds are just removed. */
export function deleteItem(doc: EditDocument, id: string): EditDocument {
  const item = findItem(doc, id)
  if (!item) return doc
  if (isVisual(item)) return rippleDelete(doc, { start: item.start, end: end(item) }, [item.track])
  return touch(doc, { items: doc.items.filter(other => other.id !== id) })
}

/** Removes stretches of one media wherever they appear on the timeline. */
export function cutSourceRanges(doc: EditDocument, mediaId: string, ranges: readonly Range[]): EditDocument {
  const onTimeline = ranges.flatMap(range => sourceToTimeline(doc, mediaId, range)).sort((a, b) => b.start - a.start)
  let next = doc
  for (const range of onTimeline) next = rippleDelete(next, range)
  return next
}

/** Adds a copy of a stretch of a video at the very start, pushing everything else later. */
export function prependHook(doc: EditDocument, mediaId: string, range: Range): EditDocument {
  const media = mediaById(doc, mediaId)
  const length = round(range.end - range.start)
  if (!media || media.kind !== 'video' || length < MIN_ITEM || range.start < 0 || range.end > media.duration + 0.01 || doc.items.length >= MAX_EDIT_ITEMS) return doc
  const home = doc.items.filter(isClip).sort((a, b) => a.start - b.start).find(item => item.media === mediaId)?.track ?? doc.tracks[0].id
  const hook: ClipItem = { id: freshId(doc), track: home, kind: 'clip', media: mediaId, start: 0, length, sourceStart: round(range.start), effects: [] }
  return touch(doc, { items: [hook, ...doc.items.map(item => ({ ...item, start: round(item.start + length) }))] })
}

// ------------------------------------------------------- effects, transitions

export function toggleEffect(doc: EditDocument, id: string, kind: EffectKind): EditDocument {
  const item = findItem(doc, id)
  if (!item || !isVisual(item) || !EFFECT_KINDS.has(kind)) return doc
  const effects = item.effects.includes(kind) ? item.effects.filter(effect => effect !== kind) : [...item.effects, kind]
  return touch(doc, { items: doc.items.map(other => other.id === id ? { ...item, effects } : other) })
}

/** Sets the transition into a picture. The first thing on a track has nothing before it, so it cannot have one. */
export function setTransition(doc: EditDocument, id: string, transition: Transition | null): EditDocument {
  const item = findItem(doc, id)
  if (!item || !isVisual(item) || item.start <= 1e-6) return doc
  const next: Visual = { ...item }
  if (!transition || !TRANSITION_KINDS.has(transition.kind)) delete next.transition
  else next.transition = { kind: transition.kind, length: round(Math.min(MAX_TRANSITION, item.length / 2, Math.max(MIN_TRANSITION, transition.length))) }
  return touch(doc, { items: doc.items.map(other => other.id === id ? next : other) })
}

/** Gives an effect to the footage of a media within a range, splitting clips at the range's edges. */
export function applyEffectToRange(doc: EditDocument, mediaId: string, range: Range, kind: EffectKind): EditDocument {
  let next = doc
  for (const part of sourceToTimeline(doc, mediaId, range).sort((a, b) => b.start - a.start)) {
    const inside = (next.items.filter(isClip).find(item => item.media === mediaId && item.start <= part.start + 1e-6 && end(item) >= part.end - 1e-6))
    if (!inside) continue
    let id = inside.id
    next = splitAt(next, id, part.end)
    if (part.start > inside.start + MIN_ITEM) {
      next = splitAt(next, id, part.start)
      id = next.items.filter(isClip).find(item => item.media === mediaId && Math.abs(item.start - part.start) < 0.01)?.id ?? id
    }
    const target = findItem(next, id)
    if (target && isClip(target) && !target.effects.includes(kind)) next = toggleEffect(next, id, kind)
  }
  return next
}

/** Starts a transition at a moment of the media: the clip is split there if the moment is inside it. */
export function applyTransitionAt(doc: EditDocument, mediaId: string, sourceTime: number, transition: Transition): EditDocument {
  const spot = sourceToTimeline(doc, mediaId, { start: sourceTime, end: sourceTime + MIN_ITEM * 2 })[0]
  if (!spot) return doc
  const clip = doc.items.filter(isClip).find(item => item.media === mediaId && item.start <= spot.start + 1e-6 && end(item) > spot.start)
  if (!clip) return doc
  let next = doc
  let id = clip.id
  if (spot.start > clip.start + MIN_ITEM) {
    next = splitAt(doc, id, spot.start)
    id = next.items.filter(isClip).find(item => item.media === mediaId && Math.abs(item.start - spot.start) < 0.01)?.id ?? id
  }
  return setTransition(next, id, transition)
}

/** Replaces the wording of one transcript line, spreading the new words evenly over its time. */
export function fixCue(doc: EditDocument, mediaId: string, line: Range, text: string): EditDocument {
  const media = mediaById(doc, mediaId)
  const words = text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT).split(' ').filter(Boolean)
  if (!media || !words.length) return doc
  const index = media.transcript.findIndex(cue => Math.abs(cue.start - line.start) < 1e-3 && Math.abs(cue.end - line.end) < 1e-3)
  if (index < 0) return doc
  const cue = media.transcript[index]
  const step = (cue.end - cue.start) / words.length
  const fixed: CaptionCue = {
    start: cue.start, end: cue.end, text: words.join(' '),
    words: words.map((word, position) => ({ text: word, start: round(cue.start + step * position), end: round(cue.start + step * (position + 1)) })),
  }
  return touch(doc,{media:doc.media.map(m=>m.id===mediaId?{...m,transcript:m.transcript.map((entry, position) => position === index ? fixed : entry)}:m)})
}

export const setEditName = (doc: EditDocument, name: string) => touch(doc, { name: cleanEditName(name) || doc.name })
/** Changes the shape of the frame. What a style placed moves to where it belongs in the new shape; the rest stays. */
export const setFormat = (doc: EditDocument, format: EditFormat) =>
  format === doc.format ? doc : touch(doc, { format, items: doc.items.map(item => item.by ? arranged({ ...doc, format }, item) : item) })

// ----------------------------------------------------------------- saving

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : ''

function parseMedia(value: unknown): Media | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (typeof item.id !== 'string' || !/^m\d{1,9}$/.test(item.id) || typeof item.path !== 'string' || !item.path) return null
  if (typeof item.kind !== 'string' || !MEDIA_KINDS.has(item.kind) || !finite(item.duration) || item.duration <= 0) return null
  const cues = Array.isArray(item.transcript) ? item.transcript.flatMap(cue => { const parsed = parseCue(cue); return parsed ? [parsed] : [] }) : []
  const translations=Array.isArray(item.translations)?item.translations.map(entry=>{
    if(typeof entry.language!=='string'||entry.language.length>48||!Array.isArray(entry.cues)||entry.cues.length!==cues.length)throw Error('Invalid caption track')
    const translated=entry.cues.map((value:unknown,index:number)=>{
      const cue=parseCue(value)
      if(!cue||cue.start!==cues[index].start||cue.end!==cues[index].end)throw Error('Invalid translated timestamps')
      return cue
    })
    return {language:entry.language,cues:translated}
  }):undefined
  return {
    ...(translations?{translations}:{}),...(typeof item.language==='string'?{language:item.language}:{}),
    id: item.id, kind: item.kind as MediaKind, path: item.path, name: text(item.name, 260), duration: item.duration,
    width: finite(item.width) ? item.width : 0, height: finite(item.height) ? item.height : 0, transcript: cues,
    ...(typeof item.previewPath === 'string' && item.previewPath ? { previewPath: item.previewPath } : {}),
    ...(typeof item.credit === 'string' && item.credit.trim() ? { credit: text(item.credit, 300) } : {}),
    ...(finite(item.bytes) && item.bytes >= 0 ? { bytes: item.bytes } : {}),
    ...(finite(item.modified) && item.modified >= 0 ? { modified: item.modified } : {}),
  }
}

function parseCue(value: unknown): CaptionCue | null {
  if (!value || typeof value !== 'object') return null
  const cue = value as Record<string, unknown>
  if (!finite(cue.start) || !finite(cue.end) || cue.end <= cue.start || typeof cue.text !== 'string') return null
  const words = Array.isArray(cue.words)
    ? cue.words.flatMap(word => {
      const item = word as Record<string, unknown> | null
      return item && finite(item.start) && finite(item.end) && typeof item.text === 'string' ? [{ start: item.start, end: item.end, text: item.text }] : []
    })
    : undefined
  return { start: cue.start, end: cue.end, text: cue.text, ...(words?.length ? { words } : {}) }
}

function parseVisualExtras(item: Record<string, unknown>) {
  const effects = Array.isArray(item.effects)
    ? [...new Set(item.effects.filter((effect): effect is EffectKind => typeof effect === 'string' && EFFECT_KINDS.has(effect)))]
    : []
  const transition = item.transition as Record<string, unknown> | undefined
  const joined: Transition | undefined = transition && typeof transition.kind === 'string' && TRANSITION_KINDS.has(transition.kind) && finite(transition.length)
    ? { kind: transition.kind as TransitionKind, length: Math.min(MAX_TRANSITION, Math.max(MIN_TRANSITION, transition.length)) } : undefined
  return { effects, ...(joined ? { transition: joined } : {}) }
}

const HEX = /^#[0-9a-f]{6}$/i
const clampNumber = (value: unknown, min: number, max: number, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
function parsePaint(value: unknown): Paint | null {
  const paint = value as Record<string, unknown> | null
  if (!paint || typeof paint !== 'object') return null
  if (paint.kind === 'solid' && typeof paint.color === 'string' && HEX.test(paint.color)) return { kind: 'solid', color: paint.color }
  if (paint.kind === 'gradient' && typeof paint.from === 'string' && HEX.test(paint.from) && typeof paint.to === 'string' && HEX.test(paint.to)) return { kind: 'gradient', from: paint.from, to: paint.to, angle: clampNumber(paint.angle, -360, 360, 0), ...(finite(paint.fromOpacity) ? { fromOpacity: clampNumber(paint.fromOpacity, 0, 100, 100) } : {}), ...(finite(paint.toOpacity) ? { toOpacity: clampNumber(paint.toOpacity, 0, 100, 100) } : {}) }
  return null
}
function parseItem(value: unknown, media: ReadonlyMap<string, Media>, tracks: ReadonlySet<string>): Item | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (typeof item.id !== 'string' || !/^i\d{1,9}$/.test(item.id) || typeof item.track !== 'string' || !tracks.has(item.track)) return null
  if (!finite(item.start) || !finite(item.length) || item.start < 0 || item.length < MIN_ITEM || item.start > 86_400 * 2 || item.length > 86_400 * 2) return null
  const by = readBy(item.by)
  const base = { id: item.id, track: item.track, start: item.start, length: item.length, ...(typeof item.link==="string"&&/^[a-zA-Z0-9-]{1,64}$/.test(item.link)?{link:item.link}:{}), ...(item.props == null ? {} : {props: properties(item.props)}), ...(by ? { by } : {}) }
  if (item.kind === 'text') return { ...base, kind: 'text', text: text(item.text, MAX_TEXT) }
  if (item.kind === 'shape') {
    const fill = parsePaint(item.fill)
    const shape = SHAPES.find(entry => entry.kind === item.shape)?.kind
    if (!fill || !shape) return null
    const stroke = item.stroke as Record<string, unknown> | undefined
    return { ...base, kind: 'shape', shape, width: clampNumber(item.width, 1, 200, 40), height: clampNumber(item.height, 1, 200, 40), sides: Math.round(clampNumber(item.sides, 3, 12, shape === 'star' ? 5 : 6)), corner: clampNumber(item.corner, 0, 50, 0), fill,
      ...(stroke && typeof stroke.color === 'string' && HEX.test(stroke.color) ? { stroke: { color: stroke.color, width: clampNumber(stroke.width, 0, 40, 2) } } : {}) }
  }
  if (item.kind === 'layer') {
    const effect = LAYER_EFFECTS.find(entry => entry.kind === item.effect)?.kind
    return effect ? { ...base, kind: 'layer', effect, amount: clampNumber(item.amount, 0, 100, 100) } : null
  }
  const source = typeof item.media === 'string' ? media.get(item.media) : undefined
  if (!source) return null
  if (item.kind === 'image') return source.kind === 'image' ? { ...base, kind: 'image', media: source.id, ...parseVisualExtras(item) } : null
  if ((item.kind !== 'clip' && item.kind !== 'audio') || !finite(item.sourceStart) || item.sourceStart < 0) return null
  if (item.kind === 'audio' && source.kind !== 'image' && item.loop === true)
    return { ...base, kind: 'audio', media: source.id, sourceStart: item.sourceStart % source.duration, loop: true }
  if (!base.props?.freeze && item.sourceStart + played(base.props, item.length) > source.duration + 0.01) return null
  if (base.props?.freeze && item.sourceStart > source.duration + 0.01) return null
  if (item.kind === 'audio') return source.kind === 'audio' || source.kind === 'video' ? { ...base, kind: 'audio', media: source.id, sourceStart: item.sourceStart } : null
  // Shared and clip-specific artwork each have their own layer allowance in Clips.
  const design = Array.isArray(item.design) ? normalizeDesignLayers(item.design, undefined, DESIGN_MAX_LAYERS * 2) : []
  return source.kind === 'video' ? { ...base, kind: 'clip', media: source.id, sourceStart: item.sourceStart, ...parseVisualExtras(item), ...(design.length ? { design } : {}) } : null
}

export type ParsedEdit = { doc: EditDocument | null; dropped: number }

/**
 * Reads a saved edit, or returns null when it is not a usable one. An item that
 * overlaps another on its lane is dropped. `dropped` counts the saved items that
 * are not in the returned doc because they did not parse, duplicated an id, or
 * clashed on their lane; a doc rejected outright (bad version, media, tracks, or
 * over MAX_EDIT_ITEMS items) reports dropped 0.
 */
export function parseEditReport(raw: string | null): ParsedEdit {
  try {
    const data = JSON.parse(raw ?? 'null') as Record<string, unknown> | null
    if (!data || ![2, 3, 4, 5, 6, EDIT_VERSION].includes(data.version as number) || typeof data.id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(data.id)) return { doc: null, dropped: 0 }
    if (!Array.isArray(data.media) || !Array.isArray(data.tracks) || !Array.isArray(data.items) || data.items.length > MAX_EDIT_ITEMS) return { doc: null, dropped: 0 }
    keepTables(data.tables)
    const media = new Map<string, Media>()
    for (const entry of data.media.slice(0, MAX_EDIT_MEDIA)) { const parsed = parseMedia(entry); if (parsed && !media.has(parsed.id)) media.set(parsed.id, parsed) }
    const tracks: Track[] = []
    for (const entry of data.tracks.slice(0, MAX_EDIT_TRACKS)) {
      const track = entry as Record<string, unknown> | null
      if (track && typeof track.id === 'string' && /^t\d{1,9}$/.test(track.id) && !tracks.some(other => other.id === track.id)) {
        tracks.push({ ...(track.locked === true && {locked:true}), ...(track.muted === true && {muted:true}), ...(track.hidden === true && {hidden:true}), ...(track.captionsHidden === true && {captionsHidden:true}), id: track.id, name: cleanEditName(text(track.name, 200)) || `Track ${tracks.length + 1}` })
      }
    }
    if (!tracks.length) return { doc: null, dropped: 0 }
    const known = new Set(tracks.map(track => track.id))
    const items: Item[] = []
    const seen = new Set<string>()
    let dropped = 0
    for (const entry of data.items) {
      const item = parseItem(entry, media, known)
      if (!item || seen.has(item.id)) { dropped++; continue }
      const clash = items.some(other => other.track === item.track && laneOf(other) === laneOf(item) && item.start < end(other) - 0.001 && end(item) > other.start + 0.001)
      if (clash) { dropped++; continue }
      seen.add(item.id)
      items.push(item)
    }
    const markers: Marker[] = []
    if (Array.isArray(data.markers)) {
      for (const entry of data.markers.slice(0, MAX_MARKERS)) {
        const m = entry as Record<string, unknown> | null
        if (m && typeof m.id === 'string' && /^k\d{1,9}$/.test(m.id) && !markers.some(other => other.id === m.id) && finite(m.at) && m.at >= 0 && m.at < 86_400 * 2)
          markers.push({ id: m.id, at: round(m.at), label: text(m.label, 60), ...(typeof m.color === 'string' && /^#[0-9a-f]{6}$/i.test(m.color) ? { color: m.color } : {}), ...((MARK_STATES as readonly unknown[]).includes(m.state) ? { state: m.state as MarkState } : {}) })
      }
    }
    const [post, thumbs, lines] = [parsePost(data.post), parseThumbs(data.thumbs), parseLines(data.lines)]
    const [moments, breaks, rows, cards, fonts] = [readMoments(data.moments, media), readBreaks(data.breaks, media), readBreaks(data.rows, media), readCards(data.cards), readFonts(data.fonts)]
    const master = readMaster(data.master)
    const doc: EditDocument = {
      ...(master && { master }),
      ...(moments && { moments }), ...(breaks && { breaks }), ...(rows && { rows }), ...(cards && { cards }), ...(fonts && { fonts }),
      ...(post && { post }), ...(thumbs && { thumbs }), ...(lines && { lines }),
      ...(markers.length ? { markers: markers.sort((a, b) => a.at - b.at) } : {}),
      version: EDIT_VERSION, id: data.id, name: cleanEditName(text(data.name, 400)) || 'Untitled edit',
      format: data.format === 'landscape' ? 'landscape' : 'portrait', media: [...media.values()], tracks, items,
      createdAt: finite(data.createdAt) ? data.createdAt : 0, updatedAt: finite(data.updatedAt) ? data.updatedAt : 0,
    }
    // Nothing follows an item that is not there, or a later one with the same id would lead it.
    return { doc: settleMotion(doc, doc), dropped }
  } catch {
    return { doc: null, dropped: 0 }
  }
}

export function parseEdit(raw: string | null): EditDocument | null {
  return parseEditReport(raw).doc
}

/** The edit as it is saved, with the colors of the color files it uses. */
export function serializeEdit(doc: EditDocument) {
  const tables = tablesFor([...doc.items.flatMap(item => [item.props?.grade, item.props?.roomGrade])])
  return JSON.stringify(tables ? { ...doc, tables } : doc)
}

// ---------------------------------------------------------------- the list

export type EditMeta = { id: string; name: string; media: number; tracks: number; duration: number; updatedAt: number }
export const EDITS_KEY = 'minividcut.edits'
export const editFileId = (id: string) => `edit-${id}`

export const metaOf = (doc: EditDocument): EditMeta => ({
  id: doc.id, name: doc.name, media: doc.media.length, tracks: doc.tracks.length, duration: editDuration(doc), updatedAt: doc.updatedAt,
})

export function parseEditList(raw: string | null): EditMeta[] {
  try {
    const saved: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(saved)) return []
    const seen = new Set<string>()
    const list: EditMeta[] = []
    for (const entry of saved) {
      const item = entry as Record<string, unknown> | null
      if (!item || typeof item.id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(item.id) || seen.has(item.id)) continue
      const name = typeof item.name === 'string' ? cleanEditName(item.name) : ''
      if (!name) continue
      seen.add(item.id)
      const count = (value: unknown) => finite(value) && value >= 0 ? Math.floor(value) : 0
      list.push({
        id: item.id, name, media: count(item.media), tracks: count(item.tracks),
        duration: finite(item.duration) && item.duration >= 0 ? item.duration : 0, updatedAt: finite(item.updatedAt) ? item.updatedAt : 0,
      })
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
}

export const upsertEditMeta = (list: readonly EditMeta[], meta: EditMeta) =>
  [...list.filter(item => item.id !== meta.id), meta].sort((a, b) => b.updatedAt - a.updatedAt)
export const removeEditMeta = (list: readonly EditMeta[], id: string) => list.filter(item => item.id !== id)

/** How many seconds an item runs past the last picture, which makes the whole edit that much longer. */
export function overhang(doc: EditDocument, item: { start: number; length: number }): number {
  const pictures = doc.items.filter(isVisual)
  if (!pictures.length) return 0
  const last = pictures.reduce((top, picture) => Math.max(top, end(picture)), 0)
  return Math.max(0, end(item) - last)
}
