// Where a style puts something, said so that it holds in a tall and in a wide video: a corner or an
// edge to keep to, a distance from it and a size. Distances and sizes are percentages of the shorter
// side of the frame, which is the same in both shapes, and are measured inside the safe area.

import type { EditDocument, EditFormat, Item } from '../edit-doc.ts'
import type { Props } from '../edit-properties.ts'
import { ranges } from '../edit-ranges.ts'
import { titleLook } from '../edit-title-styles.ts'

export const HOLDS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const
export type Hold = (typeof HOLDS)[number]
/** From an edge, `x` and `y` go inwards; from the middle, right and down. `size` is the height of the letters or of the picture. */
export type Spot = { hold: Hold; x: number; y: number; size: number }
/** One place, with what differs in a tall or a wide video. */
export type Place = Spot & { tall?: Partial<Spot>; wide?: Partial<Spot> }

/** What is kept free at every edge, as a share of that side: the same as the Safe area guide over the picture. */
export const SAFE = 0.07
const frame = (format: EditFormat) => format === 'portrait' ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 }
const SHORT = 1080
const clamp = (value: number, [least, most]: readonly number[]) => Math.min(most, Math.max(least, Math.round(value * 100) / 100))

export const spotFor = (place: Place, format: EditFormat): Spot => {
  const { tall, wide, ...spot } = place
  return { ...spot, ...(format === 'portrait' ? tall : wide) }
}
/** A letter size given for a wide video, as it has to be in this shape to come out as large. Letters are sized by the height of the frame. */
export const sizeFor = (format: EditFormat, size: number) => clamp(size * SHORT / frame(format).h, ranges.size)

/** The middle of something `wide` by `high`, as an item's position: percentages from the middle of the frame. */
function middle(spot: Spot, format: EditFormat, wide: number, high: number) {
  const { w, h } = frame(format)
  const along = (side: number, size: number, off: number, near: boolean, far: boolean) => {
    const edge = side * SAFE + off / 100 * SHORT + size / 2
    const at = near ? edge : far ? side - edge : side / 2 + off / 100 * SHORT
    // Too far in, or larger than the safe area, it still may not leave it.
    const room = Math.max(0, side * (0.5 - SAFE) - size / 2)
    return clamp(Math.min(side / 2 + room, Math.max(side / 2 - room, at)) / side * 100 - 50, ranges.x)
  }
  return {
    x: along(w, wide, spot.x, spot.hold.endsWith('left'), spot.hold.endsWith('right')),
    y: along(h, high, spot.y, spot.hold.startsWith('top'), spot.hold.startsWith('bottom')),
  }
}

/** The settings that put a picture there. */
export function placePicture(place: Place, format: EditFormat, width: number, height: number): Props {
  const spot = spotFor(place, format), { w, h } = frame(format)
  const ratio = width > 0 && height > 0 ? width / height : 1
  // A wide picture is made smaller rather than let past the safe area.
  const high = Math.min(spot.size / 100 * SHORT, h * (1 - SAFE * 2), w * (1 - SAFE * 2) / ratio)
  const fitted = Math.min(w / ratio, h)
  const scale = clamp(high / fitted * 100, ranges.scale), real = fitted * scale / 100
  return { fit: true, scale, ...middle(spot, format, real * ratio, real) }
}

/** The settings that put a text there. Its letters start or end at the edge it holds on to. */
export function placeText(place: Place, format: EditFormat, title?: string): Props {
  const spot = spotFor(place, format), { w, h } = frame(format)
  const letters = spot.size / 100 * SHORT, look = titleLook(title)
  const pad = look.box ? letters * 0.5 : 0
  const at = middle(spot, format, 0, letters * 1.3)
  const side = spot.hold.endsWith('left') ? -1 : spot.hold.endsWith('right') ? 1 : 0
  // Aligned letters are drawn from 8% of the width, so the rest of the way is its position.
  const x = side ? clamp(side * (50 - (w * SAFE + Math.max(0, spot.x) / 100 * SHORT + pad) / w * 100 - 42), ranges.x) : at.x
  return { size: clamp(letters / h * 480, ranges.size), ...(side ? { align: side < 0 ? 'Left' : 'Right' } : look.card ? {} : { align: 'Center' }), x, y: clamp(at.y - (look.lower ?? 0) * 100, ranges.y) }
}

/** Which style put an item there, and as which of its parts. */
export type StyledBy = {
  style: string
  part: string
  place?: Place
  /** The letter size it was given, for a wide video. */
  size?: number
  /** The effect the style put on footage. */
  effect?: string
  /** More effects it put there. */
  effects?: string[]
  /** Settings of the footage the style gave it, so that the next style takes back those and nothing set by hand. */
  gave?: Given
  /** The person has changed it since, so it is theirs now. */
  own?: boolean
}

