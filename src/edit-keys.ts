// Keyframes, kept for each property on its own, so a title can fade in quickly while it drifts slowly.
// Times count from the start of the item.

import { bezierEase, laterCurve, parseCurve, type Curve } from './edit-ease.ts'
import { ranges, type Numeric } from './edit-ranges.ts'
import type { Item } from './edit-doc.ts'
import type { Mask, Props } from './edit-properties.ts'

/** `curve` shapes the way from this keyframe to the next. */
export type Key = { at: number; v: number | string; curve?: Curve }
export type Keys = Record<string, Key[]>
export const MAX_KEYS = 2000
/** What one keyframe held before each property had its own. */
type OldKey = { at: number; x: number; y: number; scale: number; rotation: number; opacity: number; curve?: Curve }

type Channel = { label: string; min?: number; max?: number; def: number | string }
const numeric = (name: Numeric, label: string): Channel => ({ label, min: ranges[name][0], max: ranges[name][1], def: ranges[name][2] })
export const PLACE = ['x', 'y', 'scale', 'rotation', 'opacity'] as const
export const CHANNELS: Record<string, Channel> = {
  // Keyframes may go further than the sliders: out of the frame, and round more than once.
  x: { label: 'Position X', min: -200, max: 200, def: 0 }, y: { label: 'Position Y', min: -200, max: 200, def: 0 }, scale: numeric('scale', 'Scale'), rotation: { label: 'Rotation', min: -3600, max: 3600, def: 0 }, opacity: numeric('opacity', 'Opacity'),
  soften: numeric('soften', 'Blur'), crop: numeric('crop', 'Crop'),
  intensity: numeric('intensity', 'Look intensity'), warmth: numeric('warmth', 'Warmth'), contrast: numeric('contrast', 'Contrast'), saturation: numeric('saturation', 'Saturation'), brightness: numeric('brightness', 'Brightness'),
  size: numeric('size', 'Text size'), tracking: numeric('tracking', 'Letter spacing'), outline: numeric('outline', 'Outline'), boxOpacity: numeric('boxOpacity', 'Box'),
  color: { label: 'Text color', def: '#ffffff' }, outlineColor: { label: 'Outline color', def: '#000000' }, boxColor: { label: 'Box color', def: '#000000' },
  width: { label: 'Width', min: 2, max: 200, def: 30 }, height: { label: 'Height', min: 2, max: 200, def: 30 }, fill: { label: 'Fill color', def: '#cefa72' },
  amount: { label: 'Layer strength', min: 0, max: 100, def: 50 },
  maskX: { label: 'Mask X', min: -100, max: 100, def: 0 }, maskY: { label: 'Mask Y', min: -100, max: 100, def: 0 }, maskSize: { label: 'Mask size', min: 5, max: 200, def: 60 },
  maskRotation: { label: 'Mask rotation', min: -180, max: 180, def: 0 }, maskFeather: { label: 'Mask soft edge', min: 0, max: 100, def: 0 },
}
const MASKED: Record<string, 'x' | 'y' | 'size' | 'rotation' | 'feather'> = { maskX: 'x', maskY: 'y', maskSize: 'size', maskRotation: 'rotation', maskFeather: 'feather' }
const EFFECT = /^fx-[a-z-]{1,24}$/
export const channelOf = (name: string): Channel | undefined =>
  Object.hasOwn(CHANNELS, name) ? CHANNELS[name] : EFFECT.test(name) ? { label: `${name.slice(3).replaceAll('-', ' ')} strength`, min: 0, max: 100, def: 100 } : undefined

/** The properties of an item that can change over time. */
export function channelsFor(item: Item): string[] {
  if (item.kind === 'audio') return []
  if (item.kind === 'layer') return ['amount', 'opacity']
  const place = [...PLACE, 'soften']
  if (item.kind === 'shape') return [...place, 'width', 'height', ...(item.fill.kind === 'solid' ? ['fill'] : [])]
  if (item.kind === 'text') return [...place, 'size', ...(item.props?.sticker ? [] : ['tracking', 'color', 'outline', 'outlineColor', 'boxOpacity', 'boxColor'])]
  return [...place, 'crop', 'intensity', 'warmth', 'contrast', 'saturation', 'brightness', ...(item.props?.mask ? Object.keys(MASKED) : []), ...item.effects.map(kind => `fx-${kind}`)]
}

