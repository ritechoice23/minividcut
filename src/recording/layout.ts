import type { Rect, Tile, Turn } from './types'

export type Preset = 'solo' | 'side' | 'stacked' | 'pip' | 'spotlight' | 'grid'
export const PRESETS: { id: Preset; label: string }[] = [
  { id: 'solo', label: 'Solo' },
  { id: 'side', label: 'Side by side' },
  { id: 'stacked', label: 'Stacked' },
  { id: 'pip', label: 'Picture in picture' },
  { id: 'spotlight', label: 'Spotlight' },
  { id: 'grid', label: 'Grid' },
]

/** The compositor draws up to this many pictures. */
export const MAX_TILES = 4

/** How one source is cropped, kept when its place in the frame changes. */
export type Framing = Pick<Tile, 'crop' | 'zoom' | 'panX' | 'panY' | 'fit' | 'mirror'>

/** Everything about one orientation. Landscape and portrait each keep their own. */
export type Arrangement = {
  preset: Preset
  /** Sources that may show, most important first. A preset can have room for fewer. */
  order: string[]
  framing: Record<string, Framing>
  /** Places set by hand. Empty while the preset decides. */
  manual: Tile[] | null
  /** The one source shown full frame for now. The layout underneath is kept, and comes back as it was. */
  alone?: string
}

export const emptyArrangement = (): Arrangement => ({ preset: 'solo', order: [], framing: {}, manual: null })

/** Output pixels at 1080p. Only the proportions matter. */
export const frameSize = (portrait: boolean) => portrait ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 }

export const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }
export const isFull = ({ x, y, w, h }: Rect) => x < .001 && y < .001 && w > .998 && h > .998
export const capacity = (preset: Preset) => preset === 'solo' ? 1 : MAX_TILES
export const defaultFraming = (screen: boolean): Framing => ({ crop: FULL, zoom: 1, panX: .5, panY: .5, fit: screen, mirror: false })

/** Splits `rect` into equal parts with the gap the mockups use, 8 pixels at 1080p. */
function split(rect: Rect, count: number, across: boolean, portrait: boolean): Rect[] {
  const size = frameSize(portrait)
  const gap = 8 / (across ? size.w : size.h)
  const length = ((across ? rect.w : rect.h) - gap * (count - 1)) / count
  return Array.from({ length: count }, (_, index) => {
    const offset = index * (length + gap)
    return across ? { ...rect, x: rect.x + offset, w: length } : { ...rect, y: rect.y + offset, h: length }
  })
}

export function presetRects(preset: Preset, count: number, portrait: boolean): Rect[] {
  const shown = Math.min(count, capacity(preset))
  if (shown <= 0) return []
  if (shown === 1) return [FULL]
  if (preset === 'side') return split(FULL, shown, true, portrait)
  if (preset === 'stacked') return split(FULL, shown, false, portrait)
  if (preset === 'pip') {
    // A 214 px circle, 26 px from the corner of a frame 522 px tall.
    const size = frameSize(portrait)
    const unit = Math.min(size.w, size.h) / 522
    const [w, h, insetX, insetY] = [214 * unit / size.w, 214 * unit / size.h, 26 * unit / size.w, 26 * unit / size.h]
    const insets = Array.from({ length: shown - 1 }, (_, index) => portrait
      ? { x: 1 - insetX - w, y: 1 - insetY - h - index * (h + insetY / 2), w, h }
      : { x: 1 - insetX - w - index * (w + insetX / 2), y: 1 - insetY - h, w, h })
    return [FULL, ...insets]
  }
  if (preset === 'spotlight') {
    const size = frameSize(portrait)
    const gap = 8 / (portrait ? size.h : size.w)
    const main = portrait ? .62 : 45 / 70
    const rest = portrait ? { x: 0, y: main + gap, w: 1, h: 1 - main - gap } : { x: main + gap, y: 0, w: 1 - main - gap, h: 1 }
    return [portrait ? { ...FULL, h: main } : { ...FULL, w: main }, ...split(rest, shown - 1, portrait, portrait)]
  }
  if (shown === 2) return split(FULL, 2, !portrait, portrait)
  const [top, bottom] = split(FULL, 2, false, portrait)
  return [...split(top, 2, true, portrait), ...split(bottom, shown - 2, true, portrait)]
}

