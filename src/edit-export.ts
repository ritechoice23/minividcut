import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { captionMap, paint } from './edit-canvas.ts'
import { mediaById, timelineToSource, type EditDocument } from './edit-doc.ts'
import { frameLayers, renderSpec } from './edit-render.ts'
import { mediaUrl } from './edit-url.ts'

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

export async function exportEdit(doc: EditDocument, signal: AbortSignal, progress: (percent: number) => void) {
  const spec = renderSpec(doc)
  const destination = await save({
    title: 'Export a new MP4',
    defaultPath: doc.name.replace(/[^\w -]/g, '_') + '.mp4',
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
  const pool = new Map<string, HTMLVideoElement | HTMLImageElement>()
  function release(id: string) {
    const el = pool.get(id)
    if (el instanceof HTMLVideoElement) {
      el.removeAttribute('src')
      el.load()
    }
    pool.delete(id)
  }
  await document.fonts.ready
  await invoke('edit_export_start', { destination, frames: spec.frames, sounds: spec.sounds })
  try {
    for (let n = 0; n < spec.frames; n++) {
      signal.throwIfAborted()
      const t = n / 30
      const layers = frameLayers(doc, t)
      for (const id of pool.keys()) if (!layers.some((l) => l.item.id === id)) release(id)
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
      paint(ctx, doc, t, (id) => pool.get(id), cues)
      const jpeg = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(Error('Frame encoding failed'))), 'image/jpeg', 0.95),
      )
      await invoke('edit_export_frame', new Uint8Array(await jpeg.arrayBuffer()))
      progress(Math.floor(((n + 1) * 100) / spec.frames))
    }
    signal.throwIfAborted()
    await invoke('edit_export_end', { cancel: false })
    return destination
  } catch (error) {
    await invoke('edit_export_end', { cancel: true }).catch(() => {})
    throw error
  } finally {
    for (const id of pool.keys()) release(id)
  }
}
