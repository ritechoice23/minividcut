import { createTextOverlay, normalizeText, normalizeTexts, TEXT_MAX_LAYERS, textActive } from './text-overlay.ts'
import type { TextOverlay } from './text-overlay.ts'

export const DESIGN_POSITIONS = [
  ['top-left', 'Top left'], ['top-center', 'Top center'], ['top-right', 'Top right'],
  ['middle-left', 'Middle left'], ['center', 'Center'], ['middle-right', 'Middle right'],
  ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom center'], ['bottom-right', 'Bottom right'],
] as const

export type DesignPosition = typeof DESIGN_POSITIONS[number][0]
type Placement = { id: string; x: number; y: number; size: number; opacity: number; anchor?: DesignPosition }
export type DesignText = TextOverlay & Placement & { kind: 'text' }
export type DesignShape = Placement & { kind: 'shape'; shape: 'rectangle' | 'ellipse'; color: string; ratio: number }
export type DesignImage = Placement & { kind: 'image'; assetId: string; name: string }
export type DesignLayer = DesignText | DesignShape | DesignImage
export type DesignAsset = Pick<DesignImage, 'assetId' | 'name'>
export type DesignBox = { x: number; y: number; width: number; height: number }
export const DESIGN_MAX_LAYERS = TEXT_MAX_LAYERS
const IMAGE_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const COLOR = /^#[a-f0-9]{6}$/i
const SHAPE_COLOR = '#151310'
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function createDesignLayer(kind: 'text'): DesignText
export function createDesignLayer(kind: 'shape'): DesignShape
export function createDesignLayer(kind: 'image', asset: DesignAsset): DesignImage
export function createDesignLayer(kind: DesignLayer['kind'], asset?: DesignAsset): DesignLayer {
  const text = createTextOverlay()
  if (kind === 'text') return { ...text, kind, opacity: 1 }
  const placement = { id: text.id, x: 0.5, y: 0.5, opacity: 1 }
  if (kind === 'image' && asset) return { ...placement, ...asset, kind, size: 0.25 }
  return { ...placement, kind: 'shape', shape: 'rectangle', color: SHAPE_COLOR, size: 0.6, ratio: 4, opacity: 0.7 }
}

export function normalizeDesignLayers(value: unknown, legacy?: unknown, limit = DESIGN_MAX_LAYERS): DesignLayer[] {
  if (!Array.isArray(value)) {
    return normalizeTexts(legacy).map(text => ({ ...text, kind: 'text', opacity: 1 }))
  }
  const result: DesignLayer[] = []
  const ids = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object' || !['text', 'shape', 'image'].includes(item.kind)) continue
    const number = (key: string, fallback: number, min: number, max: number) => (
      typeof item[key] === 'number' && Number.isFinite(item[key]) ? clamp(item[key], min, max) : fallback
    )
    const { id, x, y } = normalizeText(item)
    const placement: Placement = { id, x, y, size: number('size', 0.25, 0.02, 1), opacity: number('opacity', 1, 0, 1) }
    const anchor = DESIGN_POSITIONS.find(([key]) => key === item.anchor)?.[0]
    if (anchor) placement.anchor = anchor
    if (ids.has(id)) continue
    if (item.kind === 'text') {
      result.push({ ...placement, ...normalizeText({ ...item, id }), kind: 'text' })
    } else if (item.kind === 'shape') {
      result.push({
        ...placement, kind: 'shape', shape: item.shape === 'ellipse' ? 'ellipse' : 'rectangle',
        color: typeof item.color === 'string' && COLOR.test(item.color) ? item.color : SHAPE_COLOR,
        ratio: number('ratio', 4, 0.2, 12),
      })
    } else if (typeof item.assetId === 'string' && IMAGE_ID.test(item.assetId)) {
      result.push({
        ...placement, kind: 'image', assetId: item.assetId,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.slice(0, 180) : 'Image',
      })
    } else {
      continue
    }
    ids.add(id)
    if (result.length === limit) break
  }
  return result
}

/** Storage and paint order run from back to front. Local layers sit above shared layers. */
export function designLayersFor(shared: readonly DesignLayer[], local: readonly DesignLayer[]): DesignLayer[] {
  return [...shared, ...local]
}

export function designVisible(item: DesignLayer): boolean {
  return item.opacity > 0 && (item.kind !== 'text' || textActive(item))
}

export function designLayerName(layer: DesignLayer): string {
  if (layer.kind === 'text') return layer.text.trim() || 'Empty text'
  if (layer.kind === 'image') return layer.name
  return layer.shape === 'ellipse' ? 'Ellipse' : 'Rectangle'
}

export function reorderDesignLayer(layers: DesignLayer[], id: string, offset: -1 | 1): DesignLayer[] {
  const from = layers.findIndex(layer => layer.id === id)
  const to = from + offset
  if (from < 0 || to < 0 || to >= layers.length) return layers
  const next = layers.slice()
  const layer = next[from]
  next[from] = next[to]
  next[to] = layer
  return next
}

export function copyDesignText(layers: DesignLayer[], source: DesignText): DesignLayer[] {
  const same = layers.some(item => item.kind === 'text' &&
    item.text === source.text && item.font === source.font && item.color.toLowerCase() === source.color.toLowerCase() &&
    item.opacity === source.opacity && item.size === source.size && item.anchor === source.anchor &&
    (item.anchor !== undefined || (item.x === source.x && item.y === source.y)))
  return same || layers.length >= DESIGN_MAX_LAYERS ? layers : [...layers, { ...source, id: createTextOverlay().id }]
}

export function designPosition(layer: DesignLayer): DesignPosition | 'custom' {
  return layer.anchor ?? (layer.x === 0.5 && layer.y === 0.5 ? 'center' : 'custom')
}

export function setDesignPosition<T extends DesignLayer>(layer: T, anchor: DesignPosition): T {
  return { ...layer, anchor }
}

export function moveDesignLayer<T extends DesignLayer>(layer: T, x: number, y: number): T {
  return { ...layer, anchor: undefined, x: clamp(x, 0, 1), y: clamp(y, 0, 1) }
}

export function designBounds(frameWidth: number, frameHeight: number, width: number, height: number, layer: Placement): DesignBox {
  const inset = Math.min(frameWidth, frameHeight) * 0.04
  const anchor = layer.anchor ?? ''
  const horizontal = anchor.endsWith('left') || anchor.endsWith('right')
  const vertical = anchor.startsWith('top') || anchor.startsWith('bottom')
  const scale = Math.min(1, (frameWidth - (horizontal ? 2 * inset : 0)) / width, (frameHeight - (vertical ? 2 * inset : 0)) / height)
  width *= scale
  height *= scale
  const x = anchor.endsWith('left') ? inset : anchor.endsWith('right') ? frameWidth - width - inset
    : clamp((anchor ? 0.5 : layer.x) * frameWidth - width / 2, 0, frameWidth - width)
  const y = anchor.startsWith('top') ? inset : anchor.startsWith('bottom') ? frameHeight - height - inset
    : clamp((anchor ? 0.5 : layer.y) * frameHeight - height / 2, 0, frameHeight - height)
  return { x, y, width, height }
}