export const GIVEN = ['scale', 'x', 'y', 'studio', 'behind', 'warmth', 'contrast', 'saturation', 'brightness'] as const
export type Given = Partial<Record<(typeof GIVEN)[number], unknown>>
const readGiven = (raw: unknown): Given | undefined => {
  if (!raw || typeof raw !== 'object' || JSON.stringify(raw).length > 600) return undefined
  const known = Object.entries(raw).filter(([key]) => (GIVEN as readonly string[]).includes(key))
  return known.length ? Object.fromEntries(known) : undefined
}
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const SPOT = { x: [-100, 100], y: [-100, 100], size: [1, 100] } as const
function readSpot(raw: unknown): Partial<Spot> {
  if (!raw || typeof raw !== 'object') return {}
  const from = raw as Record<string, unknown>, spot: Partial<Spot> = {}
  if (HOLDS.includes(from.hold as Hold)) spot.hold = from.hold as Hold
  for (const key of ['x', 'y', 'size'] as const) { const value = from[key]; if (finite(value) && value >= SPOT[key][0] && value <= SPOT[key][1]) spot[key] = value }
  return spot
}
export function readPlace(raw: unknown): Place | undefined {
  const spot = readSpot(raw)
  if (!spot.hold || spot.size === undefined) return undefined
  const { tall, wide } = raw as Record<string, unknown>
  const own = { tall: readSpot(tall), wide: readSpot(wide) }
  return { hold: spot.hold, x: spot.x ?? 0, y: spot.y ?? 0, size: spot.size, ...(Object.keys(own.tall).length ? { tall: own.tall } : {}), ...(Object.keys(own.wide).length ? { wide: own.wide } : {}) }
}
export function readBy(raw: unknown): StyledBy | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { style, part, place, size, effect, effects, own, gave } = raw as Record<string, unknown>
  if (typeof style !== 'string' || !style || style.length > 60 || typeof part !== 'string' || !/^[a-z0-9:-]{1,48}$/.test(part)) return undefined
  const read = readPlace(place)
  return { style, part, ...(read ? { place: read } : {}), ...(finite(size) && size >= ranges.size[0] && size <= ranges.size[1] ? { size } : {}), ...(typeof effect === 'string' && /^[a-z-]{1,24}$/.test(effect) ? { effect } : {}), ...(Array.isArray(effects) && effects.length <= 4 && effects.every(name => typeof name === 'string' && /^[a-z-]{1,24}$/.test(name)) && effects.length ? { effects: effects as string[] } : {}), ...(readGiven(gave) ? { gave: readGiven(gave) } : {}), ...(own === true ? { own: true } : {}) }
}

/** The mark after the person changed these settings. Something they placed themselves stays put when the shape changes. */
export function touchedBy(by: StyledBy | undefined, changed: readonly string[]): StyledBy | undefined {
  if (!by || by.part === 'look' || !changed.length) return by
  const { place, size, ...rest } = by
  const moved = changed.some(key => ['x', 'y', 'size', 'scale', 'align', 'rotation', 'path', 'follow', 'keys'].includes(key))
  return { ...rest, own: true, ...(moved ? {} : { ...(place ? { place } : {}), ...(size ? { size } : {}) }) }
}

/** An item put where its style wants it in the shape the edit has. Anything else is returned as it is. */
export function arranged(doc: Pick<EditDocument, 'format' | 'media'>, item: Item): Item {
  const by = item.by
  if (by?.place && item.kind === 'text') return { ...item, props: { ...item.props, ...placeText(by.place, doc.format, item.props?.title) } }
  if (by?.place && item.kind === 'image') {
    const media = doc.media.find(entry => entry.id === item.media)
    return media ? { ...item, props: { ...item.props, ...placePicture(by.place, doc.format, media.width, media.height) } } : item
  }
  return by?.size && item.kind === 'text' ? { ...item, props: { ...item.props, size: sizeFor(doc.format, by.size) } } : item
}

/** What the person placed themselves that reaches past the safe area of the frame, such as after its shape changed. */
export function outsideSafe(doc: EditDocument): Item[] {
  const { w, h } = frame(doc.format)
  return doc.items.filter(item => {
    if (item.by?.place || (item.kind !== 'text' && item.kind !== 'image') || (item.kind === 'text' && titleLook(item.props?.title).card)) return false
    const p = item.props ?? {}, scale = (p.scale ?? 100) / 100
    let wide: number, high: number
    if (item.kind === 'image') {
      const media = doc.media.find(entry => entry.id === item.media)
      // A picture that fills the frame is meant to reach its edges.
      if (!media?.width || !media.height || !p.fit || scale > 0.9) return false
      const fitted = Math.min(w / media.width, h / media.height) * scale
      wide = media.width * fitted; high = media.height * fitted
    } else {
      const letters = (p.size ?? ranges.size[2]) / 480 * h
      const lines = item.text.split('\n')
      wide = Math.min(w * (1 - SAFE * 2), (p.sticker ? 2 : Math.max(...lines.map(line => line.length)) * 0.55) * letters) * scale
      high = letters * (p.sticker ? 2 : 1.13 * lines.length) * scale
    }
    const across = w / 2 + (p.x ?? 0) / 100 * w + (p.align === 'Left' ? wide / 2 - w * 0.42 * scale : p.align === 'Right' ? w * 0.42 * scale - wide / 2 : 0)
    const down = h / 2 + ((p.y ?? 0) / 100 + (item.kind === 'text' ? titleLook(p.title).lower ?? 0 : 0)) * h
    const slack = 2
    return across - wide / 2 < w * SAFE - slack || across + wide / 2 > w * (1 - SAFE) + slack || down - high / 2 < h * SAFE - slack || down + high / 2 > h * (1 - SAFE) + slack
  })
}
