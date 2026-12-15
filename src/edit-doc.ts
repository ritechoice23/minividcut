// The Edits tab's document: a small multi-track timeline that both the AI and the
// person edit. Everything is pure (a function takes a document and returns a new
// one) so it can be tested without the app. Times are in seconds.
//
// Tracks: Text (pop-ups, titles), Video (the footage), Captions (drawn from the
// transcript, never stored) and Voice (the footage's own sound, never stored).
// Cutting is ripple by default: taking a stretch out closes the gap on every track.

import type { CaptionCue, CaptionWord } from './captions'
import type { Range } from './clip'
import { wordsIn } from './tighten.ts'

export const EDIT_VERSION = 1
export const MAX_EDIT_ITEMS = 2000
export const MAX_EDIT_NAME = 80
export const MAX_TEXT = 200
/** Pieces shorter than this are dropped when a cut leaves them behind. */
export const MIN_ITEM = 0.04
export const DEFAULT_TEXT_LENGTH = 2.5
export const MAX_TRANSITION = 1.5
export const MIN_TRANSITION = 0.1
export const DEFAULT_TRANSITION = 0.3

export const VIDEO_TRACK = 'video'
export const TEXT_TRACK = 'text'

export type EffectKind = 'punch-in' | 'slow-zoom' | 'colour-pop' | 'black-white'
export type TransitionKind = 'crossfade' | 'dip-black' | 'quick-zoom' | 'swipe'
export type TrackKind = 'text' | 'video' | 'captions' | 'audio'

export const EFFECTS: readonly { kind: EffectKind; label: string; hint: string }[] = [
  { kind: 'punch-in', label: 'Punch-in', hint: 'Zooms in a little for emphasis' },
  { kind: 'slow-zoom', label: 'Slow zoom', hint: 'Drifts closer over the clip' },
  { kind: 'colour-pop', label: 'Colour pop', hint: 'More contrast and colour' },
  { kind: 'black-white', label: 'Black & white', hint: 'Removes the colour' },
]
export const TRANSITIONS: readonly { kind: TransitionKind; label: string }[] = [
  { kind: 'crossfade', label: 'Crossfade' },
  { kind: 'dip-black', label: 'Dip to black' },
  { kind: 'quick-zoom', label: 'Quick zoom' },
  { kind: 'swipe', label: 'Swipe' },
]
const EFFECT_KINDS = new Set<string>(EFFECTS.map(item => item.kind))
const TRANSITION_KINDS = new Set<string>(TRANSITIONS.map(item => item.kind))

export type Track = { id: string; kind: TrackKind; name: string }
export type Transition = { kind: TransitionKind; length: number }
/** Footage: `sourceStart` is where in the video this stretch begins. */
export type ClipItem = {
  id: string; track: typeof VIDEO_TRACK; kind: 'clip'
  start: number; length: number; sourceStart: number
  effects: EffectKind[]
  /** Plays over the first `length` seconds of this clip, joining it to the one before. */
  transition?: Transition
}
export type TextItem = { id: string; track: typeof TEXT_TRACK; kind: 'text'; start: number; length: number; text: string }
export type Item = ClipItem | TextItem

export type EditSource = {
  path: string; name: string; duration: number; width: number; height: number
  /** A version of the video the app can play smoothly, when one was made. */
  previewPath?: string
}
export type EditFormat = 'portrait' | 'landscape'

export type EditDocument = {
  version: typeof EDIT_VERSION
  id: string
  name: string
  source: EditSource
  format: EditFormat
  tracks: Track[]
  items: Item[]
  /** What was said, in source time. The Captions and Words lanes are drawn from it. */
  transcript: CaptionCue[]
  createdAt: number
  updatedAt: number
}

export const DEFAULT_TRACKS: readonly Track[] = [
  { id: TEXT_TRACK, kind: 'text', name: 'Text' },
  { id: VIDEO_TRACK, kind: 'video', name: 'Video' },
  { id: 'captions', kind: 'captions', name: 'Captions' },
  { id: 'voice', kind: 'audio', name: 'Voice' },
]

