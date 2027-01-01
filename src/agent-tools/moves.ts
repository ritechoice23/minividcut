// Changes that take more than one editor action: layouts, second cameras, overlays, copied looks.

import { addTrack, isClip, isText, isVisual, mediaById, placeMedia, splitAt, type ClipItem, type EditDocument, type Item } from '../edit-doc.ts'
import { centerFace } from '../edit-analysis.ts'
import { unmoved } from '../edit-motion.ts'
import { setProps } from '../edit-render.ts'
import type { Props } from '../edit-properties.ts'
import type { Range } from '../clip'

const round = (value: number) => Math.round(value * 1000) / 1000
const end = (item: Item) => item.start + item.length
export const itemOf = (doc: EditDocument, id: string): Item => {
  const item = doc.items.find(entry => entry.id === id)
  if (!item) throw Error(`There is no item ${id} in this edit.`)
  return item
}
const level = (doc: EditDocument, item: Item) => doc.tracks.findIndex(track => track.id === item.track)

/** Lays part of a file over the edit on the lowest track that is free there and above all footage under it. */
export function addFootage(doc: EditDocument, given: { media: string; at: number; from: number; length: number; sound: boolean }): EditDocument {
  const media = mediaById(doc, given.media)
  if (!media || media.kind === 'audio') throw Error(media ? 'That is a sound. Use place-media for it.' : `There is no media ${given.media}.`)
  if (media.kind === 'video' && given.from + given.length > media.duration + 0.05) throw Error(`${media.id} is ${media.duration.toFixed(1)}s long, so it cannot show ${given.from}s to ${(given.from + given.length).toFixed(1)}s.`)
  const range = { start: given.at, end: given.at + given.length }
  const meets = doc.items.filter(item => isVisual(item) && item.start < range.end && end(item) > range.start)
  const above = Math.max(-1, ...meets.map(item => level(doc, item))) + 1
  let next = doc
  let track = doc.tracks.slice(above).find(entry => !entry.locked && !entry.hidden)?.id
  if (!track) {
    const layer = addTrack(doc)
    if (!layer) throw Error('No more tracks can be added.')
    next = layer.doc
    track = layer.id
  }
  const id = placeMedia({ ...next, items: next.items.filter(item => item.track !== track) }, media.id, { track, start: given.at })
  const made = id?.doc.items.find(item => item.id === id.id)
  if (!made) throw Error('There is no room for it there.')
  // Ids are given over the whole edit, not only over what this track holds.
  const top = Math.max(0, ...next.items.map(item => Number(item.id.slice(1)) || 0)) + 1
  const placed = { ...made, id: `i${top}`, start: round(given.at), length: round(given.length), ...(made.kind === 'clip' ? { sourceStart: round(given.from) } : {}) }
  const out = { ...next, items: [...next.items, placed as Item], updatedAt: Date.now() }
  return given.sound || media.kind === 'image' ? out : setProps(out, placed.id, { muted: true })
}

const LOOKS: Record<string, readonly (keyof Props)[]> = {
  colour: ['filter', 'intensity', 'warmth', 'contrast', 'saturation', 'brightness', 'grade', 'roomGrade'],
  framing: ['x', 'y', 'scale', 'rotation', 'crop', 'fit'],
  lettering: ['title', 'font', 'weight', 'size', 'italic', 'align', 'color', 'tracking', 'outline', 'outlineColor', 'boxOpacity', 'boxColor', 'animation', 'x', 'y'],
}
export function copyLook(doc: EditDocument, from: string, items: readonly string[], what: string): EditDocument {
  const model = itemOf(doc, from)
  const fits = what === 'lettering' ? isText : isVisual
  if (!fits(model)) throw Error(what === 'lettering' ? `${from} is not a text.` : `${from} is not a picture.`)
  const look = Object.fromEntries(LOOKS[what].map(key => [key, model.props?.[key]]))
  const chosen = new Set(items.map(id => {
    if (!fits(itemOf(doc, id))) throw Error(`${id} is a ${itemOf(doc, id).kind}, so that look does not fit it.`)
    return id
  }))
  return {
    ...doc, updatedAt: Date.now(), items: doc.items.map(item => {
      if (!chosen.has(item.id) || item.id === from) return item
      const props = Object.fromEntries(Object.entries({ ...item.props, ...look }).filter(([, value]) => value !== undefined))
      return { ...item, props } as Item
    }),
  }
}