const hex = /^#[0-9a-f]{6}$/i
export const fits = (name: string, v: unknown): v is number | string => {
  const channel = channelOf(name)
  if (!channel) return false
  return channel.min === undefined ? typeof v === 'string' && hex.test(v) : typeof v === 'number' && Number.isFinite(v) && v >= channel.min && v <= channel.max!
}
/** Brings a number within what the property takes. */
export const within = (name: string, v: number): number => { const { min = -Infinity, max = Infinity } = channelOf(name) ?? {}; return Math.min(max, Math.max(min, v)) }

export function parseKeys(raw: unknown): Keys | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Keys = {}
  for (const [name, list] of Object.entries(raw)) {
    if (!channelOf(name) || !Array.isArray(list) || list.length > MAX_KEYS) return undefined
    const keys: Key[] = []
    for (const entry of list) {
      const { at, v, curve } = (entry ?? {}) as Record<string, unknown>
      const eased = parseCurve(curve)
      if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || !fits(name, v) || (curve !== undefined && !eased)) return undefined
      keys.push({ at, v, ...(eased ? { curve: eased } : {}) })
    }
    if (keys.length) out[name] = keys.sort((a, b) => a.at - b.at)
  }
  return out
}

/** Reads keyframes from before each property had its own. A property that never changed becomes a plain setting. */
export function splitOldKeys(raw: readonly unknown[]): { keys: Keys; still: Partial<Record<(typeof PLACE)[number], number>> } | undefined {
  if (raw.length > MAX_KEYS) return undefined
  const old = (raw as OldKey[]).map(key => ({ ...key }))
  const keys: Keys = {}
  const still: Partial<Record<(typeof PLACE)[number], number>> = {}
  for (const name of PLACE) {
    const list = parseKeys({ [name]: old.map(key => ({ at: key?.at, v: key?.[name] ?? CHANNELS[name].def, ...(key?.curve !== undefined ? { curve: key.curve } : {}) })) })
    if (!list) return undefined
    const own = list[name] ?? []
    if (own.some(key => key.v !== own[0].v)) keys[name] = own
    else if (own.length) still[name] = own[0].v as number
  }
  // Nothing moved yet, but the keyframes were set on purpose, so they stay to be built on.
  if (!Object.keys(keys).length && old.length) return { keys: parseKeys(Object.fromEntries(PLACE.map(name => [name, old.map(key => ({ at: key.at, v: key[name] ?? CHANNELS[name].def, ...(key.curve ? { curve: key.curve } : {}) }))])))!, still: {} }
  return { keys, still }
}

const channelsOfHex = (color: string) => [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16))
export function blend(a: number | string, b: number | string, t: number): number | string {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t
  const [from, to] = [channelsOfHex(String(a)), channelsOfHex(String(b))]
  return '#' + from.map((part, at) => Math.round(Math.min(255, Math.max(0, part + (to[at] - part) * t))).toString(16).padStart(2, '0')).join('')
}

const SMOOTH: Curve = [1 / 3, 0, 2 / 3, 1]
/** The value at a moment of the item. Before the first keyframe and after the last one it holds. */
export function valueAt(keys: readonly Key[], at: number, easing?: string): number | string {
  const next = keys.findIndex(key => key.at > at)
  if (next < 0) return keys[keys.length - 1].v
  if (!next) return keys[0].v
  const [a, b] = [keys[next - 1], keys[next]]
  const f = (at - a.at) / (b.at - a.at)
  return blend(a.v, b.v, a.curve ? bezierEase(a.curve, f) : easing === 'Hold' ? 0 : easing === 'Smooth' ? f * f * (3 - 2 * f) : f)
}