const end = (item: { start: number; length: number }) => item.start + item.length
const round = (value: number) => Math.round(value * 1000) / 1000

export const isClip = (item: Item): item is ClipItem => item.kind === 'clip'
export const isText = (item: Item): item is TextItem => item.kind === 'text'

export function freshId(doc: Pick<EditDocument, 'items'>) {
  let top = 0
  for (const item of doc.items) {
    const number = Number(item.id.slice(1))
    if (Number.isInteger(number) && number > top) top = number
  }
  return `i${top + 1}`
}

/** An id that is free after the ones already handed out in the same operation. */
function idMaker(doc: Pick<EditDocument, 'items'>) {
  let top = Number(freshId(doc).slice(1)) - 1
  return () => `i${++top}`
}

export function newEdit(input: { id: string; name: string; source: EditSource; transcript: readonly CaptionCue[]; now: number }): EditDocument {
  const { source } = input
  return {
    version: EDIT_VERSION,
    id: input.id,
    name: cleanEditName(input.name) || 'Untitled edit',
    source,
    format: 'portrait',
    tracks: DEFAULT_TRACKS.map(track => ({ ...track })),
    items: [{
      id: 'i1', track: VIDEO_TRACK, kind: 'clip', start: 0, length: source.duration, sourceStart: 0, effects: [],
    }],
    transcript: [...input.transcript],
    createdAt: input.now,
    updatedAt: input.now,
  }
}

export const cleanEditName = (value: string) => value.replace(/\s+/g, ' ').trim().slice(0, MAX_EDIT_NAME)

// ------------------------------------------------------------------ reading

export const videoClips = (doc: EditDocument): ClipItem[] =>
  doc.items.filter(isClip).sort((a, b) => a.start - b.start)

export const textItems = (doc: EditDocument): TextItem[] =>
  doc.items.filter(isText).sort((a, b) => a.start - b.start)

export function editDuration(doc: EditDocument) {
  return videoClips(doc).reduce((top, item) => Math.max(top, end(item)), 0)
}

export const findItem = (doc: EditDocument, id: string | null) => doc.items.find(item => item.id === id)

/** The footage showing at timeline time `time`. The end of the last clip counts as inside it. */
export function clipAt(doc: EditDocument, time: number): ClipItem | undefined {
  const clips = videoClips(doc)
  return clips.find(item => time >= item.start && time < end(item)) ?? (clips.length && time >= end(clips[clips.length - 1]) ? clips[clips.length - 1] : undefined)
}

export function timelineToSource(doc: EditDocument, time: number): number | null {
  const clip = clipAt(doc, time)
  return clip ? clip.sourceStart + Math.min(time, end(clip)) - clip.start : null
}

/** Every place on the timeline that shows part of the source range. A range used twice appears twice. */
export function sourceToTimeline(doc: EditDocument, range: Range): Range[] {
  const found: Range[] = []
  for (const clip of videoClips(doc)) {
    const from = Math.max(range.start, clip.sourceStart)
    const to = Math.min(range.end, clip.sourceStart + clip.length)
    if (to - from > 1e-6) found.push({ start: clip.start + from - clip.sourceStart, end: clip.start + to - clip.sourceStart })
  }
  return found
}

/** The words of the transcript as they sit on the edited timeline. */
export function timelineWords(doc: EditDocument): CaptionWord[] {
  const words: CaptionWord[] = []
  for (const clip of videoClips(doc)) {
    const range = { start: clip.sourceStart, end: clip.sourceStart + clip.length }
    for (const word of wordsIn(doc.transcript, range)) {
      const start = clip.start + Math.max(word.start, range.start) - range.start
      const finish = clip.start + Math.min(word.end, range.end) - range.start
      if (finish - start >= 0.02) words.push({ text: word.text, start, end: finish })
    }
  }
  return words.sort((a, b) => a.start - b.start)
}