/** The layout itself, with nothing shown alone. Returns the same object when nothing was. */
export function whole(arrangement: Arrangement): Arrangement {
  if (!arrangement.alone) return arrangement
  const { alone: _, ...rest } = arrangement
  return rest
}

/** Shows one source full frame. Solo changes who it shows; every other layout waits underneath. */
export function cut(arrangement: Arrangement, id: string): Arrangement {
  if (arrangement.preset !== 'solo' || arrangement.manual) return { ...arrangement, alone: id }
  return arrangement.order[0] === id ? arrangement : promote(arrangement, id)
}

/** Changes the preset. Going to Solo keeps the source that is already on its own. */
export function withPreset(arrangement: Arrangement, preset: Preset): Arrangement {
  const { alone } = arrangement
  return { ...(preset === 'solo' && alone ? promote(arrangement, alone) : whole(arrangement)), preset, manual: null }
}

/** The pictures to draw right now. */
export function arrange(arrangement: Arrangement, portrait: boolean, isScreen: (id: string) => boolean): Tile[] {
  const { alone } = arrangement
  if (alone) return [{ source: alone, rect: FULL, ...(arrangement.framing[alone] ?? defaultFraming(isScreen(alone))), circle: false, border: false }]
  if (arrangement.manual) return arrangement.manual
  const rects = presetRects(arrangement.preset, arrangement.order.length, portrait)
  return rects.map((rect, index) => {
    const source = arrangement.order[index]
    const inset = arrangement.preset === 'pip' && index > 0
    // A screen never goes in a circle, where its corners would be lost.
    const circle = inset && !isScreen(source)
    return { source, rect, ...(arrangement.framing[source] ?? defaultFraming(isScreen(source))), circle, border: inset }
  })
}

/** Puts a newly added source into the frame. A lone source makes room for the second one. */
export function include(arrangement: Arrangement, id: string, portrait: boolean, isScreen: (id: string) => boolean,
  preferred: Preset = portrait ? 'stacked' : 'side'): Arrangement {
  if (arrangement.order.includes(id)) return arrangement
  const alone = arrangement.order.length === 1 && !arrangement.manual
  // A shared screen is the main picture, with people in front of it.
  const order = isScreen(id) ? [id, ...arrangement.order] : [...arrangement.order, id]
  const screen = order.some(isScreen)
  const preset = alone && arrangement.preset === 'solo' ? screen ? 'pip' : preferred : arrangement.preset
  const manual = arrangement.manual && arrangement.manual.length < MAX_TILES
    ? [...arrangement.manual, { source: id, rect: { x: .35, y: .35, w: .3, h: .3 }, ...defaultFraming(isScreen(id)), circle: false, border: false }]
    : arrangement.manual
  return { ...arrangement, order, preset, manual }
}

/** Include a screen and its approved region in the same scene update. */
export function includeArea(scene: Arrangement, id: string, portrait: boolean, screen: (id: string) => boolean, crop: Rect) {
  return reframe(include(scene, id, portrait, screen), id, { ...defaultFraming(true), crop }, true)
}

export function exclude(arrangement: Arrangement, id: string): Arrangement {
  const order = arrangement.order.filter(item => item !== id)
  const manual = arrangement.manual?.filter(tile => tile.source !== id) ?? null
  return { ...(arrangement.alone === id ? whole(arrangement) : arrangement), order, manual: manual?.length ? manual : null }
}

