import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { captionMap, paint } from './edit-canvas.ts'
import { loadDesignImage } from './design-assets.ts'
import { mediaById, timelineToSource, type EditDocument } from './edit-doc.ts'
import { frameLayers, renderSpec, type ExportOptions } from './edit-render.ts'
import { mediaUrl } from './edit-url.ts'
import { renderingPercent, type ExportStage } from './export-state.ts'

function waitFor(el: HTMLVideoElement, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(fail, 15000)
    function cleanup() {
      clearTimeout(timeout)
      el.removeEventListener('error', fail)
      el.removeEventListener(event, ready)
      signal.removeEventListener('abort', fail)
    }
    function fail() {
      cleanup()
      reject(Error('Unable to decode source video. Check the file or its codec.'))
    }
    function ready() {
      cleanup()
      resolve()
    }
    el.addEventListener('error', fail)
    el.addEventListener(event, ready)
    signal.addEventListener('abort', fail)
  })
}

/** The decoded pictures and videos behind the frame being drawn, by item. */
export type Pictures = Map<string, HTMLVideoElement | HTMLImageElement>
function release(pool: Pictures, id: string) {
  const el = pool.get(id)
  if (el instanceof HTMLVideoElement) {
    el.removeAttribute('src')
    el.load()
  }
  pool.delete(id)
}
export function releasePictures(pool: Pictures) {
  for (const id of pool.keys()) release(pool, id)
}

/** Loads and seeks every picture the frame at `t` needs, and lets go of the ones it does not. */
export async function syncPictures(pool: Pictures, doc: EditDocument, t: number, signal: AbortSignal) {
  const layers = frameLayers(doc, t)
  for (const id of pool.keys()) if (!layers.some((l) => l.item.id === id)) release(pool, id)
  for (const { item } of layers) {
    let el = pool.get(item.id)
    if (!el) {
      const source = mediaById(doc, item.media)!
      el = item.kind === 'clip' ? document.createElement('video') : new Image()
      pool.set(item.id, el)
      el.crossOrigin = 'anonymous'
      el.src = mediaUrl(source.path)
      if (el instanceof HTMLVideoElement) {
        el.preload = 'auto'
        el.muted = true
        await waitFor(el, 'loadeddata', signal)
      } else await el.decode()
    }
    if (item.kind === 'clip' && el instanceof HTMLVideoElement) {
      const at = Math.max(
        0,
        Math.min(el.duration - 0.001, timelineToSource(item, Math.min(t, item.start + item.length - 0.001))),
      )
      if (Math.abs(at - el.currentTime) > 0.0001) {
        const ready = waitFor(el, 'seeked', signal)
        el.currentTime = at
        await ready
      }
    }
  }
}

const inFolder = (folder: string, name: string) => `${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') ? '\\' : '/'}${name}.mp4`

/** Exports to a file the person picks, or straight into `folder` under the edit's own name. */
export async function exportEdit(doc: EditDocument, signal: AbortSignal, report: (stage: ExportStage) => void, options?: ExportOptions, folder?: string) {
  const spec = renderSpec(doc, options)
  const name = doc.name.replace(/[^\w -]/g, '_')
  let destination = folder ? inFolder(folder, name) : await save({
    title: 'Export a new MP4',
    defaultPath: name + '.mp4',
    filters: [{ name: 'MP4', extensions: ['mp4'] }],
  })
  if (!destination) return
  signal.throwIfAborted()
  const canvas = document.createElement('canvas')
  canvas.width = spec.width
  canvas.height = spec.height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw Error('Canvas unavailable')
  const cues = captionMap(doc)
  const pool: Pictures = new Map()
  await document.fonts.ready
  const artwork = new Map<string, ImageBitmap>()
  let started = false
  try {
    for (const item of doc.items) {
      if (item.kind !== 'clip' || doc.tracks.find(track => track.id === item.track)?.hidden) continue
      for (const layer of item.design ?? []) {
        if (layer.kind !== 'image' || !layer.opacity || artwork.has(layer.assetId)) continue
        signal.throwIfAborted()
        try {
          artwork.set(layer.assetId, await loadDesignImage(layer.assetId))
        } catch {
          throw Error('Replace the missing design image “' + layer.name + '” in the Inspector before exporting.')
        }
      }
    }
    signal.throwIfAborted()
    for (let copy = 2; ; copy++) {
      try {
        await invoke('edit_export_start', { destination, frames: spec.frames, fps: spec.fps, loudness: options?.loudness ?? null, sounds: spec.sounds })
        break
      } catch (error) {
        // Nobody chose this name, so a file that is already there gets a number after it instead.
        if (!folder || copy > 99 || !String(error).includes('Existing files are protected')) throw error
        destination = inFolder(folder, `${name} ${copy}`)
      }
    }
    started = true
    // Report only when the integer percent moves: reporting every frame re-rendered the
    // whole Edits tree at frame rate on top of the export loop.
    let lastPercent = -1
    for (let n = 0; n < spec.frames; n++) {
      signal.throwIfAborted()
      const t = n / spec.fps
      await syncPictures(pool, doc, t, signal)
      paint(ctx, doc, t, (id) => pool.get(id), cues, false, artwork)
      const jpeg = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(Error('Frame encoding failed'))), 'image/jpeg', 0.95),
      )
      await invoke('edit_export_frame', new Uint8Array(await jpeg.arrayBuffer()))
      const stage = renderingPercent(n + 1, spec.frames)
      if (stage.stage === 'rendering' && stage.percent !== lastPercent) { lastPercent = stage.percent; report(stage) }
    }
    signal.throwIfAborted()
    report({ stage: 'finishing' })
    // The encoder is still closing the file, so Cancel has to reach it from here too.
    const stop = () => void invoke('edit_export_end', { cancel: true }).catch(() => {})
    signal.addEventListener('abort', stop, { once: true })
    try {
      await invoke('edit_export_end', { cancel: false })
    } finally {
      signal.removeEventListener('abort', stop)
    }
    signal.throwIfAborted()
    return destination
  } catch (error) {
    if (started) await invoke('edit_export_end', { cancel: true }).catch(() => {})
    throw error
  } finally {
    for (const bitmap of artwork.values()) bitmap.close()
    releasePictures(pool)
  }
}