/** The same words grouped into short caption lines. */
export function timelineCaptions(doc: EditDocument, perLine = 6): CaptionCue[] {
  const words = timelineWords(doc)
  const lines: CaptionCue[] = []
  for (let index = 0; index < words.length; index += perLine) {
    const group = words.slice(index, index + perLine)
    lines.push({ start: group[0].start, end: group[group.length - 1].end, text: group.map(word => word.text.trim()).join(' '), words: group })
  }
  return lines
}

// ----------------------------------------------------------------- changing

const touch = (doc: EditDocument, patch: Partial<EditDocument>, now = Date.now()): EditDocument => ({ ...doc, ...patch, updatedAt: now })

export function updateItem(doc: EditDocument, id: string, patch: Partial<TextItem>): EditDocument {
  const item = findItem(doc, id)
  if (!item || !isText(item)) return doc
  const next: TextItem = {
    ...item, ...patch,
    start: Math.max(0, patch.start ?? item.start),
    length: Math.max(0.2, patch.length ?? item.length),
    text: (patch.text ?? item.text).slice(0, MAX_TEXT),
  }
  return touch(doc, { items: doc.items.map(other => other.id === id ? next : other) })
}

export function addText(doc: EditDocument, start: number, text = 'Your text', length = DEFAULT_TEXT_LENGTH): EditDocument {
  if (doc.items.length >= MAX_EDIT_ITEMS) return doc
  const total = editDuration(doc)
  const from = Math.min(Math.max(0, start), Math.max(0, total - 0.2))
  const item: TextItem = { id: freshId(doc), track: TEXT_TRACK, kind: 'text', start: from, length: Math.min(length, Math.max(0.2, total - from)), text: text.slice(0, MAX_TEXT) }
  return touch(doc, { items: [...doc.items, item] })
}

/** Cuts one item in two at `time`. Footage keeps its effects; the second half has no transition. */
export function splitAt(doc: EditDocument, id: string, time: number): EditDocument {
  const item = findItem(doc, id)
  if (!item || time <= item.start + MIN_ITEM || time >= end(item) - MIN_ITEM || doc.items.length >= MAX_EDIT_ITEMS) return doc
  const cut = round(time - item.start)
  const second: Item = { ...item, id: freshId(doc), start: round(item.start + cut), length: round(item.length - cut) }
  if (isClip(item) && isClip(second)) {
    second.sourceStart = round(item.sourceStart + cut)
    delete second.transition
  }
  const first: Item = { ...item, length: cut }
  return touch(doc, { items: doc.items.flatMap(other => other.id === id ? [first, second] : [other]) })
}

/**
 * Takes the timeline range out of every track and closes the gap. Footage that
 * straddles it is split, text that straddles it is shortened, and anything after
 * it moves earlier by the length removed.
 */
export function rippleDelete(doc: EditDocument, range: Range): EditDocument {
  let from = Math.max(0, range.start)
  let to = Math.min(editDuration(doc), range.end)
  if (to - from <= 1e-6) return doc
  // A sliver of footage left either side of a cut is not worth keeping: take it with the cut.
  for (const clip of videoClips(doc)) {
    if (clip.start < from && from - clip.start <= MIN_ITEM && end(clip) > from) from = clip.start
    if (end(clip) > to && end(clip) - to <= MIN_ITEM && clip.start < to) to = end(clip)
  }
  const gap = to - from
  const nextId = idMaker(doc)
  const items: Item[] = []
  for (const item of doc.items) {
    const finish = end(item)
    if (finish <= from + 1e-9) { items.push(item); continue }
    if (item.start >= to - 1e-9) { items.push({ ...item, start: round(item.start - gap) }); continue }
    if (item.start >= from && finish <= to) continue
    const before = from - item.start
    const after = finish - to
    if (isClip(item)) {
      if (before > MIN_ITEM) items.push({ ...item, length: round(before) })
      if (after > MIN_ITEM) {
        const part: ClipItem = { ...item, id: before > MIN_ITEM ? nextId() : item.id, start: round(from), length: round(after), sourceStart: round(item.sourceStart + (to - item.start)) }
        // A transition belongs to the start of a clip, and this piece no longer starts where the clip did.
        delete part.transition
        items.push(part)
      }
    } else {
      const length = round((before > 0 ? before : 0) + (after > 0 ? after : 0))
      if (length >= MIN_ITEM) items.push({ ...item, start: round(Math.min(item.start, from)), length })
    }
  }
  return touch(doc, { items })
}

