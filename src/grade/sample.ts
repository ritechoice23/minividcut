// Looks at footage to match its colors: a few small pictures of each file, with and without its
// grade, measured where the face and the room are.

import { paint } from '../edit-canvas.ts'
import { isVisual, mediaById, type EditDocument, type Item, type Media } from '../edit-doc.ts'
import { releasePictures, syncPictures, type Pictures } from '../edit-export.ts'
import { makeOutline, outlineAt, spanOf } from '../edit-outline.ts'
import type { Props } from '../edit-properties.ts'
import { setProps } from '../edit-render.ts'
import { readyOutline } from '../edit-outline.ts'
import { momentOf } from '../edit-canvas.ts'
import { matchGrade, matchRoom, measure, middleOf, type Measured } from './match.ts'
import type { Grade } from './grade.ts'

type Visual = Item & { media: string }
const LONG = 720
/** One item on its own, with nothing on it but its colors, in the shape of its file. */
function alone(doc: EditDocument, item: Visual, media: Media, graded: boolean): EditDocument {
  const p = item.props ?? {}
  const keep: Props = { ...(p.rate ? { rate: p.rate } : {}), ...(p.speeds ? { speeds: p.speeds } : {}), ...(p.freeze ? { freeze: true } : {}), ...(p.reverse ? { reverse: true } : {}), caption: 'Off' }
  if (graded) for (const key of ['grade', 'roomGrade', 'behind', 'filter', 'intensity', 'warmth', 'contrast', 'saturation', 'brightness'] as const) if (p[key] !== undefined) Object.assign(keep, { [key]: p[key] })
  return { ...doc, media: [media], tracks: [{ id: item.track, name: 'One' }], items: [{ ...item, effects: [], transition: undefined, props: keep } as Item], markers: undefined }
}

/** Measures pictures of some items of one file. Throws when a face is wanted and the person cannot be outlined. */
async function look(doc: EditDocument, items: readonly Visual[], graded: boolean, signal: AbortSignal): Promise<Measured> {
  const media = mediaById(doc, items[0].media)
  if (!media?.width || !media.height) throw Error('This file has no picture.')
  const width = Math.round(media.width >= media.height ? LONG : LONG * media.width / media.height), height = Math.round(width * media.height / media.width)
  await makeOutline(media.path, items.map(spanOf), { signal, aside: true })
  const canvas = document.createElement('canvas'), flat = document.createElement('canvas')
  canvas.width = flat.width = width; canvas.height = flat.height = height
  const c = canvas.getContext('2d', { willReadFrequently: true })!, f = flat.getContext('2d', { willReadFrequently: true })!
  const found: Measured[] = []
  // Five moments in all, spread over what the edit uses of this file.
  const spots = Array.from({ length: 5 }, (_, at) => { const item = items[Math.floor((at + 0.5) / 5 * items.length)]; return { item, share: items.length >= 5 ? 0.5 : (at + 0.5) / 5 } })
  for (const { item, share } of media.kind === 'image' ? spots.slice(0, 1) : spots) {
    signal.throwIfAborted()
    const one = alone(doc, item, media, graded), time = item.start + item.length * share, pool: Pictures = new Map()
    try {
      const shown = await syncPictures(pool, one, time, signal), picture = shown.get(item.id)
      if (!picture) continue
      const moment = momentOf(one.items[0], picture, time)
      await readyOutline(media.path, moment)
      paint(c, one, time, id => shown.get(id), new Map())
      const outline = outlineAt(media.path, moment, { with: 'own', edge: 0, soft: 50 })
      f.clearRect(0, 0, width, height)
      if (outline && outline !== 'coming') f.drawImage(outline, 0, 0, width, height)
      const shape = f.getImageData(0, 0, width, height).data
      found.push(measure(c.getImageData(0, 0, width, height).data, width, height, Uint8Array.from({ length: width * height }, (_, at) => shape[at * 4 + 3])))
    } finally { releasePictures(pool) }
  }
  if (!found.length) throw Error(`No picture of ${media.name} could be read.`)
  return middleOf(found)
}

/** How a shot looks now, with its colors: what a style remembers as the look to come back to. */
export const measureLook = (doc: EditDocument, id: string, signal = new AbortController().signal): Promise<Measured> => {
  const item = doc.items.find(entry => entry.id === id)
  if (!item || !isVisual(item)) throw Error('Choose a shot with a picture.')
  return look(doc, [item], true, signal)
}

/**
 * Brings shots to a look. Every cut of one file gets the same grade, so no cut shows a jump in
 * color. What else their grade asks for, such as sharpening or a soft light, stays.
 */
export async function matchShots(doc: EditDocument, ids: readonly string[], target: Measured, signal = new AbortController().signal): Promise<{ doc: EditDocument; noFace: string[] }> {
  const files = new Map<string, Visual[]>(), noFace: string[] = []
  for (const item of doc.items) if (isVisual(item) && ids.includes(item.id)) files.set(item.media, [...files.get(item.media) ?? [], item])
  if (!files.size) throw Error('Choose a shot with a picture.')
  let next = doc
  for (const items of files.values()) {
    const filmed = await look(doc, items, false, signal), media = mediaById(doc, items[0].media)!
    if (target.skin && !filmed.skin) { noFace.push(media.name); continue }
    for (const item of items) {
      const p = item.props ?? {}, { calm, clean, sharpen } = p.grade ?? {}
      const own: Pick<Grade, 'calm' | 'clean' | 'sharpen'> = { ...(calm ? { calm } : {}), ...(clean ? { clean } : {}), ...(sharpen ? { sharpen } : {}) }
      next = setProps(next, item.id, {
        grade: { ...matchGrade(filmed, target, own), ...(p.grade?.light ? { light: p.grade.light } : {}) },
        ...(p.behind?.with === 'own' ? { roomGrade: matchRoom(filmed, target, { ...(p.roomGrade?.light ? { light: p.roomGrade.light } : {}), ...(p.roomGrade?.clean ? { clean: p.roomGrade.clean } : {}) }, media.width / media.height) } : {}),
        filter: undefined, intensity: undefined, warmth: undefined, contrast: undefined, saturation: undefined, brightness: undefined,
      })
    }
  }
  return { doc: next, noFace }
}
