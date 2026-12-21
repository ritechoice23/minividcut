// Elements that are not footage: drawn shapes, effect layers, and the sound taken out of a video.
// Pure functions over the edit document, like the rest of the editing model.

import {
  EFFECTS, freshId, isClip, isVisual, isLayer, isShape, laneOf, mediaById, MAX_EDIT_ITEMS, LAYER_EFFECTS, SHAPES,
  type AudioItem, type EditDocument, type EffectKind, type Item, type LayerEffect, type LayerItem, type Paint, type ShapeItem, type ShapeKind,
} from './edit-doc.ts'

const round = (value: number) => Math.round(value * 1000) / 1000
const touch = (doc: EditDocument, items: Item[]): EditDocument => ({ ...doc, items, updatedAt: Date.now() })
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export const DEFAULT_SHAPE_LENGTH = 3
export const DEFAULT_LAYER_LENGTH = 3

/** The nearest start at or after `wanted` where `length` fits among the items already on that lane. */
function freeSpot(doc: EditDocument, track: string, length: number, wanted: number, ignore?: string) {
  const taken = doc.items.filter(item => item.track === track && laneOf(item) === 'text' && item.id !== ignore).sort((a, b) => a.start - b.start)
  let start = Math.max(0, wanted)
  for (const item of taken) if (start < item.start + item.length - 1e-6 && start + length > item.start + 1e-6) start = item.start + item.length
  return round(start)
}

export type ShapeSpec = Partial<Pick<ShapeItem, 'width' | 'height' | 'sides' | 'corner' | 'fill' | 'stroke'>>

export const SHAPE_DEFAULTS: Record<ShapeKind, Required<Pick<ShapeItem, 'width' | 'height' | 'sides' | 'corner'>> & { fill: Paint }> = {
  rectangle: { width: 50, height: 28, sides: 4, corner: 0, fill: { kind: 'solid', color: '#cefa72' } },
  ellipse: { width: 34, height: 34, sides: 4, corner: 0, fill: { kind: 'solid', color: '#ff7a59' } },
  polygon: { width: 34, height: 34, sides: 6, corner: 0, fill: { kind: 'gradient', from: '#6cc4ff', to: '#d28bff', angle: 45 } },
  star: { width: 34, height: 34, sides: 5, corner: 0, fill: { kind: 'solid', color: '#f5c542' } },
}

export function addShape(doc: EditDocument, shape: ShapeKind, where: { track: string; start: number; length?: number }, spec: ShapeSpec = {}): { doc: EditDocument; id: string } | null {
  if (doc.items.length >= MAX_EDIT_ITEMS || !doc.tracks.some(track => track.id === where.track) || !SHAPES.some(entry => entry.kind === shape)) return null
  const base = SHAPE_DEFAULTS[shape]
  const length = clamp(where.length ?? DEFAULT_SHAPE_LENGTH, 0.2, 3600)
  const id = freshId(doc)
  const item: ShapeItem = {
    id, track: where.track, kind: 'shape', shape, start: freeSpot(doc, where.track, length, where.start), length: round(length),
    width: clamp(spec.width ?? base.width, 1, 200), height: clamp(spec.height ?? base.height, 1, 200),
    sides: Math.round(clamp(spec.sides ?? base.sides, 3, 12)), corner: clamp(spec.corner ?? base.corner, 0, 50), fill: spec.fill ?? base.fill,
    ...(spec.stroke ? { stroke: spec.stroke } : {}),
  }
  return { doc: touch(doc, [...doc.items, item]), id }
}