/** Removes an item. Footage is ripple-deleted; text is just removed. */
export function deleteItem(doc: EditDocument, id: string): EditDocument {
  const item = findItem(doc, id)
  if (!item) return doc
  if (isClip(item)) return videoClips(doc).length <= 1 ? doc : rippleDelete(doc, { start: item.start, end: end(item) })
  return touch(doc, { items: doc.items.filter(other => other.id !== id) })
}

/** Removes stretches of the original video wherever they appear on the timeline. */
export function cutSourceRanges(doc: EditDocument, ranges: readonly Range[]): EditDocument {
  const onTimeline = ranges.flatMap(range => sourceToTimeline(doc, range)).sort((a, b) => b.start - a.start)
  let next = doc
  for (const range of onTimeline) next = rippleDelete(next, range)
  return next
}

/** Adds a copy of a stretch of the video at the very start, pushing everything else later. */
export function prependHook(doc: EditDocument, range: Range): EditDocument {
  const length = round(range.end - range.start)
  if (length < MIN_ITEM || range.start < 0 || range.end > doc.source.duration || doc.items.length >= MAX_EDIT_ITEMS) return doc
  const hook: ClipItem = { id: freshId(doc), track: VIDEO_TRACK, kind: 'clip', start: 0, length, sourceStart: round(range.start), effects: [] }
  const items = doc.items.map(item => ({ ...item, start: round(item.start + length) }))
  return touch(doc, { items: [hook, ...items] })
}

export function toggleEffect(doc: EditDocument, id: string, kind: EffectKind): EditDocument {
  const item = findItem(doc, id)
  if (!item || !isClip(item) || !EFFECT_KINDS.has(kind)) return doc
  const effects = item.effects.includes(kind) ? item.effects.filter(effect => effect !== kind) : [...item.effects, kind]
  return touch(doc, { items: doc.items.map(other => other.id === id ? { ...item, effects } : other) })
}

/** Sets the transition into a clip. The first clip has nothing before it, so it cannot have one. */
export function setTransition(doc: EditDocument, id: string, transition: Transition | null): EditDocument {
  const item = findItem(doc, id)
  if (!item || !isClip(item) || item.start <= 1e-6) return doc
  const next: ClipItem = { ...item }
  if (!transition || !TRANSITION_KINDS.has(transition.kind)) delete next.transition
  else next.transition = { kind: transition.kind, length: round(Math.min(MAX_TRANSITION, Math.max(MIN_TRANSITION, Math.min(transition.length, item.length / 2)))) }
  return touch(doc, { items: doc.items.map(other => other.id === id ? next : other) })
}

export const setEditName = (doc: EditDocument, name: string) => touch(doc, { name: cleanEditName(name) || doc.name })
export const setFormat = (doc: EditDocument, format: EditFormat) => format === doc.format ? doc : touch(doc, { format })
export const setTranscript = (doc: EditDocument, transcript: readonly CaptionCue[]) => touch(doc, { transcript: [...transcript] })

// ---------------------------------------------------------------- saving

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : ''

