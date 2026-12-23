// Small pictures of an edit, for an assistant the person allowed to see them. They show what
// the export would: text, captions, colour and all.

import { captionMap, paint } from './edit-canvas.ts'
import { editDuration, type EditDocument } from './edit-doc.ts'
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
export async function sampleFrames(doc: EditDocument, stopped: () => boolean, wanted?: readonly number[]): Promise<{ times: number[]; images: string[] }> {
  const times: number[] = []
  const images: string[] = []
  const canvas = document.createElement('canvas')
  const wide = doc.format === 'landscape'
  canvas.width = wide ? LONG_EDGE : Math.round(LONG_EDGE * 9 / 16)
  canvas.height = wide ? Math.round(LONG_EDGE * 9 / 16) : LONG_EDGE
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) return { times, images }
  const cues = captionMap(doc)
  const pool: Pictures = new Map()
  const patience = new AbortController()
  const timer = window.setTimeout(() => patience.abort(), PATIENCE_MS)
  try {
    for (const time of wanted ?? frameTimes(doc.items, editDuration(doc))) {
      if (stopped() || patience.signal.aborted) break
      try {
        await syncPictures(pool, doc, time, patience.signal)
        paint(context, doc, time, id => pool.get(id), cues)
        if (wanted) drawGuide(context, time)
        images.push(canvas.toDataURL('image/jpeg', 0.7))
        times.push(time)
      } catch { /* a missing or unreadable file: the others still help */ }
    }
  } finally {
    clearTimeout(timer)
    releasePictures(pool)
  }
  return { times, images }
}