/** Shows a source the current preset has no room for by giving it the first place. */
export function promote(arrangement: Arrangement, id: string): Arrangement {
  return { ...whole(arrangement), order: [id, ...arrangement.order.filter(item => item !== id)], manual: null }
}

/** Every picture takes the next one's place, so two people trade seats. One shown alone gives way to the next. */
export function swap(arrangement: Arrangement): Arrangement {
  const { alone, order: all } = arrangement
  if (alone) return all.length ? { ...arrangement, alone: all[(all.indexOf(alone) + 1) % all.length] } : arrangement
  const turn = <T>(items: T[]) => items.length < 2 ? items : [...items.slice(1), items[0]]
  if (!arrangement.manual) {
    const shown = Math.min(arrangement.order.length, capacity(arrangement.preset))
    const order = shown < 2 ? turn(arrangement.order) : [...turn(arrangement.order.slice(0, shown)), ...arrangement.order.slice(shown)]
    return { ...arrangement, order }
  }
  const tiles = arrangement.manual
  return {
    ...arrangement, order: turn(arrangement.order),
    manual: tiles.map((tile, index) => {
      const next = tiles[(index + 1) % tiles.length]
      return { ...next, rect: tile.rect, circle: tile.circle, border: tile.border }
    }),
  }
}

/** Changes how one source is cropped, wherever it currently sits. */
export function reframe(arrangement: Arrangement, id: string, change: Partial<Framing>, screen: boolean): Arrangement {
  const framing = { ...arrangement.framing, [id]: { ...(arrangement.framing[id] ?? defaultFraming(screen)), ...change } }
  const manual = arrangement.manual?.map(tile => tile.source === id ? { ...tile, ...change } : tile) ?? null
  return { ...arrangement, framing, manual }
}

/** The turn after going `by` degrees further, clockwise when positive. */
export const turnBy = (turn: Turn | undefined, by: number) => (((turn ?? 0) + by + 360) % 360) as Turn

/** Where a region is once the picture under it has been turned clockwise by `degrees`. */
export function turnedRegion({ x, y, w, h }: Rect, degrees: Turn): Rect {
  if (degrees === 90) return { x: 1 - y - h, y: x, w: h, h: w }
  if (degrees === 180) return { x: 1 - x - w, y: 1 - y - h, w, h }
  if (degrees === 270) return { x: y, y: 1 - x - w, w: h, h: w }
  return { x, y, w, h }
}

/** Keeps the chosen region on the same part of a picture that was turned. */
export function turnFraming(arrangement: Arrangement, id: string, degrees: Turn): Arrangement {
  const framing = arrangement.framing[id]
  if (!framing || isFull(framing.crop)) return arrangement
  return reframe(arrangement, id, { crop: turnedRegion(framing.crop, degrees) }, false)
}

/** Forgets sources that are gone. Returns the same object when nothing changed. */
export function prune(arrangement: Arrangement, known: (id: string) => boolean): Arrangement {
  const { alone } = arrangement
  return arrangement.order.filter(id => !known(id)).reduce(exclude, alone && !known(alone) ? whole(arrangement) : arrangement)
}

const SMALLEST = .06
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

export type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se'

/** Moves or resizes from where the drag began. Circles stay round and nothing leaves the frame. */
export function drag(start: Rect, handle: Handle, dx: number, dy: number, portrait: boolean, round: boolean): Rect {
  if (handle === 'move') return { ...start, x: clamp(start.x + dx, 0, 1 - start.w), y: clamp(start.y + dy, 0, 1 - start.h) }
  const [left, top] = [handle.endsWith('w'), handle.startsWith('n')]
  const [right, bottom] = [start.x + start.w, start.y + start.h]
  const room = { w: left ? right : 1 - start.x, h: top ? bottom : 1 - start.y }
  let w = clamp(start.w + (left ? -dx : dx), SMALLEST, room.w)
  let h = clamp(start.h + (top ? -dy : dy), SMALLEST, room.h)
  if (round) {
    const size = frameSize(portrait)
    const most = Math.min(room.w * size.w, room.h * size.h)
    const side = clamp(Math.max(w * size.w, h * size.h), SMALLEST * Math.max(size.w, size.h), most)
    w = side / size.w
    h = side / size.h
  }
  return { x: left ? right - w : start.x, y: top ? bottom - h : start.y, w, h }
}

