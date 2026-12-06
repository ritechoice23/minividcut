import { invoke } from '@tauri-apps/api/core'
import { captionDimensions, captionLayouts, captionSequence, renderCaptionSprite } from './caption-artwork'
import type { CaptionState } from './captions'
import type { CaptionCue, CaptionFormat, CaptionTrack } from './captions'
import { loadDesignImage } from './design-assets'
import { designArtworkBounds, layoutDesign, paintDesign } from './design-artwork'
import type { DesignArtwork } from './design-artwork'
import { designVisible } from './design-layers'
import type { DesignBox, DesignLayer } from './design-layers'

// Caption PNGs can be large for word-by-word styling. Four lanes keep the PNG
// encoder busy while MAX_ARTWORK_BYTES (and one canvas pair per lane) bounds
// peak memory.
const RENDER_CONCURRENCY = 4
const MAX_ARTWORK_BYTES = 64 * 1024 * 1024

function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob)
    else reject(new Error('Could not render export artwork.'))
  }, 'image/png'))
}

/** Render timed captions as cropped sprites. Static designs use a separate image. */
export async function prepareCaptionOverlay(
  track: CaptionTrack,
  format: CaptionFormat,
  duration: number,
  canceled: () => boolean,
) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not open the caption renderer.')

  const states = captionSequence(track.cues, track.style.mode ?? 'phrase', track.style.syncMs)
  if (!states.length) return undefined
  const layoutFor = captionLayouts(context, track.cues, track.style, format)

  // Keep every variant inside one shared region. FFmpeg decodes a sprite only
  // when the displayed artwork changes, independent of the source frame rate.
  let x = Infinity, y = Infinity, right = 0, bottom = 0
  for (const cue of new Set(states.map(state => state.cue))) {
    const { box } = layoutFor(cue)
    x = Math.min(x, box.x)
    y = Math.min(y, box.y)
    right = Math.max(right, box.x + box.width)
    bottom = Math.max(bottom, box.y + box.height)
  }
  const { width: frameWidth, height: frameHeight } = captionDimensions(format)
  x -= x % 2
  y -= y % 2
  canvas.width = Math.max(2, Math.ceil((right - x) / 2) * 2)
  canvas.height = Math.max(2, Math.ceil((bottom - y) / 2) * 2)
  // FFmpeg rejects an overlay that extends past the video frame. Rounding up to
  // even dimensions can add a pixel, so pull the cropped region back inside.
  x = Math.max(0, Math.min(x, frameWidth - canvas.width))
  y = Math.max(0, Math.min(y, frameHeight - canvas.height))
  canvas.width = Math.min(canvas.width, frameWidth)
  canvas.height = Math.min(canvas.height, frameHeight)
  if (canceled()) return undefined

  // Each cue variant gets one PNG. Rendering them in batches lets the browser
  // encode several small canvases concurrently instead of awaiting toBlob one
  // at a time, which dominates preparation for word-by-word captions.
  const variants: CaptionState[] = []
  const variantIndex = new Map<CaptionCue, Map<number, number>>()
  for (const state of states) {
    let indices = variantIndex.get(state.cue)
    if (!indices) {
      indices = new Map()
      variantIndex.set(state.cue, indices)
    }
    if (!indices.has(state.active)) {
      indices.set(state.active, variants.length + 1)
      variants.push(state)
    }
  }

  const images: Blob[] = [await png(canvas)]
  let imageBytes = images[0].size
  // A fixed set of render lanes pulls variants from a shared queue. Each lane
  // owns one pair of canvases for the whole export, so a word-by-word track
  // with thousands of variants no longer allocates (and garbage-collects) two
  // fresh canvases per sprite, and a slow PNG encode never idles the others.
  // toBlob snapshots the bitmap when it is called, so reusing a canvas for the
  // next variant while the previous blob is still encoding is safe.
  const rendered: Blob[] = new Array(variants.length)
  let nextVariant = 0
  let halted = false
  const lanes = Array.from({ length: Math.min(RENDER_CONCURRENCY, variants.length) }, async () => {
    const sprite = document.createElement('canvas')
    const spriteInk = sprite.getContext('2d')
    const surface = document.createElement('canvas')
    surface.width = canvas.width
    surface.height = canvas.height
    const surfaceInk = surface.getContext('2d')
    if (!spriteInk || !surfaceInk) throw new Error('Could not render caption artwork.')
    try {
      while (!halted && !canceled()) {
        const index = nextVariant++
        if (index >= variants.length) return
        const state = variants[index]
        const layout = layoutFor(state.cue)
        renderCaptionSprite(sprite, spriteInk, layout, state, track.style)
        surfaceInk.clearRect(0, 0, surface.width, surface.height)
        surfaceInk.drawImage(sprite, layout.box.x - x, layout.box.y - y)
        const image = await png(surface)
        imageBytes += image.size
        if (imageBytes > MAX_ARTWORK_BYTES) throw new Error('Caption artwork is too large. Export a shorter clip.')
        rendered[index] = image
      }
    } catch (error) {
      halted = true
      throw error
    }
  })
  await Promise.all(lanes)
  if (canceled()) return undefined
  images.push(...rendered)

  const frames: { at: number; image: number }[] = []
  const durationMs = Math.max(1, Math.round(duration * 1000))
  let cursor = 0
  for (const state of states) {
    const start = Math.max(cursor, Math.round(state.start * 1000))
    const end = Math.min(durationMs, Math.round(state.end * 1000))
    if (end <= start) continue
    if (start > cursor) frames.push({ at: cursor, image: 0 })
    const image = variantIndex.get(state.cue)!.get(state.active)!
    if (frames.at(-1)?.image !== image) frames.push({ at: start, image })
    cursor = end
  }
  if (!frames.length) return undefined
  if (cursor > frames.at(-1)!.at) frames.push({ at: cursor, image: 0 })
  frames.push({ at: Math.max(durationMs, frames.at(-1)!.at + 1), image: 0 })
  if (frames.length > 36_000) throw new Error('Too many caption changes. Export a shorter clip.')

  return sendOverlay({ x, y, width: canvas.width, height: canvas.height }, frames, images)
}