export function updateShape(doc: EditDocument, id: string, patch: ShapeSpec & { shape?: ShapeKind }): EditDocument {
  const item = doc.items.find(entry => entry.id === id)
  if (!item || !isShape(item)) return doc
  const next: ShapeItem = {
    ...item, ...(patch.shape && SHAPES.some(entry => entry.kind === patch.shape) ? { shape: patch.shape } : {}),
    ...(patch.width !== undefined ? { width: clamp(patch.width, 1, 200) } : {}), ...(patch.height !== undefined ? { height: clamp(patch.height, 1, 200) } : {}),
    ...(patch.sides !== undefined ? { sides: Math.round(clamp(patch.sides, 3, 12)) } : {}), ...(patch.corner !== undefined ? { corner: clamp(patch.corner, 0, 50) } : {}),
    ...(patch.fill ? { fill: patch.fill } : {}), ...(patch.stroke ? { stroke: patch.stroke.width > 0 ? patch.stroke : undefined } : {}),
  }
  if (!next.stroke) delete next.stroke
  return touch(doc, doc.items.map(entry => entry.id === id ? next : entry))
}

export function addLayer(doc: EditDocument, effect: LayerEffect, where: { track: string; start: number; length?: number }, amount = 100): { doc: EditDocument; id: string } | null {
  if (doc.items.length >= MAX_EDIT_ITEMS || !doc.tracks.some(track => track.id === where.track) || !LAYER_EFFECTS.some(entry => entry.kind === effect)) return null
  const length = clamp(where.length ?? DEFAULT_LAYER_LENGTH, 0.2, 3600)
  const id = freshId(doc)
  const item: LayerItem = { id, track: where.track, kind: 'layer', effect, amount: clamp(amount, 0, 100), start: freeSpot(doc, where.track, length, where.start), length: round(length) }
  return { doc: touch(doc, [...doc.items, item]), id }
}

export function updateLayer(doc: EditDocument, id: string, patch: { effect?: LayerEffect; amount?: number }): EditDocument {
  const item = doc.items.find(entry => entry.id === id)
  if (!item || !isLayer(item)) return doc
  const next: LayerItem = {
    ...item, ...(patch.effect && LAYER_EFFECTS.some(entry => entry.kind === patch.effect) ? { effect: patch.effect } : {}),
    ...(patch.amount !== undefined ? { amount: clamp(patch.amount, 0, 100) } : {}),
  }
  return touch(doc, doc.items.map(entry => entry.id === id ? next : entry))
}

/** The CSS filter an effect layer applies, scaled by its amount. */
export function layerFilter(effect: LayerEffect, amount: number, height = 480): string {
  const a = clamp(amount, 0, 100) / 100
  switch (effect) {
    case 'blur': return `blur(${round(a * 12 * height / 480)}px)`
    case 'black-white': return `grayscale(${a})`
    case 'warm': return `sepia(${round(a * 0.55)}) saturate(${round(1 + a * 0.35)})`
    case 'cool': return `hue-rotate(${round(-a * 28)}deg) saturate(${round(1 - a * 0.15)}) brightness(${round(1 + a * 0.04)})`
    case 'dim': return `brightness(${round(1 - a * 0.6)})`
    case 'brighten': return `brightness(${round(1 + a * 0.5)})`
    case 'vivid': return `contrast(${round(1 + a * 0.3)}) saturate(${round(1 + a * 0.6)})`
    case 'invert': return `invert(${a})`
  }
}

/**
 * Puts a video's sound on its own audio item, right under the clip, and silences the clip.
 * The sound keeps the clip's volume, fades, speed and noise setting.
 */
export function separateAudio(doc: EditDocument, id: string): EditDocument | null {
  const clip = doc.items.find(entry => entry.id === id)
  if (!clip || !isClip(clip) || clip.props?.muted || doc.items.length >= MAX_EDIT_ITEMS) return null
  const media = mediaById(doc, clip.media)
  if (!media) return null
  const clash = doc.items.some(other => other.track === clip.track && laneOf(other) === 'audio' && clip.start < other.start + other.length - 1e-3 && clip.start + clip.length > other.start + 1e-3)
  if (clash) return null
  const p = clip.props ?? {}
  const sound: AudioItem = {
    id: freshId(doc), track: clip.track, kind: 'audio', media: clip.media, start: clip.start, length: clip.length, sourceStart: clip.sourceStart,
    props: {
      ...(p.gain !== undefined ? { gain: p.gain } : {}), ...(p.fadeIn !== undefined ? { fadeIn: p.fadeIn } : {}), ...(p.fadeOut !== undefined ? { fadeOut: p.fadeOut } : {}),
      ...(p.rate !== undefined ? { rate: p.rate } : {}), ...(p.enhance ? { enhance: true } : {}),
    },
  }
  if (!Object.keys(sound.props!).length) delete sound.props
  return touch(doc, [...doc.items.map(entry => entry.id === id ? { ...clip, props: { ...p, muted: true } } : entry), sound])
}