const round = (value: number) => Math.round(value * 1000) / 1000
const each = (keys: Keys, change: (list: Key[], name: string) => Key[]): Keys => Object.fromEntries(Object.entries(keys).map(([name, list]) => [name, change(list, name)]))
/** The keyframes of the part of an item from `cut` on: it goes on from where it was, at the same pace. */
export const laterKeys = (keys: Keys, cut: number, easing?: string): Keys => each(keys, (list, name) => {
  const rest = list.filter(key => key.at > cut + 1e-6).map(key => ({ ...key, at: round(key.at - cut) }))
  const now = valueAt(list, cut, easing)
  const from = list.filter(key => key.at <= cut + 1e-6).at(-1)
  const first: Key = { at: 0, v: typeof now === 'number' ? within(name, now) : now }
  if (from && rest.length) {
    const whole = from.curve ?? (easing === 'Smooth' ? SMOOTH : undefined)
    const part = (cut - from.at) / (rest[0].at + cut - from.at)
    const curve = whole && (part < 1e-6 ? from.curve : laterCurve(whole, part))
    if (curve) first.curve = curve
  }
  return rest.length && !from ? rest : [first, ...rest]
})
/** Moves every keyframe to another time. */
export const moveKeys = (keys: Keys, moved: (at: number) => number): Keys => each(keys, list => list.map(key => ({ ...key, at: Math.max(0, round(moved(key.at))) })))
/** The keyframes left when the stretch from `from` to `to` of an item is taken out. */
export const cutKeys = (keys: Keys, from: number, to: number, easing?: string): Keys => each(keys, list => {
  const gone = list.some(key => key.at > from && key.at < to)
  const before = list.filter(key => key.at <= from), after = list.filter(key => key.at >= to).map(key => ({ ...key, at: round(key.at - (to - from)) }))
  return gone ? [...before.filter(key => key.at < from - 1e-6), { at: round(from), v: valueAt(list, to, easing) }, ...after.filter(key => key.at > from + 1e-6)] : [...before, ...after]
})

/** What a property is set to when nothing changes it. */
export function baseValue(item: Item, name: string): number | string {
  const p: Props = item.props ?? {}
  if (name in MASKED) return p.mask?.[MASKED[name]] ?? CHANNELS[name].def
  if (name.startsWith('fx-')) return p.fx?.[name.slice(3)] ?? p.intensity ?? 100
  if (item.kind === 'shape' && (name === 'width' || name === 'height')) return item[name]
  if (item.kind === 'shape' && name === 'fill') return item.fill.kind === 'solid' ? item.fill.color : item.fill.from
  if (item.kind === 'layer' && name === 'amount') return item.amount
  return (p[name as Numeric] as number | string | undefined) ?? channelOf(name)?.def ?? 0
}
/** The item with a property set, wherever that property is kept. */
export function withValue(item: Item, name: string, v: number | string): Item {
  const props = item.props ?? {}
  if (name in MASKED) return props.mask ? { ...item, props: { ...props, mask: { ...props.mask, [MASKED[name]]: v } as Mask } } : item
  if (name.startsWith('fx-')) return { ...item, props: { ...props, fx: { ...props.fx, [name.slice(3)]: v as number } } }
  if (item.kind === 'shape' && (name === 'width' || name === 'height')) return { ...item, [name]: v as number }
  if (item.kind === 'shape' && name === 'fill') return item.fill.kind === 'solid' ? { ...item, fill: { kind: 'solid', color: v as string } } : item
  if (item.kind === 'layer' && name === 'amount') return { ...item, amount: v as number }
  return { ...item, props: { ...props, [name]: v } }
}
/** What a property shows at a moment of the item. */
export const channelAt = (item: Item, name: string, at: number): number | string =>
  item.props?.keys?.[name]?.length ? valueAt(item.props.keys[name], at, item.props.easing) : baseValue(item, name)

export const SAME_KEY = 0.015
/** The keyframes of an item with one put in, in place of one at the same moment. */
export function putKey(keys: Keys | undefined, name: string, key: Key): Keys {
  const old = keys?.[name]?.find(entry => Math.abs(entry.at - key.at) < SAME_KEY)
  const curve = key.curve ?? old?.curve
  return { ...keys, [name]: [...(keys?.[name] ?? []).filter(entry => entry !== old), { at: old?.at ?? round(key.at), v: key.v, ...(curve ? { curve } : {}) }].sort((a, b) => a.at - b.at) }
}
/** Takes the keyframes near a moment away. A property left without any keeps nothing. */
export function dropKeys(keys: Keys | undefined, at: number, names?: readonly string[], near = SAME_KEY): Keys | undefined {
  const out = Object.fromEntries(Object.entries(keys ?? {}).map(([name, list]) => [name, names && !names.includes(name) ? list : list.filter(key => Math.abs(key.at - at) >= near)]).filter(([, list]) => list.length))
  return Object.keys(out).length ? out : undefined
}
/** Every moment that has a keyframe, in order. */
export const keyTimes = (keys: Keys | undefined, names?: readonly string[]): number[] =>
  [...new Set(Object.entries(keys ?? {}).flatMap(([name, list]) => !names || names.includes(name) ? list.map(key => key.at) : []))].sort((a, b) => a - b)