export async function prepareDesignOverlay(layers: readonly DesignLayer[], format: CaptionFormat, canceled: () => boolean) {
  const visible = layers.filter(designVisible)
  if (!visible.length || canceled()) return undefined
  const { width, height } = captionDimensions(format)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not open the design renderer.')
  const artwork: DesignArtwork[] = []
  for (const layer of visible) {
    if (canceled()) return undefined
    const images = new Map<string, ImageBitmap>()
    if (layer.kind === 'image') {
      const image = await loadDesignImage(layer.assetId).catch(() => {
        throw new Error(`Design image “${layer.name}” is missing or unreadable. Replace it in Design and try again.`)
      })
      images.set(layer.assetId, image)
    }
    try {
      const items = layoutDesign(context, [layer], format, images)
      paintDesign(context, items)
      artwork.push(...items)
    } finally {
      images.forEach(image => image.close())
    }
  }
  if (canceled() || !artwork.length) return undefined
  const box = designArtworkBounds(artwork, width, height)
  const sprite = document.createElement('canvas')
  sprite.width = box.width
  sprite.height = box.height
  const ink = sprite.getContext('2d')
  if (!ink) throw new Error('Could not open the design renderer.')
  ink.drawImage(canvas, -box.x, -box.y)
  const image = await png(sprite)
  // Native export holds this single image for the entire main video.
  return canceled() ? undefined : sendOverlay(box, [{ at: 0, image: 0 }, { at: 1, image: 0 }], [image])
}

async function sendOverlay(box: DesignBox, frames: { at: number; image: number }[], images: Blob[]) {
  const metadata = new TextEncoder().encode(JSON.stringify({ ...box, frames, sizes: images.map(image => image.size) }))
  const header = new Uint8Array(4)
  new DataView(header.buffer).setUint32(0, metadata.length, true)
  const buffers = await Promise.all(images.map(image => image.arrayBuffer()))
  const payload = new Uint8Array(4 + metadata.length + buffers.reduce((total, buffer) => total + buffer.byteLength, 0))
  payload.set(header, 0)
  payload.set(metadata, 4)
  let offset = 4 + metadata.length
  for (const buffer of buffers) {
    payload.set(new Uint8Array(buffer), offset)
    offset += buffer.byteLength
  }
  return invoke<string>('prepare_caption_overlay', payload)
}
