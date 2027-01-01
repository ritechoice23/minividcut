// Draws a thumbnail: a moment of the edit, the person cut out if asked, and a few large words.

import { frameLayers } from './edit-render.ts'
import { momentOf, paint, pictureSize } from './edit-canvas.ts'
import { mediaById, type EditDocument, type Item } from './edit-doc.ts'
import { releasePictures, syncPictures, type Pictures } from './edit-export.ts'
import { gradePicture } from './grade/render.ts'
import { colorFilter } from './edit-properties.ts'
import { makeOutline, outlineAt, readyOutline } from './edit-outline.ts'
import type { Thumb } from './edit-post.ts'
import { fitTitle } from './edit-thumbnail-text.ts'

export const THUMB_WIDTH = 1280
export const THUMB_HEIGHT = 720
/** The largest file YouTube takes for a thumbnail. */
export const THUMB_BYTES = 2_000_000
type Context = CanvasRenderingContext2D

const canvasOf = (width: number, height: number) => {
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('A picture cannot be drawn on this computer.')
  return { canvas, ctx }
}

/** Fills the whole thumbnail with a picture, keeping its shape. */
function cover(ctx: Context, picture: HTMLCanvasElement, filter = 'none') {
  const spread = filter === 'none' ? 1 : 1.08
  const scale = Math.max(THUMB_WIDTH / picture.width, THUMB_HEIGHT / picture.height) * spread
  ctx.save()
  ctx.filter = filter
  // Faces are above the middle, so a tall picture keeps more of its top.
  const top = picture.height > picture.width ? (THUMB_HEIGHT - picture.height * scale) * 0.3 : (THUMB_HEIGHT - picture.height * scale) / 2
  ctx.drawImage(picture, (THUMB_WIDTH - picture.width * scale) / 2, top, picture.width * scale, picture.height * scale)
  ctx.restore()
}

/** The part of a cut-out picture that has someone in it. */
function bounds(picture: HTMLCanvasElement) {
  const step = Math.max(1, Math.round(picture.width / 200))
  const [w, h] = [Math.floor(picture.width / step), Math.floor(picture.height / step)]
  const { ctx } = canvasOf(w, h)
  ctx.drawImage(picture, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)
  let [left, top, right, bottom] = [w, h, -1, -1]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 100) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y) }
  return right < 0 ? undefined : { x: left * step, y: top * step, width: (right - left + 1) * step, height: (bottom - top + 1) * step }
}

function subject(ctx: Context, thumb: Thumb, frame: HTMLCanvasElement, person?: HTMLCanvasElement) {
  const middle = !thumb.title.trim() || thumb.place === 'bottom' ? 0.5 : thumb.place === 'left' ? 0.76 : 0.24
  const box = person && bounds(person)
  if (person && box) {
    const scale = Math.min(THUMB_HEIGHT * 0.94 / box.height, THUMB_WIDTH * (middle === 0.5 ? 0.8 : 0.56) / box.width)
    const [width, height] = [box.width * scale, box.height * scale]
    ctx.save()
    ctx.shadowColor = '#000a'; ctx.shadowBlur = 40
    // Someone cut off by the edge of the footage has to stand on the edge of the picture.
    ctx.drawImage(person, box.x, box.y, box.width, box.height, middle * THUMB_WIDTH - width / 2, THUMB_HEIGHT - height, width, height)
    ctx.restore()
    return
  }
  if (thumb.back === 'frame') return
  const scale = Math.min(THUMB_HEIGHT * 0.86 / frame.height, THUMB_WIDTH * (middle === 0.5 ? 0.8 : 0.46) / frame.width)
  const [width, height] = [frame.width * scale, frame.height * scale]
  const [x, y] = [middle * THUMB_WIDTH - width / 2, (THUMB_HEIGHT - height) / 2]
  ctx.save()
  ctx.shadowColor = '#000a'; ctx.shadowBlur = 40
  ctx.beginPath(); ctx.roundRect(x, y, width, height, 22); ctx.fillStyle = '#000'; ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.clip()
  ctx.drawImage(frame, x, y, width, height)
  ctx.restore()
}

function words(ctx: Context, thumb: Thumb) {
  if (!thumb.title.trim()) return
  const wide = thumb.place === 'bottom' ? THUMB_WIDTH - 140 : THUMB_WIDTH * 0.5
  const font = (size: number) => `900 ${size}px "Arial Black", Arial, sans-serif`
  const { lines, size } = fitTitle(thumb.title, wide, thumb.place === 'bottom' ? 250 : 560, (text, at) => { ctx.font = font(at); return ctx.measureText(text).width })
  const step = size * 1.08
  const tall = step * lines.length
  const x = thumb.place === 'right' ? THUMB_WIDTH - 64 - wide : 84
  const top = thumb.place === 'bottom' ? THUMB_HEIGHT - 54 - tall : (THUMB_HEIGHT - tall) / 2
  ctx.save()
  const shade = thumb.place === 'bottom' ? ctx.createLinearGradient(0, THUMB_HEIGHT, 0, top - 160) : thumb.place === 'left' ? ctx.createLinearGradient(0, 0, wide + 260, 0) : ctx.createLinearGradient(THUMB_WIDTH, 0, x - 260, 0)
  // Light words need a dark side to stand on, and dark words a light one.
  const [r, g, b] = [1, 3, 5].map(at => parseInt(thumb.color.slice(at, at + 2), 16))
  const under = r * 0.3 + g * 0.59 + b * 0.11 > 110 ? '0,0,0' : '255,255,255'
  shade.addColorStop(0, `rgba(${under},.78)`); shade.addColorStop(1, `rgba(${under},0)`)
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT)
  ctx.fillStyle = thumb.accent
  ctx.fillRect(x - 34, top + size * 0.08, 14, tall - size * 0.16)
  ctx.font = font(size)
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'
  ctx.strokeStyle = `rgba(${under},.6)`; ctx.lineWidth = size * 0.07; ctx.fillStyle = thumb.color
  lines.forEach((line, at) => { const y = top + step * (at + 0.5); ctx.strokeText(line, x, y); ctx.fillText(line, x, y) })
  ctx.restore()
}

