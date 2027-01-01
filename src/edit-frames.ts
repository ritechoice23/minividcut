// Small pictures of an edit, for an assistant the person allowed to see them. They show what
// the export would: text, captions, colour and all.

import { loadFonts } from './styles/fonts.ts'
import { captionMap, paint } from './edit-canvas.ts'
import { editDuration, placeMedia, type EditDocument } from './edit-doc.ts'
import { setProps } from './edit-render.ts'
import { releasePictures, syncPictures, type Pictures } from './edit-export.ts'
import { frameTimes } from './edit-ask.ts'

const LONG_EDGE = 512
const PATIENCE_MS = 12_000

/** Faint lines at every tenth of the frame and the time, so a place in the picture can be named. */
function drawGuide(context: CanvasRenderingContext2D, time: number) {
  const { width, height } = context.canvas
  context.save()
  context.lineWidth = 1
  for (let part = 1; part < 10; part++) {
    context.strokeStyle = part === 5 ? '#ffffff88' : '#ffffff38'
    context.beginPath()
    context.moveTo(width * part / 10, 0); context.lineTo(width * part / 10, height)
    context.moveTo(0, height * part / 10); context.lineTo(width, height * part / 10)
    context.stroke()
  }
  context.font = '14px Arial'
  context.fillStyle = '#000b'
  context.fillRect(0, 0, 64, 20)
  context.fillStyle = '#fff'
  context.fillText(`${time.toFixed(1)}s`, 6, 15)
  context.restore()
}

/** Evenly chosen moments of the edit as JPEG data addresses. Whatever cannot be drawn is left out. */
const TILE = 256
const COLUMNS = 4
/** Height of the strip that shows how loud the stretch around a still is. */
const BARS = 22
/** Many small stills on one sheet, each with its time, for finding a moment without looking at every picture. */
export async function storyboard(doc: EditDocument, stopped: () => boolean, moments: readonly number[], loud: readonly (readonly number[])[] = []): Promise<{ times: number[]; image?: string }> {
  const { times, canvases } = await paintFrames(doc, stopped, moments, TILE, 25_000)
  if (!canvases.length) return { times }
  const { width, height } = canvases[0]
  const sheet = document.createElement('canvas')
  const across = Math.min(COLUMNS, canvases.length)
  sheet.width = across * width
  sheet.height = Math.ceil(canvases.length / across) * height
  const context = sheet.getContext('2d', { alpha: false })
  if (!context) return { times: [] }
  canvases.forEach((tile, at) => {
    const [x, y] = [at % across * width, Math.floor(at / across) * height]
    context.drawImage(tile, x, y)
    context.fillStyle = '#000b'
    context.fillRect(x, y, 58, 18)
    context.fillStyle = '#fff'
    context.font = '13px Arial'
    context.fillText(`${times[at].toFixed(1)}s`, x + 5, y + 13)
    const bars = loud[moments.indexOf(times[at])] ?? []
    if (!bars.length) return
    context.fillStyle = '#000b'
    context.fillRect(x, y + height - BARS, width, BARS)
    context.fillStyle = '#9fe'
    bars.forEach((bar, part) => { const tall = Math.max(1, bar * (BARS - 2)); context.fillRect(x + part * width / bars.length, y + height - tall, Math.max(1, width / bars.length - 1), tall) })
  })
  return { times, image: sheet.toDataURL('image/jpeg', 0.72) }
}

/** A file on its own, so its pictures can be looked at in its own time wherever it is used, if at all. */
export function onlyFile(doc: EditDocument, media: string): EditDocument {
  const file = doc.media.find(entry => entry.id === media)
  if (!file || file.kind === 'audio') throw Error(file ? 'That is a sound, so there is nothing to see.' : `There is no media ${media}.`)
  const placed = placeMedia({ ...doc, format: file.width >= file.height ? 'landscape' : 'portrait', tracks: [{ id: 't1', name: 'Track 1' }], items: [], markers: undefined }, media, { track: 't1', start: 0 })
  if (!placed) throw Error('That file cannot be shown.')
  return setProps(placed.doc, placed.id, { caption: 'Off' })
}

async function paintFrames(doc: EditDocument, stopped: () => boolean, moments: readonly number[], longEdge: number, patienceMs: number) {
  const times: number[] = []
  const canvases: HTMLCanvasElement[] = []
  const wide = doc.format === 'landscape'
  const short = Math.round(longEdge * 9 / 16)
  const cues = captionMap(doc)
  await loadFonts(doc)
  const pool: Pictures = new Map()
  const patience = new AbortController()
  const timer = window.setTimeout(() => patience.abort(), patienceMs)
  try {
    for (const time of moments) {
      if (stopped() || patience.signal.aborted) break
      const canvas = document.createElement('canvas')
      canvas.width = wide ? longEdge : short
      canvas.height = wide ? short : longEdge
      const context = canvas.getContext('2d', { alpha: false })
      if (!context) break
      try {
        const shown = await syncPictures(pool, doc, time, patience.signal)
        paint(context, doc, time, id => shown.get(id), cues)
        times.push(time)
        canvases.push(canvas)
      } catch { /* a missing or unreadable file: the others still help */ }
    }
  } finally {
    clearTimeout(timer)
    releasePictures(pool)
  }
  return { times, canvases }
}

export async function sampleFrames(doc: EditDocument, stopped: () => boolean, wanted?: readonly number[]): Promise<{ times: number[]; images: string[] }> {
  const { times, canvases } = await paintFrames(doc, stopped, wanted ?? frameTimes(doc.items, editDuration(doc)), LONG_EDGE, PATIENCE_MS)
  return { times, images: canvases.map((canvas, at) => {
    const context = canvas.getContext('2d')
    if (wanted && context) drawGuide(context, times[at])
    return canvas.toDataURL('image/jpeg', 0.7)
  }) }
}
