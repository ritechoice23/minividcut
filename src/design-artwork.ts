import { captionDimensions } from './caption-artwork.ts'
import type { CaptionFormat } from './captions'
import { designBounds, designVisible } from './design-layers.ts'
import type { DesignBox, DesignLayer } from './design-layers'
import { drawText, textLayout } from './text-overlay.ts'
import type { TextLayout } from './text-overlay'

export type DesignArtwork = {
  layer: DesignLayer
  box: DesignBox
  text?: TextLayout
  image?: ImageBitmap
}

export function layoutDesign(
  context: CanvasRenderingContext2D, layers: readonly DesignLayer[], format: CaptionFormat,
  images: ReadonlyMap<string, ImageBitmap>,
): DesignArtwork[] {
  const frame = captionDimensions(format)
  return layers.flatMap<DesignArtwork>(layer => {
    if (layer.kind === 'text') {
      const text = textLayout(context, layer, format)
      if (!text) return []
      if (layer.anchor) {
        const box = designBounds(frame.width, frame.height, text.width, text.height, layer)
        text.x = box.x
        text.y = box.y
      }
      return [{ layer, box: text, text }]
    }
    const image = layer.kind === 'image' ? images.get(layer.assetId) : undefined
    if (layer.kind === 'image' && !image) return []
    const width = frame.width * layer.size
    const ratio = layer.kind === 'shape' ? layer.ratio : image!.width / image!.height
    const box = designBounds(frame.width, frame.height, width, width / ratio, layer)
    return [{ layer, box, image }]
  })
}

export function paintDesign(context: CanvasRenderingContext2D, artwork: readonly DesignArtwork[], x = 0, y = 0) {
  for (const { layer, box, text, image } of artwork) {
    if (!designVisible(layer)) continue
    const left = box.x - x
    const top = box.y - y
    context.save()
    context.globalAlpha *= layer.opacity
    if (layer.kind === 'text' && text) {
      drawText(context, { ...text, x: left, y: top }, layer)
    } else if (image) {
      context.drawImage(image, left, top, box.width, box.height)
    } else if (layer.kind === 'shape') {
      context.fillStyle = layer.color
      if (layer.shape === 'ellipse') {
        context.beginPath()
        context.ellipse(left + box.width / 2, top + box.height / 2, box.width / 2, box.height / 2, 0, 0, Math.PI * 2)
        context.fill()
      } else {
        context.fillRect(left, top, box.width, box.height)
      }
    }
    context.restore()
  }
}

export function designArtworkBounds(artwork: readonly DesignArtwork[], width: number, height: number): DesignBox {
  let left = width, top = height, right = 0, bottom = 0
  for (const { box, text } of artwork) {
    const padding = text ? Math.ceil(text.size * 0.08) : 1
    left = Math.min(left, box.x - padding)
    top = Math.min(top, box.y - padding)
    right = Math.max(right, box.x + box.width + padding)
    bottom = Math.max(bottom, box.y + box.height + padding)
  }
  const x = Math.max(0, Math.floor(left / 2) * 2)
  const y = Math.max(0, Math.floor(top / 2) * 2)
  return {
    x, y,
    width: Math.max(2, Math.min(width, Math.ceil(right / 2) * 2) - x),
    height: Math.max(2, Math.min(height, Math.ceil(bottom / 2) * 2) - y),
  }
}