export type Guide = { axis: 'x' | 'y'; at: number }

/** Pulls a moved picture to the frame's edges and centre, the safe inset, and its neighbours. */
export function snap(rect: Rect, others: Rect[], portrait: boolean, reach = .012): { rect: Rect; guides: Guide[] } {
  const size = frameSize(portrait)
  const unit = Math.min(size.w, size.h) / 522
  const result = { ...rect }
  const guides: Guide[] = []
  for (const axis of ['x', 'y'] as const) {
    const length = axis === 'x' ? rect.w : rect.h
    const inset = 26 * unit / (axis === 'x' ? size.w : size.h)
    const lines = [0, inset, .5, 1 - inset, 1, ...others.flatMap(other => axis === 'x' ? [other.x, other.x + other.w] : [other.y, other.y + other.h])]
    let best: { move: number; at: number } | null = null
    for (const part of [0, length / 2, length]) {
      for (const at of lines) {
        const move = at - (rect[axis] + part)
        if (Math.abs(move) < reach && Math.abs(move) < Math.abs(best?.move ?? reach)) best = { move, at }
      }
    }
    if (!best) continue
    const value = rect[axis] + best.move
    if (value < -1e-9 || value + length > 1 + 1e-9) continue
    result[axis] = clamp(value, 0, 1 - length)
    guides.push({ axis, at: best.at })
  }
  return { rect: result, guides }
}

/** Makes a picture round around its own centre, or square again. */
export function rounded(tile: Tile, circle: boolean, portrait: boolean): Tile {
  if (!circle) return { ...tile, circle }
  const size = frameSize(portrait)
  const side = Math.min(tile.rect.w * size.w, tile.rect.h * size.h)
  const [w, h] = [side / size.w, side / size.h]
  return { ...tile, circle, rect: { x: tile.rect.x + (tile.rect.w - w) / 2, y: tile.rect.y + (tile.rect.h - h) / 2, w, h } }
}