function parseItem(value: unknown, duration: number): Item | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (typeof item.id !== 'string' || !/^i\d{1,9}$/.test(item.id)) return null
  if (!finite(item.start) || !finite(item.length) || item.start < 0 || item.length < MIN_ITEM || item.start > 86_400 * 2 || item.length > 86_400 * 2) return null
  if (item.kind === 'text') {
    return { id: item.id, track: TEXT_TRACK, kind: 'text', start: item.start, length: item.length, text: text(item.text, MAX_TEXT) }
  }
  if (item.kind !== 'clip' || !finite(item.sourceStart) || item.sourceStart < 0 || item.sourceStart + item.length > duration + 0.01) return null
  const effects = Array.isArray(item.effects)
    ? [...new Set(item.effects.filter((effect): effect is EffectKind => typeof effect === 'string' && EFFECT_KINDS.has(effect)))]
    : []
  const clip: ClipItem = { id: item.id, track: VIDEO_TRACK, kind: 'clip', start: item.start, length: item.length, sourceStart: item.sourceStart, effects }
  const transition = item.transition as Record<string, unknown> | undefined
  if (transition && typeof transition.kind === 'string' && TRANSITION_KINDS.has(transition.kind) && finite(transition.length)) {
    clip.transition = { kind: transition.kind as TransitionKind, length: Math.min(MAX_TRANSITION, Math.max(MIN_TRANSITION, transition.length)) }
  }
  return clip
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

/** Reads a saved edit, or returns null when it is not a usable one. Footage that overlaps is dropped. */
export function parseEdit(raw: string | null): EditDocument | null {
  try {
    const data = JSON.parse(raw ?? 'null') as Record<string, unknown> | null
    if (!data || data.version !== EDIT_VERSION || typeof data.id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(data.id)) return null
    const source = data.source as Record<string, unknown> | undefined
    if (!source || typeof source.path !== 'string' || !finite(source.duration) || source.duration <= 0) return null
    const info: EditSource = {
      path: source.path, name: text(source.name, 260), duration: source.duration,
      width: finite(source.width) ? source.width : 0, height: finite(source.height) ? source.height : 0,
      ...(typeof source.previewPath === 'string' && source.previewPath ? { previewPath: source.previewPath } : {}),
    }
    if (!Array.isArray(data.items) || data.items.length > MAX_EDIT_ITEMS) return null
    const seen = new Set<string>()
    const items: Item[] = []
    for (const entry of data.items) {
      const item = parseItem(entry, info.duration)
      if (item && !seen.has(item.id)) { seen.add(item.id); items.push(item) }
    }
    const clips = items.filter(isClip).sort((a, b) => a.start - b.start)
    if (!clips.length || clips.some((clip, index) => index > 0 && clip.start < end(clips[index - 1]) - 0.001)) return null
    const cues = Array.isArray(data.transcript) ? data.transcript.flatMap(cue => { const parsed = parseCue(cue); return parsed ? [parsed] : [] }) : []
    return {
      version: EDIT_VERSION, id: data.id,
      name: cleanEditName(text(data.name, 400)) || 'Untitled edit',
      source: info, format: data.format === 'landscape' ? 'landscape' : 'portrait',
      tracks: DEFAULT_TRACKS.map(track => ({ ...track })), items, transcript: cues,
      createdAt: finite(data.createdAt) ? data.createdAt : 0, updatedAt: finite(data.updatedAt) ? data.updatedAt : 0,
    }
  } catch {
    return null
  }
}

export const serializeEdit = (doc: EditDocument) => JSON.stringify(doc)

// --------------------------------------------------------------- the list

export type EditMeta = { id: string; name: string; sourceName: string; sourcePath: string; duration: number; updatedAt: number }
export const EDITS_KEY = 'minividcut.edits'
export const editFileId = (id: string) => `edit-${id}`

export const metaOf = (doc: EditDocument): EditMeta => ({
  id: doc.id, name: doc.name, sourceName: doc.source.name, sourcePath: doc.source.path, duration: editDuration(doc), updatedAt: doc.updatedAt,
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
      list.push({
        id: item.id, name, sourceName: text(item.sourceName, 260), sourcePath: text(item.sourcePath, 2000),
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