/** The corners of a regular polygon (or a star, with points alternating out and in) inside a w by h box centred on 0,0. */
export function polygonPoints(sides: number, width: number, height: number, star = false, inner = 0.45): [number, number][] {
  const count = Math.round(clamp(sides, 3, 12))
  const total = star ? count * 2 : count
  const points: [number, number][] = []
  for (let i = 0; i < total; i++) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / total
    const radius = star && i % 2 ? inner : 1
    points.push([Math.cos(angle) * radius * width / 2, Math.sin(angle) * radius * height / 2])
  }
  return points
}

/** The start and end of the line a gradient runs along inside a w by h box centred on 0,0. */
export function gradientLine(angle: number, width: number, height: number): [number, number, number, number] {
  const radians = angle * Math.PI / 180
  const dx = Math.cos(radians), dy = Math.sin(radians)
  const reach = Math.abs(dx * width / 2) + Math.abs(dy * height / 2)
  return [-dx * reach, -dy * reach, dx * reach, dy * reach]
}

// ------------------------------------------------------------ the effect stack of one picture

/** The effects on a picture in the order they are drawn, each with whether it is on and how strong it is. */
export function effectStack(item: Item): { kind: EffectKind; label: string; on: boolean; amount: number }[] {
  if (!isVisual(item)) return []
  const p = item.props ?? {}
  return item.effects.map(kind => ({
    kind, label: EFFECTS.find(entry => entry.kind === kind)?.label ?? kind,
    on: !p.fxOff?.includes(kind), amount: p.fx?.[kind] ?? p.intensity ?? 100,
  }))
}

function withProps(doc: EditDocument, id: string, change: (item: Item) => Item | null): EditDocument {
  const item = doc.items.find(entry => entry.id === id)
  const next = item && change(item)
  return next ? touch(doc, doc.items.map(entry => entry.id === id ? next : entry)) : doc
}

/** Moves an effect one place earlier (-1) or later (1) in the stack. */
export function moveEffect(doc: EditDocument, id: string, kind: EffectKind, step: -1 | 1): EditDocument {
  return withProps(doc, id, item => {
    if (!isVisual(item)) return null
    const from = item.effects.indexOf(kind)
    const to = from + step
    if (from < 0 || to < 0 || to >= item.effects.length) return null
    const effects = [...item.effects]
    ;[effects[from], effects[to]] = [effects[to], effects[from]]
    return { ...item, effects }
  })
}

/** Switches an effect on or off without taking it out of the stack. */
export function enableEffect(doc: EditDocument, id: string, kind: EffectKind, on: boolean): EditDocument {
  return withProps(doc, id, item => {
    if (!isVisual(item) || !item.effects.includes(kind)) return null
    const off = new Set(item.props?.fxOff ?? [])
    if (on === !off.has(kind)) return null
    if (on) off.delete(kind); else off.add(kind)
    const { fxOff: _old, ...rest } = item.props ?? {}
    return { ...item, props: { ...rest, ...(off.size ? { fxOff: [...off] } : {}) } }
  })
}

/** Sets how strongly one effect shows, 0 to 100. */
export function effectAmount(doc: EditDocument, id: string, kind: EffectKind, amount: number): EditDocument {
  return withProps(doc, id, item => {
    if (!isVisual(item) || !item.effects.includes(kind)) return null
    return { ...item, props: { ...item.props, fx: { ...item.props?.fx, [kind]: clamp(Math.round(amount), 0, 100) } } }
  })
}