/** Changes what is in front. Tiles are listed from the back. */
export function reorder(tiles: Tile[], id: string, forward: boolean): Tile[] {
  const index = tiles.findIndex(tile => tile.source === id)
  const target = index + (forward ? 1 : -1)
  if (index < 0 || target < 0 || target >= tiles.length) return tiles
  const next = [...tiles]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

/** Makes one picture the backdrop for everything else. */
export function expand(tiles: Tile[], id: string): Tile[] {
  const tile = tiles.find(item => item.source === id)
  return tile ? [{ ...tile, rect: FULL, circle: false, border: false }, ...tiles.filter(item => item !== tile)] : tiles
}

export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const LEAST = .02

/**
 * Moves one edge or corner of a region from where the drag began. `shape` is width over
 * height in the region's own units, and is kept when given.
 */
export function stretch(start: Rect, edge: Edge, dx: number, dy: number, shape: number | null): Rect {
  const [left, top] = [edge.includes('w'), edge.includes('n')]
  const [wide, tall] = [left || edge.includes('e'), top || edge.includes('s')]
  const [right, bottom] = [start.x + start.w, start.y + start.h]
  const room = { w: left ? right : 1 - start.x, h: top ? bottom : 1 - start.y }
  let w = wide ? clamp(start.w + (left ? -dx : dx), LEAST, room.w) : start.w
  let h = tall ? clamp(start.h + (top ? -dy : dy), LEAST, room.h) : start.h
  if (shape) {
    // The edge that was pulled decides, and a corner follows whichever way it went further.
    if (!wide || (tall && h * shape > w)) w = h * shape
    const limit = Math.min(room.w, room.h * shape)
    w = clamp(w, Math.min(LEAST * Math.max(1, shape), limit), limit)
    h = w / shape
  }
  return { x: left ? right - w : start.x, y: top ? bottom - h : start.y, w, h }
}

/** The largest region of a shape around the same middle that covers no more than `rect` did. */
export function shaped(rect: Rect, shape: number): Rect {
  const w = Math.min(rect.w, rect.h * shape)
  const h = w / shape
  return { x: clamp(rect.x + (rect.w - w) / 2, 0, 1 - w), y: clamp(rect.y + (rect.h - h) / 2, 0, 1 - h), w, h }
}

/** Normalize both ends against the actual image, including drags beyond the edge. */
export function drawRegion(x: number, y: number, endX: number, endY: number, ratio: number | null): Rect {
  const west = endX < x
  const north = endY < y
  const origin = (value: number, reverse: boolean) => clamp(value, reverse ? LEAST : 0, reverse ? 1 : 1 - LEAST)
  const start = { x: origin(x, west), y: origin(y, north), w: 0, h: 0 }
  const edge: Edge = north ? west ? 'nw' : 'ne' : west ? 'sw' : 'se'
  return stretch(start, edge, endX - start.x, endY - start.y, ratio)
}

/**
 * What a tile actually shows of its source. `seen` is the share of the cropped source on
 * each axis, so anything below 1 is room for Horizontal and Vertical to move across, and
 * `drawn` is how large the picture itself is as a share of the whole frame, which is smaller
 * than the tile when Fit leaves bars beside it. This mirrors `geometry` in the compositor.
 */
export function framingSlack(tile: Pick<Tile, 'rect' | 'crop' | 'zoom' | 'fit'>, source: { width: number; height: number }, portrait: boolean) {
  const size = frameSize(portrait)
  const [sw, sh] = [tile.crop.w * source.width, tile.crop.h * source.height]
  const [w, h] = [tile.rect.w * size.w, tile.rect.h * size.h]
  if (!(sw > 0 && sh > 0 && w > 0 && h > 0)) return { seenX: 1, seenY: 1, drawnW: tile.rect.w, drawnH: tile.rect.h }
  const aspect = w / h
  const wide = sw / sh > aspect
  let [cw, ch] = [sw, sh]
  let [drawnW, drawnH] = [tile.rect.w, tile.rect.h]
  if (tile.fit) {
    // Fit keeps the whole source and leaves the rest of the tile empty.
    if (wide) drawnH = w * sh / sw / size.h
    else drawnW = h * sw / sh / size.w
  } else if (wide) {
    cw = sh * aspect
  } else {
    ch = sw / aspect
  }
  cw /= tile.zoom
  ch /= tile.zoom
  return { seenX: Math.min(1, cw / sw), seenY: Math.min(1, ch / sh), drawnW, drawnH }
}

export type Slack = ReturnType<typeof framingSlack>

const STILL = .999
/** True when any of the source is out of sight, so there is something to move. */
export const canPan = (slack: Slack) => slack.seenX < STILL || slack.seenY < STILL

/**
 * Moves the picture inside its tile. `dx` and `dy` are shares of the whole frame, and the
 * picture follows the pointer: drag right and the picture goes right, showing more of its
 * left. A drag across the whole picture moves everything there is to move.
 */
export function panBy(from: Pick<Tile, 'panX' | 'panY'>, slack: Slack, dx: number, dy: number) {
  const move = (seen: number, span: number, d: number) => span <= 0 || seen >= STILL ? 0 : -(d / span) * seen / (1 - seen)
  return {
    panX: clamp(from.panX + move(slack.seenX, slack.drawnW, dx), 0, 1),
    panY: clamp(from.panY + move(slack.seenY, slack.drawnH, dy), 0, 1),
  }
}
