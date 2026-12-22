// Small pictures of an edit, for an assistant the person allowed to see them. They show what
// the export would: text, captions, colour and all.

import { captionMap, paint } from './edit-canvas.ts'
import { editDuration, type EditDocument } from './edit-doc.ts'
import { releasePictures, syncPictures, type Pictures } from './edit-export.ts'
import { frameTimes } from './edit-ask.ts'

const LONG_EDGE = 512
const PATIENCE_MS = 12_000

/** Evenly chosen moments of the edit as JPEG data addresses. Whatever cannot be drawn is left out. */
export async function sampleFrames(doc: EditDocument, stopped: () => boolean): Promise<{ times: number[]; images: string[] }> {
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
    for (const time of frameTimes(doc.items, editDuration(doc))) {
      if (stopped() || patience.signal.aborted) break
      try {
        await syncPictures(pool, doc, time, patience.signal)
        paint(context, doc, time, id => pool.get(id), cues)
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
