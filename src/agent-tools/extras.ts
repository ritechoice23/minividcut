// What an assistant adds that is not in the footage: a logo, a closing frame, music, and smooth fades.

import { sourceAt } from '../edit-time.ts'
import { BRAND } from '../brand.ts'
import { addMedia, addText, addTrack, freshId, isClip, laneItems, laneOf, mediaById, placeMedia, type ClipItem, type EditDocument, type Item, type Lane } from '../edit-doc.ts'
import type { HandoffFile } from '../edit-handoff.ts'
import { position, type Props } from '../edit-properties.ts'
import { setProps } from '../edit-render.ts'
import { addFootage, itemOf } from './moves.ts'

const round = (value: number) => Math.round(value * 1000) / 1000
const end = (item: Item) => item.start + item.length
/** The logo and the plain dark picture behind a closing frame. */
export type BrandFiles = { logo: HandoffFile; backdrop: HandoffFile }
export type FoundTrack = { id: string; title: string }

/** Fades pictures, texts and shapes in or out. Pictures under them show through meanwhile. */
export function fadeItems(doc: EditDocument, ids: readonly string[], given: { in?: number; out?: number }): EditDocument {
  const [fadeIn, fadeOut] = [given.in ?? 0, given.out ?? 0]
  if (!fadeIn && !fadeOut) throw Error('Give “in” or “out” in seconds.')
  return ids.reduce((next, id) => {
    const item = itemOf(next, id)
    if (item.kind === 'audio') throw Error(`${id} is a sound. Use set-fade for it.`)
    if (item.props?.motion?.length) throw Error(`${id} already has keyframes. Change its opacity with those.`)
    if (fadeIn + fadeOut > item.length) throw Error(`${id} is only ${item.length.toFixed(1)}s long, so it cannot fade for ${(fadeIn + fadeOut).toFixed(1)}s.`)
    const at = (time: number, seen: boolean) => { const spot = position(item.props ?? {}, 0); return { ...spot, opacity: seen ? spot.opacity : 0, at: round(time) } }
    return setProps(next, id, { motion: [
      ...(fadeIn ? [at(0, false), at(fadeIn, true)] : []),
      ...(fadeOut ? [...(fadeIn && fadeIn + fadeOut >= item.length - 0.001 ? [] : [at(item.length - fadeOut, true)]), at(item.length, false)] : []),
    ] })
  }, doc)
}

/** A track where this lane is free for a while, the topmost first, or a new one. */
function freeTrack(doc: EditDocument, lane: Lane, start: number, length: number): { doc: EditDocument; track: string } {
  const free = [...doc.tracks].reverse().find(track => !track.locked && !track.hidden && !(lane === 'audio' && track.muted) && !laneItems(doc, track.id, lane).some(item => item.start < start + length && end(item) > start))
  if (free) return { doc, track: free.id }
  const layer = addTrack(doc)
  if (!layer) throw Error('No more tracks can be added.')
  return { doc: layer.doc, track: layer.id }
}

/** Shows a picture file over everything at that moment and says which item it became. */
function showPicture(doc: EditDocument, file: HandoffFile, at: number, length: number, props: Props): { doc: EditDocument; id: string } {
  const added = addMedia(doc, file)
  if (!added) throw Error('No more files can be added to this edit.')
  return showMedia(added.doc, added.id, at, length, props)
}
function showMedia(doc: EditDocument, media: string, at: number, length: number, props: Props) {
  const next = addFootage(doc, { media, at, from: 0, length, sound: false })
  const id = next.items.at(-1)!.id
  return { doc: setProps(next, id, props), id }
}

export const addLogo = (doc: EditDocument, logo: HandoffFile, given: { at: number; length: number; size?: number; x?: number; y?: number }) =>
  showPicture(doc, logo, given.at, given.length, { fit: true, scale: given.size ?? 30, x: given.x ?? 0, y: given.y ?? 0 })

