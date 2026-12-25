// A sound that goes round again until it has filled a stretch, as one item on the timeline.

import { findItem, laneItems, mediaById, MIN_ITEM, type AudioItem, type EditDocument } from './edit-doc.ts'

const round = (value: number) => Math.round(value * 1000) / 1000
const end = (item: { start: number; length: number }) => item.start + item.length

/** Where everything else in the edit ends, which is how far a repeated sound runs when nobody says. */
export const restEnds = (doc: EditDocument, id: string) => doc.items.reduce((last, item) => item.id === id ? last : Math.max(last, end(item)), 0)

/** Repeats a sound up to a moment, or to the end of the edit. It stops before the next sound on its track. */
export function repeatSound(doc: EditDocument, id: string, to?: number): EditDocument {
  const item = findItem(doc, id)
  if (item?.kind !== 'audio') throw Error('Only a sound can be repeated. Separate the sound of a clip first.')
  if (item.props?.reverse || item.props?.freeze) throw Error('A sound that plays backwards cannot be repeated.')
  const media = mediaById(doc, item.media)
  if (!media) throw Error('The file of this sound is missing.')
  const next = laneItems(doc, item.track, 'audio').find(other => other.start >= end(item) - 0.001 && other.id !== id)
  const wanted = to ?? restEnds(doc, id)
  const last = Math.min(wanted, next?.start ?? Infinity)
  if (next && last < end(item) + 0.01) throw Error(`Another sound (${next.id}) follows right after it on the same track. Delete or move that one first.`)
  if (last - item.start < MIN_ITEM || (to === undefined && last <= end(item) + 0.001)) throw Error('This sound already reaches the end of the edit. Say how far it should run.')
  const repeated: AudioItem = { ...item, loop: true, sourceStart: item.sourceStart % media.duration, length: round(last - item.start) }
  return { ...doc, updatedAt: Date.now(), items: doc.items.map(entry => entry === item ? repeated : entry) }
}

/** Lets a sound play once, cutting it where its file ends. */
export function playOnce(doc: EditDocument, id: string): EditDocument {
  const item = findItem(doc, id)
  if (item?.kind !== 'audio' || !item.loop) throw Error('This sound is not repeating.')
  const media = mediaById(doc, item.media)
  if (!media) throw Error('The file of this sound is missing.')
  const { loop: _loop, ...plain } = item
  const once: AudioItem = { ...plain, length: round(Math.min(item.length, (media.duration - item.sourceStart) / (item.props?.rate ?? 1))) }
  return { ...doc, updatedAt: Date.now(), items: doc.items.map(entry => entry === item ? once : entry) }
}