/** The item whose picture is in front at a moment. */
export const shownAt = (doc: EditDocument, at: number): Item | undefined => frameLayers(doc, at).at(-1)?.item

/** Draws a thumbnail. `find` is told how far looking for the person is, when that has to be done first. */
export async function drawThumb(doc: EditDocument, thumb: Thumb, signal: AbortSignal, find?: (percent: number) => void): Promise<HTMLCanvasElement> {
  // Only the footage: titles and captions of the video would fight with the words of the thumbnail.
  // Titles and shapes are left out of the picture, but a clip may move with one, so they stay on a track that does not show.
  const scene: EditDocument = {
    ...doc, tracks: [...doc.tracks, { id: 'unseen', name: 'Unseen', hidden: true }],
    items: doc.items.filter(item => item.kind !== 'audio' && item.kind !== 'layer').map(item => ({ ...item, transition: undefined, ...(item.kind === 'text' || item.kind === 'shape' ? { track: 'unseen' } : {}) }) as Item),
  }
  const front = shownAt(scene, thumb.at)
  if (!front) throw Error('There is no picture at that moment. Choose another one.')
  const pool: Pictures = new Map()
  try {
    const shown = await syncPictures(pool, scene, thumb.at, signal)
    const tall = doc.format === 'portrait'
    const frame = canvasOf(tall ? 1080 : 1920, tall ? 1920 : 1080)
    paint(frame.ctx, scene, thumb.at, id => shown.get(id), new Map() as Parameters<typeof paint>[4])
    let person: HTMLCanvasElement | undefined
    const picture = shown.get(front.id)
    const media = 'media' in front ? mediaById(doc, front.media) : undefined
    if (thumb.person && picture && media) {
      const moment = momentOf(front, picture, thumb.at)
      await makeOutline(media.path, [[moment, moment]], { signal, report: find, aside: true })
      if (!await readyOutline(media.path, moment)) throw Error('The person in this picture could not be found.')
      const outline = outlineAt(media.path, moment, { with: 'below', edge: 10, soft: 50 })
      if (outline instanceof HTMLCanvasElement) {
        const [width, height] = pictureSize(picture)
        const cut = canvasOf(width, height), grade = front.props?.grade
        cut.ctx.filter = colorFilter(front.props ?? {}) || 'none'
        cut.ctx.drawImage((grade ? gradePicture(picture, width, height, grade, 'thumbnail') : picture) as CanvasImageSource, 0, 0, width, height)
        cut.ctx.filter = 'none'
        cut.ctx.globalCompositeOperation = 'destination-in'
        cut.ctx.drawImage(outline, 0, 0, width, height)
        person = cut.canvas
      }
    }
    signal.throwIfAborted()
    const { canvas, ctx } = canvasOf(THUMB_WIDTH, THUMB_HEIGHT)
    if (thumb.back.startsWith('#')) { ctx.fillStyle = thumb.back; ctx.fillRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT) }
    // Behind someone cut out, their own frame would show them twice, so it is blurred.
    else cover(ctx, frame.canvas, thumb.back === 'blur' || person ? 'blur(26px) brightness(.72)' : 'none')
    subject(ctx, thumb, frame.canvas, person)
    words(ctx, thumb)
    return canvas
  } finally { releasePictures(pool) }
}

/** The file to save: a PNG, or a JPEG when the PNG is over the size YouTube takes. */
export async function thumbFile(canvas: HTMLCanvasElement): Promise<{ bytes: Uint8Array; kind: 'png' | 'jpg' }> {
  const make = (type: string, quality?: number) => new Promise<Blob>((done, fail) => canvas.toBlob(blob => blob ? done(blob) : fail(Error('The thumbnail could not be made.')), type, quality))
  const png = await make('image/png')
  if (png.size <= THUMB_BYTES) return { bytes: new Uint8Array(await png.arrayBuffer()), kind: 'png' }
  for (const quality of [0.94, 0.85, 0.7]) {
    const jpg = await make('image/jpeg', quality)
    if (jpg.size <= THUMB_BYTES) return { bytes: new Uint8Array(await jpg.arrayBuffer()), kind: 'jpg' }
  }
  throw Error('The thumbnail is too large for YouTube.')
}

/** A small copy for an assistant to look at. Gives up after two minutes, before an answer would come too late. */
export async function thumbPicture(doc: EditDocument, id: string, stopped: () => boolean): Promise<string> {
  const job = new AbortController()
  const watch = setInterval(() => { if (stopped()) job.abort() }, 300)
  const late = setTimeout(() => job.abort(Error('It took too long.')), 120_000)
  try {
    const thumb = doc.thumbs?.find(entry => entry.id === id)
    if (!thumb) throw Error(`There is no thumbnail ${id}.`)
    const large = await drawThumb(doc, thumb, job.signal)
    const { canvas, ctx } = canvasOf(512, 288)
    ctx.drawImage(large, 0, 0, 512, 288)
    return canvas.toDataURL('image/jpeg', 0.8)
  } finally { clearInterval(watch); clearTimeout(late) }
}