/** Breaks a line at spaces so that it fits the frame. */
function wrap(text: string, most: number): string {
  const lines: string[] = []
  for (const word of text.replace(/\s+/g, ' ').trim().split(' ')) {
    const last = lines.at(-1)
    if (last !== undefined && last.length + word.length + 1 <= most) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  return lines.join('\n')
}

export type EndCard = { at?: number; length?: number; blend?: number; title?: string; line?: string; link?: string; logo?: string }
/** A closing frame that blends in over the last picture: logo, name, one line and an address. */
export function addEndCard(doc: EditDocument, files: BrandFiles, given: EndCard): EditDocument {
  const own = given.title !== undefined
  const last = Math.max(0, ...doc.items.filter(item => laneOf(item) !== 'audio').map(end))
  const blend = given.blend ?? 0.6
  const length = given.length ?? 5
  if (blend * 2 > length) throw Error('The blend may take at most half of the closing frame.')
  const at = given.at ?? Math.max(0, last - blend)
  const wide = doc.format === 'landscape'
  const logo = given.logo === undefined ? undefined : mediaById(doc, given.logo)
  if (given.logo !== undefined && logo?.kind !== 'image') throw Error(`${given.logo} is not a picture in this edit.`)

  const back = showPicture(doc, files.backdrop, at, length, {})
  let next = back.doc
  const made = [back.id]
  const pictured = !!logo || !own
  if (pictured) {
    const props: Props = { fit: true, scale: wide ? 32 : 34, y: wide ? -20 : -13 }
    const shown = logo ? showMedia(next, logo.id, at, length, props) : showPicture(next, files.logo, at, length, props)
    next = shown.doc
    made.push(shown.id)
  }
  // Without a logo the words move up to the middle.
  const lift = pictured ? 0 : wide ? 10 : 6
  const words = [
    { text: wrap(given.title ?? BRAND.name, wide ? 30 : 16), props: { size: wide ? 46 : 26, weight: 'Bold', color: '#ffffff', y: (wide ? 8 : 3) - lift } },
    { text: wrap(given.line ?? (own ? '' : BRAND.line), wide ? 60 : 32), props: { size: wide ? 20 : 12, weight: 'Regular', color: '#d8d6cf', y: (wide ? 21 : 10) - lift } },
    { text: given.link ?? (own ? '' : BRAND.address), props: { size: wide ? 26 : 15, weight: 'Bold', color: BRAND.lime, y: (wide ? 34 : 18) - lift } },
  ] satisfies { text: string; props: Props }[]
  for (const { text, props } of words) {
    if (!text) continue
    const spot = freeTrack(next, 'text', at, length)
    const added = addText(spot.doc, { track: spot.track, start: at }, text, length)
    if (!added) throw Error('This edit cannot take more text.')
    next = setProps(added.doc, added.id, props)
    made.push(added.id)
  }
  return blend ? fadeItems(next, made, { in: blend }) : next
}

/** Lays a sound under the edit, going round again when it is shorter than asked. */
export function addSound(doc: EditDocument, file: HandoffFile, given: { at: number; length: number; volume: number; fadeIn: number; fadeOut: number; duck: boolean; loop: boolean }): EditDocument {
  if (!(given.length >= 0.2)) throw Error('There is nothing on the timeline there to play it under. Give a length.')
  const added = addMedia(doc, file)
  if (!added) throw Error('No more files can be added to this edit.')
  const length = given.loop ? given.length : Math.min(given.length, file.duration)
  const spot = freeTrack(added.doc, 'audio', given.at, length)
  const alone = { ...spot.doc, items: spot.doc.items.filter(item => item.track !== spot.track) }
  const made = placeMedia(alone, added.id, { track: spot.track, start: given.at })
  const item = made?.doc.items.find(entry => entry.id === made.id)
  if (item?.kind !== 'audio') throw Error('There is no room for it there.')
  const fade = (seconds: number) => Math.min(seconds, round(length / 3))
  const placed: Item = { ...item, id: freshId(spot.doc), start: round(given.at), length: round(length), ...(given.loop && length > file.duration ? { loop: true } : {}) }
  return setProps({ ...spot.doc, items: [...spot.doc.items, placed], updatedAt: Date.now() }, placed.id, {
    gain: given.volume, fadeIn: fade(given.fadeIn), fadeOut: fade(given.fadeOut), ...(given.duck ? { duck: true } : {}),
  })
}

/** The stretches of recordings that sound between two moments of the edit, in their own time. */
export function soundingParts(doc: EditDocument, from: number, to: number): { clip: ClipItem; at: number; start: number; seconds: number }[] {
  return doc.items.filter(isClip).filter(clip => !clip.props?.muted && !clip.props?.reverse && !clip.props?.freeze && !doc.tracks.find(track => track.id === clip.track)?.muted && clip.start < to && end(clip) > from)
    .sort((a, b) => a.start - b.start).map(clip => {
      const [first, last] = [Math.max(from, clip.start), Math.min(to, end(clip))]
      return { clip, at: first, start: sourceAt(clip, first), seconds: sourceAt(clip, last) - sourceAt(clip, first) }
    }).filter(part => part.seconds >= 0.3)
}
