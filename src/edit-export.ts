import { sourceEnd } from './edit-time.ts'
import { checkpoint } from './edit-checkpoint.ts'
import { loadFonts } from './styles/fonts.ts'
import { fontLabel } from './styles/font-names.ts'
import { invoke } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'
import { captionMap, momentOf, paint, type Picture } from './edit-canvas.ts'
import { makeMissing, readyOutline } from './edit-outline.ts'
import type { Props } from './edit-properties.ts'
import { loadDesignImage } from './design-assets.ts'
import { editDuration, mediaById, timelineToSource, type EditDocument } from './edit-doc.ts'
import { frameLayers, sourceCuts, renderSpec, type ExportOptions } from './edit-render.ts'
import { mediaUrl } from './edit-url.ts'
import { FastExportError, FrameEncoder, planEncoder, type EncoderPlan } from './edit-encoder.ts'
import { Footage, FrameReader, PATIENCE_MS, SAME_MOMENT } from './edit-reader.ts'
import type { Master } from './edit-master.ts'
import { renderingPercent, type ExportStage } from './export-state.ts'

function waitFor(el: HTMLVideoElement, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(fail, PATIENCE_MS)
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
export type Pictures = Map<string, HTMLVideoElement | HTMLImageElement | FrameReader>
/** The picture each item shows in the frame being drawn. */
export type Shown = Map<string, Picture>
function release(pool: Pictures, id: string) {
  const el = pool.get(id)
  if (el instanceof FrameReader) el.close()
  if (el instanceof HTMLVideoElement) {
    el.removeAttribute('src')
    el.load()
  }
  pool.delete(id)
}
export function releasePictures(pool: Pictures) {
  for (const id of pool.keys()) release(pool, id)
}

/** Runs a step on a source file, once more if it fails, and names the file when it fails again. */
async function twice<T>(name: string, signal: AbortSignal, step: () => Promise<T>): Promise<T> {
  try { return await step() } catch { signal.throwIfAborted() }
  try { return await step() } catch {
    signal.throwIfAborted()
    throw Error(`Could not read “${name}”. Close other heavy apps and export again. If it stops at the same place, the file may be damaged or in a format that cannot be played here.`)
  }
}

/** Footage that plays forwards can be read in order; a held frame or one played backwards cannot. */
const inOrder = (item: { props?: Props }) => !item.props?.reverse || !item.props.speeds

/**
 * Loads every picture the frame at `t` needs, and lets go of the ones it does not. With `footage`,
 * clips that play forwards are read in order; the rest, and files that cannot be read so, are seeked.
 */
export async function syncPictures(pool: Pictures, doc: EditDocument, t: number, signal: AbortSignal, footage?: Footage, fps = 30): Promise<Shown> {
  const layers = frameLayers(doc, t)
  const shown: Shown = new Map()
  for (const id of pool.keys()) if (!layers.some((l) => l.item.id === id)) release(pool, id)
  for (const { item } of layers) {
    signal.throwIfAborted()
    const source = mediaById(doc, item.media)!
    let el = pool.get(item.id)
    if (footage && item.kind === 'clip' && inOrder(item) && (!el || el instanceof FrameReader)) {
      const url = mediaUrl(source.path)
      let again = true
      while (again) {
        again = false
        const reader = el ?? (await footage.reader(url))
        if (!reader) break
        pool.set(item.id, reader)
        try {
          const at = timelineToSource(item, Math.min(t, item.start + item.length - 0.001))
          shown.set(item.id, item.props?.reverse && !item.props.freeze
            ? await reader.reverse(at, (item.props.rate ?? 1)/fps)
            : await reader.at(at, item.props?.freeze ? undefined : sourceEnd(item)+2*SAME_MOMENT))
        } catch {
          // A file that fails twice is shown by a video element for the rest of the export.
          release(pool, item.id)
          el = undefined
          signal.throwIfAborted()
          again = footage.distrust(url)
        }
      }
      if (shown.has(item.id)) continue
    }
    shown.set(item.id, await twice(source.name, signal, () => seeked(pool, item, mediaUrl(source.path), t, signal)))
  }
  for (const { item } of layers) if (item.props?.behind) await readyOutline(mediaById(doc, item.media)!.path, momentOf(item, shown.get(item.id)!, t))
  return shown
}

/** A picture, or a video element showing the moment of a clip at `t`. A failed one is let go, so the next try starts afresh. */
async function seeked(pool: Pictures, item: ReturnType<typeof frameLayers>[number]['item'], url: string, t: number, signal: AbortSignal) {
  try {
    let el = pool.get(item.id)
    if (!el || el instanceof FrameReader) {
      el = item.kind === 'clip' ? document.createElement('video') : new Image()
      pool.set(item.id, el)
      el.crossOrigin = 'anonymous'
      el.src = url
      if (el instanceof HTMLVideoElement) {
        el.preload = 'auto'
        el.muted = true
        await waitFor(el, 'loadeddata', signal)
      } else await el.decode()
    }
    if (item.kind === 'clip' && el instanceof HTMLVideoElement) {
      const at = Math.max(
        0,
        // A hair past the moment: a time that rounds to just before a frame would show the one before it again.
        Math.min(el.duration - 0.001, timelineToSource(item, Math.min(t, item.start + item.length - 0.001)) + SAME_MOMENT),
      )
      if (Math.abs(at - el.currentTime) > 0.0001) {
        const ready = waitFor(el, 'seeked', signal)
        el.currentTime = at
        await ready
      }
    }
    return el
  } catch (error) {
    release(pool, item.id)
    throw error
  }
}

const inFolder = (folder: string, name: string) => `${folder.replace(/[\\/]+$/, '')}${folder.includes('\\') ? '\\' : '/'}${name}.mp4`

/** Makes the mastered sound before any picture is drawn. It is kept, so a second try does not make it again. */
async function finishSound(asked: { sounds: readonly unknown[]; length: number; master: Master }, signal: AbortSignal, report: (stage: ExportStage) => void) {
  report({ stage: 'mastering' })
  const stop = () => void invoke('edit_master_stop').catch(() => {})
  signal.addEventListener('abort', stop, { once: true })
  try { await invoke('edit_master_make', asked) } finally { signal.removeEventListener('abort', stop) }
  signal.throwIfAborted()
}

/** Exports to a file the person picks, or straight into `folder` under the edit's own name. */
export async function exportEdit(doc: EditDocument, signal: AbortSignal, report: (stage: ExportStage) => void, options?: ExportOptions, folder?: string, paused?:()=>Promise<void>|undefined) {
  const spec = renderSpec(doc, options)
  const name = doc.name.replace(/[^\w -]/g, '_')
  const copy = options?.copy ? sourceCuts(doc,options.range) : undefined
  const codec = options?.codec ?? 'h264'
  const extension = codec === 'prores' ? 'mov' : 'mp4'
  const offset = options?.range?.start ?? 0
  const fullLength = Math.ceil(editDuration(doc)*spec.fps-1e-7)/spec.fps
  let destination = folder ? inFolder(folder, name) : await save({
    title: 'Export video',
    defaultPath: name + '.' + extension,
    filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
  })
  if (!destination) return
  signal.throwIfAborted()
  if(copy){
    report({stage:'finishing'})
    await invoke('copy_edit_cuts',{...copy,destination})
    return destination
  }
  const canvas = document.createElement('canvas')
  canvas.width = spec.width
  canvas.height = spec.height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw Error('Canvas unavailable')
  const cues = captionMap(doc)
  const unread = await loadFonts(doc)
  if (unread.length) throw Error(`The font ${unread.map(fontLabel).join(', ')} could not be read. Add its file again, or choose another font.`)
  await document.fonts.ready
  const artwork = new Map<string, ImageBitmap>()
  /** Draws and encodes the whole edit, on the graphics card when there is a plan for it. */
  const render = async (plan: EncoderPlan | undefined) => {
    let saved:Awaited<ReturnType<typeof checkpoint>>|undefined
    let started = false
    let encoder: FrameEncoder | undefined
    const pool: Pictures = new Map()
    const footage = new Footage()
    try {
      for (let copy = 2; ; copy++) {
        try {
          await invoke('edit_export_start', { destination, codec, offset, fullLength, verify: options?.verify ?? false, frames: spec.frames, fps: spec.fps, loudness: options?.loudness ?? null, master: doc.master ?? null, sounds: spec.sounds, encoded: !!plan })
          break
        } catch (error) {
          // Nobody chose this name, so a file that is already there gets a number after it instead.
          if (!folder || copy > 99 || !String(error).includes('Existing files are protected')) throw error
          destination = inFolder(folder, `${name} ${copy}`)
        }
      }
      started = true
      const write = (bytes: Uint8Array, frames: number) => invoke('edit_export_frame', bytes, { headers: { frames: String(frames) } })
      if(options?.recover){
        const files=[]
        for(const media of doc.media){
          const {bytes,modified}=await invoke<{bytes:number;modified:number}>('probe_media',{path:media.path})
          files.push([bytes,modified])
        }
        const identity=JSON.stringify([{...doc,updatedAt:0},files,options,plan])
        const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity))
        saved=await checkpoint(Array.from(new Uint8Array(digest)).join('-'))
      }
      const first=saved?await saved.replay(write,signal,spec.frames):0
      const send=async(bytes:Uint8Array,frames:number)=>{
        await write(bytes,frames)
        // Without room to keep progress, the export itself goes on.
        if(saved&&!signal.aborted)try{await saved.add(bytes,frames)}catch{const full=saved;saved=undefined;await full.clear().catch(()=>{});full.close()}
      }
      if (plan && first<spec.frames) encoder = new FrameEncoder(plan, spec.fps, send)
      // Report only when the integer percent moves: reporting every frame re-rendered the
      // whole Edits tree at frame rate on top of the export loop.
      let lastPercent = -1
      for (let n = first; n < spec.frames; n++) {
        signal.throwIfAborted()
        const wait = paused?.()
        if (wait) { await wait; signal.throwIfAborted() }
        const t = offset + n / spec.fps
        const shown = await syncPictures(pool, doc, t, signal, footage, spec.fps)
        paint(ctx, doc, t, (id) => shown.get(id), cues, false, artwork)
        if (encoder) await encoder.add(canvas, n)
        else {
          const jpeg = await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob((b) => (b ? resolve(b) : reject(Error('Frame encoding failed'))), 'image/jpeg', 0.95),
          )
          await send(new Uint8Array(await jpeg.arrayBuffer()), 1)
        }
        const stage = renderingPercent(n + 1, spec.frames)
        if (stage.stage === 'rendering' && stage.percent !== lastPercent) { lastPercent = stage.percent; report(stage) }
      }
      await encoder?.finish()
      signal.throwIfAborted()
      report({ stage: 'finishing' })
      // The encoder is still closing the file, so Cancel has to reach it from here too.
      const stop = () => void invoke('edit_export_end', { cancel: true }).catch(() => {})
      signal.addEventListener('abort', stop, { once: true })
      try {
        await invoke('edit_export_end', { cancel: false })
      } catch (error) {
        throw plan && !signal.aborted ? new FastExportError(String(error)) : error
      } finally {
        signal.removeEventListener('abort', stop)
      }
      signal.throwIfAborted()
      await saved?.clear().catch(()=>{})
      return destination
    } catch (error) {
      if (started) await invoke('edit_export_end', { cancel: true }).catch(() => {})
      throw error
    } finally {
      saved?.close()
      encoder?.close()
      releasePictures(pool)
      footage.close()
    }
  }
  try {
    for (const item of doc.items) {
      if (item.kind !== 'clip' || doc.tracks.find(track => track.id === item.track)?.hidden) continue
      for (const layer of item.design ?? []) {
        if (layer.kind !== 'image' || !layer.opacity || artwork.has(layer.assetId)) continue
        signal.throwIfAborted()
        try {
          artwork.set(layer.assetId, await loadDesignImage(layer.assetId))
        } catch {
          throw Error('Replace the missing design image “' + layer.name + '” before exporting.')
        }
      }
    }
    signal.throwIfAborted()
    // Anything a clip still lacks to stand without its background is made first.
    await makeMissing(doc, signal, percent => report({ stage: 'outlining', percent }))
    if (doc.master && spec.sounds.length) await finishSound({ sounds: spec.sounds, length: fullLength, master: doc.master }, signal, report)
    const plan = codec === 'h264' ? await planEncoder(spec) : undefined
    signal.throwIfAborted()
    try {
      return await render(plan)
    } catch (error) {
      // Another way of encoding does not make room on a full disk.
      if (!plan || signal.aborted || !(error instanceof FastExportError) || String(error).includes('disk is full')) throw error
      console.warn('Exporting without the graphics card.', error)
      return await render(undefined)
    }
  } finally {
    for (const bitmap of artwork.values()) bitmap.close()
  }
}