/** Puts two pictures that play together into one frame. Nothing is stretched. */
export function arrange(doc: EditDocument, given: { layout: string; first: string; second: string; corner?: string }): EditDocument {
  const [first, second] = [itemOf(doc, given.first), itemOf(doc, given.second)]
  if (!isVisual(first) || !isVisual(second)) throw Error('Both must be footage or pictures.')
  if (first.track === second.track || first.start >= end(second) || end(first) <= second.start) throw Error('They must play at the same time, on two tracks.')
  if (given.layout === 'corner' && level(doc, second) < level(doc, first)) throw Error(`${second.id} is on a track below ${first.id}, so it would be hidden. Swap them, or move it to a higher track.`)
  const frame = doc.format === 'portrait' ? 9 / 16 : 16 / 9
  /** Size and place of an item in a part of the frame, in percent. It fills the part when what overflows is off screen. */
  const into = (item: Item, part: { x: number; y: number; w: number; h: number }): Props => {
    const media = 'media' in item ? mediaById(doc, item.media) : undefined
    const ratio = media && media.width > 0 && media.height > 0 ? media.width / media.height : frame
    // `fit` shows the whole picture at 100, so its size in the frame is known.
    const [w, h] = ratio > frame ? [100, 100 * frame / ratio] : [100 * ratio / frame, 100]
    const [fill, whole] = [Math.max(part.w / w, part.h / h), Math.min(part.w / w, part.h / h)]
    const spills = part.w >= 100 && w * fill >= part.w && h * fill <= part.h + 0.01
    return { fit: true, x: part.x, y: part.y, scale: round(Math.min(400, (spills ? fill : whole) * 100)), crop: 0, rotation: 0, ...unmoved(item.props, ['x', 'y', 'scale', 'rotation', 'crop']) }
  }
  let parts: [Props, Props]
  if (given.layout === 'stacked') parts = [into(first, { x: 0, y: -25, w: 100, h: 50 }), into(second, { x: 0, y: 25, w: 100, h: 50 })]
  else if (given.layout === 'side-by-side') parts = [into(first, { x: -25, y: 0, w: 50, h: 100 }), into(second, { x: 25, y: 0, w: 50, h: 100 })]
  else {
    const [up, side] = (given.corner ?? 'top-right').split('-')
    const small = into(second, { x: 0, y: 0, w: 32, h: 32 })
    parts = [{}, { ...small, x: side === 'left' ? -31 : 31, y: up === 'top' ? -31 : 31 }]
  }
  const next = Object.keys(parts[0]).length ? setProps(doc, first.id, parts[0]) : doc
  return setProps(next, second.id, parts[1])
}

/** Moves a clip so that `offset` holds: a time in it plus the offset is the same moment in the clip that stays. */
export function lineUp(doc: EditDocument, moved: ClipItem, stays: ClipItem, offset: number, sound: boolean): EditDocument {
  if (moved.track === stays.track) throw Error('They are on the same track. Move one to another track first.')
  if ([moved, stays].some(clip => clip.props?.speeds?.length || (clip.props?.rate ?? 1) !== 1)) throw Error('Both must play at normal speed.')
  let start = stays.start + moved.sourceStart + offset - stays.sourceStart
  let { sourceStart, length } = moved
  if (start < 0) { sourceStart -= start; length += start; start = 0 }
  if (length < 0.2) throw Error('Lined up, that clip would lie before the start of the edit.')
  const next: ClipItem = { ...moved, start: round(start), sourceStart: round(sourceStart), length: round(length) }
  if (doc.items.some(item => item.id !== moved.id && item.track === moved.track && isVisual(item) && item.start < end(next) - 0.001 && end(item) > next.start + 0.001)) throw Error('Another clip on that track is in the way. Move the clip to a free track first.')
  if (next.start === moved.start && next.length === moved.length && (sound || moved.props?.muted)) throw Error('They are lined up already.')
  const out = { ...doc, updatedAt: Date.now(), items: doc.items.map(item => item.id === moved.id ? next : item) }
  return sound ? out : setProps(out, moved.id, { muted: true })
}

export function switchCamera(doc: EditDocument, track: string, range: Range): EditDocument {
  if (range.end - range.start < 0.2) throw Error('The stretch is too short.')
  const shown = doc.tracks.findIndex(entry => entry.id === track)
  const mine = doc.items.filter(item => isVisual(item) && item.track === track && item.start < range.end && end(item) > range.start)
  const reach = mine.reduce((sum, item) => sum + Math.min(end(item), range.end) - Math.max(item.start, range.start), 0)
  if (reach < range.end - range.start - 0.05) throw Error('That track has no picture for all of that stretch.')
  const over = (from: EditDocument) => from.items.filter(item => isVisual(item) && level(from, item) > shown && item.start < range.end - 0.02 && end(item) > range.start + 0.02)
  const blocks = over(doc)
  if (!blocks.length) throw Error('That picture is showing there already.')
  const loud = blocks.find(item => isClip(item) && !item.props?.muted && !doc.tracks[level(doc, item)].muted)
  if (loud) throw Error(`The sound of ${loud.id} would be lost with its picture. Mute it first, or keep the camera with the good sound on the lowest track.`)
  let next = doc
  for (const time of [range.start, range.end]) for (const item of over(next)) if (item.start < time - 0.05 && end(item) > time + 0.05) next = splitAt(next, item.id, time)
  const gone = new Set(over(next).filter(item => item.start >= range.start - 0.06 && end(item) <= range.end + 0.06).map(item => item.id))
  return { ...next, items: next.items.filter(item => !gone.has(item.id)), updatedAt: Date.now() }
}

/** The middle of a face, as fractions of the footage's width and height. */
export type Face = { x: number; y: number }

/** Moves each clip so that its speaker is in the middle. Pieces of one stretch of footage get the same place, so the picture does not jump at a cut. */
export async function centerSpeaker(doc: EditDocument, clips: readonly ClipItem[], faceIn: (clip: ClipItem) => Promise<Face | null>, stopped: () => boolean) {
  const JUMP = 0.06
  const seen = new Map<string, Face[]>()
  const unsure: string[] = []
  let next = doc
  let found = 0
  for (const clip of clips) {
    if (stopped()) break
    const face = await faceIn(clip)
    if (!face) { unsure.push(clip.id); continue }
    const before = seen.get(clip.media) ?? []
    const place = before.find(other => Math.abs(other.x - face.x) < JUMP && Math.abs(other.y - face.y) < JUMP) ?? face
    if (place === face) seen.set(clip.media, [...before, face])
    // A keyframed move would override the place.
    next = setProps(next, clip.id, { ...centerFace(next, clip, place), ...unmoved(clip.props) })
    found++
  }
  return { doc: next, found, unsure }
}

const MOST_DOWN = 18
/** Below this nobody hears the difference. */
const SAME = 1
/** Turns recordings down to the quietest of them, counting the volume each was already given. Items keep their differences within one recording. */
export async function matchVolume(doc: EditDocument, loudness: (media: string) => Promise<number | null>) {
  const speaks = (item: Item) => (item.kind === 'clip' || item.kind === 'audio') && !item.props?.muted && !doc.tracks.find(track => track.id === item.track)?.muted && !!mediaById(doc, item.media)?.transcript.length
  const files = [...new Set(doc.items.flatMap(item => speaks(item) && 'media' in item ? [item.media] : []))]
  if (files.length < 2) throw Error('There is only one recording with speech, so there is nothing to match.')
  const levels = new Map<string, number>()
  const given = (file: string) => Math.max(...doc.items.flatMap(item => speaks(item) && 'media' in item && item.media === file ? [item.props?.gain ?? 0] : []))
  for (const file of files) { const level = await loudness(file); if (level !== null) levels.set(file, level + given(file)) }
  if (levels.size < 2) throw Error('Fewer than two recordings could be measured.')
  const lowest = Math.min(...levels.values())
  const down = new Map([...levels].map(([file, level]) => [file, -Math.round(Math.min(MOST_DOWN, level - lowest) * 2) / 2]))
  if ([...down.values()].every(change => change > -SAME)) throw Error('The recordings are already about as loud as each other.')
  let next = doc
  for (const item of doc.items) {
    const change = speaks(item) && 'media' in item ? down.get(item.media) ?? 0 : 0
    if (change <= -SAME) next = setProps(next, item.id, { gain: Math.max(-60, (item.props?.gain ?? 0) + change) })
  }
  return { doc: next, lines: [...levels].map(([file, level]) => `${mediaById(doc, file)?.name}: ${level.toFixed(1)} LUFS${down.get(file)! <= -SAME ? `, turned down ${-down.get(file)!} dB` : ''}.`) }
}
