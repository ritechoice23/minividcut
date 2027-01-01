import { readTrack, type Track, type Point } from './edit-vision.ts'
import { ranges, type Numeric } from './edit-ranges.ts'
import { parseKeys, splitOldKeys, valueAt, type Keys } from './edit-keys.ts'
import { parseMoves, type Moves } from './edit-moves.ts'
import { parsePath, type Path } from './edit-path.ts'
import { GRAPHICS, parseParts, type PartColors } from './edit-graphics.ts'
import { TITLE_LOOKS } from './edit-title-styles.ts'
import { isOwnFont } from './styles/font-names.ts'
import { readGrade, type Grade } from './grade/grade.ts'
import { filters } from './edit-filters.ts'
import { parseLevels, type Level } from './edit-levels.ts'
import { parseSpeeds, type Speed } from './edit-time.ts'
import { CAPTION_ALIGNS, CAPTION_BOXES, CAPTION_CASES, CAPTION_EMPHASIS, CAPTION_FITS, CAPTION_GROWS, CAPTION_MOTIONS, CAPTION_SPLITS, captionStyles } from './edit-caption-look.ts'

export { filters }
export const titles: string[] = TITLE_LOOKS.map(look => look.name)
export const captions = [...captionStyles, 'Off']
export const stickers = ['Alpine stamp', 'Location', 'Explore', 'Compass', 'Sunshine', 'Flight', 'Camera', 'Arrow']
export const symbols = ['⛰', '📍', 'Explore!', '🧭', '☀️', '✈️', '📷', '↗']
export { ranges, type Numeric } from './edit-ranges.ts'
export { bezierEase, CURVE_PRESETS, parseCurve, type Curve } from './edit-ease.ts'
/** Where an item is and how it shows, at one moment of it. */
export type Pose = { at: number; x: number; y: number; scale: number; rotation: number; opacity: number }
/** Take out a colour (usually a green or blue screen) so what is beneath shows through. */
export type Chroma = { color: string; tolerance: number; softness: number }
/**
 * Shows only the person, with something else behind them: `below` is whatever the tracks under this
 * one show, `blur` is the picture's own background out of focus, `own` is that background as it is,
 * for colors of its own and for things that stand between it and the person, and a color fills it.
 * `edge` moves the outline in (above 0) or out, `soft` is how gradual it is, and `repair` takes the
 * old background out of hair and edges.
 */
export type Behind = { with: string; edge: number; soft: number; repair?: number }
export const BEHIND: Behind = { with: 'below', edge: 0, soft: 50 }
const isBehind = (value: unknown): value is Behind => {
  const { with: what, edge, soft, repair } = (value ?? {}) as Record<string, unknown>
  return typeof what === 'string' && /^(below|blur|own|#[0-9a-f]{6})$/i.test(what) && (repair === undefined || (finite(repair) && repair >= 0 && repair <= 100)) && finite(edge) && edge >= -100 && edge <= 100 && finite(soft) && soft >= 0 && soft <= 100
}
export const MASK_SHAPES = ['rectangle', 'ellipse', 'diamond', 'heart', 'star', 'split', 'bars', 'text'] as const
export type MaskShape = (typeof MASK_SHAPES)[number]
/** Shows only part of a picture. x and y move the mask, size is a percent of the frame. */
export type Mask = { shape: MaskShape; x: number; y: number; size: number; rotation: number; feather: number; invert: boolean; text?: string }
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/**
 * Moves, turns and grows with another item. The numbers are where that one was when it began to be followed.
 * `fade` also takes its opacity, as the parts of a group do.
 */
export type Follow = { item: string; x: number; y: number; scale: number; rotation: number; fade?: boolean }
const ITEM_ID = /^[a-zA-Z0-9_-]{1,64}$/
function parseFollow(value: unknown): Follow | undefined {
  const { item, x, y, scale, rotation, fade } = (value ?? {}) as Record<string, unknown>
  if (typeof item !== 'string' || !ITEM_ID.test(item) || ![x, y, scale, rotation].every(finite) || (scale as number) <= 0 || (fade !== undefined && typeof fade !== 'boolean')) return undefined
  return { item, x: x as number, y: y as number, scale: scale as number, rotation: rotation as number, ...(fade ? { fade } : {}) }
}
export type Props = Partial<Record<Numeric, number>> & {
  filter?: string
  title?: string
  caption?: string
  captionFont?: string
  captionWeight?: string
  captionItalic?: boolean
  /** Capitals, lowercase or as written. The transcript itself never changes. */
  captionCase?: string
  captionEmphasis?: string
  captionMotion?: string
  captionBoxShape?: string
  captionAlign?: string
  captionFit?: string
  captionSplit?: string
  captionGrow?: string
  captionColor?: string
  captionAccent?: string
  captionOutlineColor?: string
  captionShadowColor?: string
  captionBoxColor?: string
  sticker?: string
  badgeOrigin?:string
  color?: string
  font?: string
  weight?: string
  align?: string
  italic?: boolean
  outlineColor?: string
  boxColor?: string
  fit?: boolean
  muted?: boolean
  /** Plays the picture and its sound backwards. */
  reverse?: boolean
  /** Holds one frame (the clip's first) for the whole item. */
  freeze?: boolean
  duck?: boolean
  enhance?: boolean
  /** The voice is made even, clear and close, as in a studio. Heard in the export. */
  studio?: boolean
  /** Keyframes, for each property on its own. */
  keys?: Keys
  /** How it arrives, leaves, and moves while it is on screen. */
  moves?: Moves
  /** A curved way through the frame, in place of its position. */
  path?: Path
  follow?: Follow
  /** The item this one was cut from, so that what follows that one goes on following. */
  partOf?: string
  /** The volume at chosen moments of the item, on top of `gain`. */
  levels?: Level[]
  /** The speed at chosen moments of the item, used in place of `rate`. */
  speeds?: Speed[]
  easing?: string
  direction?: string
  animation?: string
  blend?: string
  /** How strongly each look effect shows, 0 to 100, where it differs from `intensity`. */
  fx?: Record<string, number>
  surface?: Track
  repair?: { x:number; y:number; size:number; track?:Track; donor?:Point }
  chroma?: Chroma
  behind?: Behind
  /** Color grading of the picture, or of the person when the background is a layer of its own. */
  grade?: Grade
  /** The same for what is behind the person. */
  roomGrade?: Grade
  /** Stands between the person and the room of the picture below it, and moves with that picture. */
  tuck?: boolean
  mask?: Mask
  /** The colors of a graphic's parts, where they differ from how it was drawn. */
  parts?: PartColors
  /** Look effects kept on the item but switched off. */
  fxOff?: string[]
}
export const FONTS = ['Arial', 'Georgia', 'Open Sans', 'Consolas', 'Impact', 'Segoe UI', 'Verdana', 'Trebuchet MS', 'Courier New', 'Bahnschrift', 'Tahoma', 'Calibri', 'Candara', 'Franklin Gothic Medium', 'Times New Roman', 'Cambria', 'Constantia', 'Palatino Linotype', 'Comic Sans MS', 'Segoe Print', 'Segoe Script', 'Ink Free']
export const WEIGHTS = ['Light', 'Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Black']
/** The same, as a font knows them. */
export const WEIGHT_OF: Record<string, number> = { Light: 300, Regular: 400, Medium: 500, SemiBold: 600, Bold: 700, ExtraBold: 800, Black: 900 }
export const ALIGNS = ['Left', 'Center', 'Right']
const choices = {
  filter: Object.keys(filters),
  title: titles,
  caption: captions,
  captionFont: FONTS,
  captionWeight: WEIGHTS,
  captionCase: [...CAPTION_CASES],
  captionEmphasis: [...CAPTION_EMPHASIS],
  captionMotion: [...CAPTION_MOTIONS],
  captionBoxShape: [...CAPTION_BOXES],
  captionAlign: [...CAPTION_ALIGNS],
  captionFit: [...CAPTION_FITS],
  captionSplit: [...CAPTION_SPLITS],
  captionGrow: [...CAPTION_GROWS],
  sticker: [...stickers,'Badge',...GRAPHICS.map(graphic => graphic.name)],
  badgeOrigin:['assistant','manual'],
  font: FONTS,
  weight: WEIGHTS,
  align: ALIGNS,
  easing: ['Linear', 'Smooth', 'Hold'],
  direction: ['Left', 'Right', 'Up', 'Down'],
  animation: ['None', 'Fade', 'Pop', 'Rise'],
  blend: ['source-over', 'screen', 'multiply', 'overlay'],
}
const COLORS = ['color', 'outlineColor', 'boxColor', 'captionColor', 'captionAccent', 'captionOutlineColor', 'captionShadowColor', 'captionBoxColor']
export function properties(raw: unknown): Props {
  if (!raw || typeof raw !== 'object') throw Error('Invalid item properties')
  const out: Props = {}
  let still: Props = {}
  for (const [k, v] of Object.entries(raw)) {
    // Edits saved before these were removed carried them. They never did anything, so they are dropped.
    if (k === 'blur' || k === 'duration') continue
    if (Object.hasOwn(ranges, k)) {
      const [min, max] = ranges[k as Numeric]
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw Error('Invalid item value')
      out[k as Numeric] = v
    } else if (Object.hasOwn(choices, k) && typeof v === 'string' && ((choices[k as keyof typeof choices] as readonly string[]).includes(v) || ((k === 'font' || k === 'captionFont') && isOwnFont(v)))) {
      out[k as keyof typeof choices] = v
    } else if (k === 'surface') {
      out.surface=readTrack(v,4)
    } else if (k === 'repair' && v && typeof v === 'object') {
      const {x,y,size}=v as Record<string,unknown>
      if (!finite(x)||!finite(y)||!finite(size)||x<0||x>100||y<0||y>100||size<2||size>30) throw Error('Invalid patch')
      const {track,donor}=v as Record<string,unknown>
      out.repair={x,y,size}
      if(track)out.repair.track=readTrack(track,1)
      if(donor)out.repair.donor=readTrack([{at:0,points:[donor]}],1)[0].points[0]
    } else if (k === 'chroma' && v && typeof v === 'object') {
      const { color, tolerance, softness } = v as Record<string, unknown>
      if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color) || !finite(tolerance) || tolerance < 0 || tolerance > 100 || !finite(softness) || softness < 0 || softness > 100) throw Error('Invalid item value')
      out.chroma = { color, tolerance, softness }
    } else if (k === 'parts') {
      const parts = parseParts(v)
      if (!parts) throw Error('Invalid item value')
      if (Object.keys(parts).length) out.parts = parts
    } else if (k === 'grade' || k === 'roomGrade') {
      const grade = readGrade(v)
      if (grade) out[k] = grade
    } else if (k === 'behind') {
      if (!isBehind(v)) throw Error('Invalid item value')
      out.behind = { with: v.with.toLowerCase(), edge: v.edge, soft: v.soft, ...(v.repair ? { repair: v.repair } : {}) }
    } else if (k === 'mask' && v && typeof v === 'object') {
      const m = v as Record<string, unknown>
      if (!MASK_SHAPES.includes(m.shape as MaskShape) || !finite(m.x) || !finite(m.y) || !finite(m.size) || !finite(m.rotation) || !finite(m.feather)
        || m.x < -100 || m.x > 100 || m.y < -100 || m.y > 100 || m.size < 5 || m.size > 200 || m.rotation < -180 || m.rotation > 180 || m.feather < 0 || m.feather > 100 || typeof m.invert !== 'boolean') throw Error('Invalid item value')
      out.mask = { shape: m.shape as MaskShape, x: m.x, y: m.y, size: m.size, rotation: m.rotation, feather: m.feather, invert: m.invert, ...(typeof m.text === 'string' && m.text.trim() ? { text: m.text.slice(0, 40) } : {}) }
    } else if (k === 'fx' && v && typeof v === 'object' && !Array.isArray(v)) {
      const entries = Object.entries(v as Record<string, unknown>)
      if (entries.length > 80 || entries.some(([name, amount]) => !/^[a-z-]{1,24}$/.test(name) || typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 100)) throw Error('Invalid item value')
      out.fx = Object.fromEntries(entries) as Record<string, number>
    } else if (k === 'fxOff' && Array.isArray(v) && v.length <= 80 && v.every(name => typeof name === 'string' && /^[a-z-]{1,24}$/.test(name))) {
      out.fxOff = [...new Set(v as string[])]
    } else if (COLORS.includes(k) && typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) out[k as 'color'] = v
    else if ((k === 'muted' || k === 'duck' || k === 'enhance' || k === 'fit' || k === 'reverse' || k === 'freeze' || k === 'italic' || k === 'captionItalic' || k === 'tuck' || k === 'studio') && typeof v === 'boolean') out[k] = v
    else if (k === 'keys') {
      const keys = parseKeys(v)
      if (!keys) throw Error('Invalid keyframe')
      if (Object.keys(keys).length) out.keys = keys
    } else if (k === 'motion' && Array.isArray(v)) {
      // Edits from before each property had keyframes of its own.
      const old = splitOldKeys(v)
      if (!old) throw Error('Invalid keyframe')
      still = old.still
      if (Object.keys(old.keys).length) out.keys = old.keys
    } else if (k === 'moves') {
      const moves = parseMoves(v)
      if (!moves) throw Error('Invalid move')
      if (Object.keys(moves).length) out.moves = moves
    } else if (k === 'path') {
      const path = parsePath(v)
      if (!path) throw Error('Invalid path')
      out.path = path
    } else if (k === 'follow') {
      const follow = parseFollow(v)
      if (!follow) throw Error('Invalid item to follow')
      out.follow = follow
    } else if (k === 'partOf' && typeof v === 'string' && ITEM_ID.test(v)) {
      out.partOf = v
    } else if (k === 'levels') {
      const levels = parseLevels(v)
      if (!levels) throw Error('Invalid volume point')
      if (levels.length) out.levels = levels
    } else if (k === 'speeds') {
      const speeds = parseSpeeds(v)
      if (!speeds) throw Error('Invalid speed point')
      if (speeds.length) out.speeds = speeds
    } else throw Error('Unknown property')
  }
  return Object.assign(out, still)
}
/** The CSS filter for a picture's look, warmth, contrast, saturation and brightness. */
export function colorFilter(p: Props) {
  const look = p.filter ? filters[p.filter] : ''
  return [
    look,
    p.warmth ? 'sepia(' + Math.abs(p.warmth) / 150 + ') hue-rotate(' + (p.warmth < 0 ? 165 : 0) + 'deg)' : '',
    'contrast(' +
      (1 + (p.contrast ?? 0) / 100) +
      ') saturate(' +
      (1 + (p.saturation ?? 0) / 100) +
      ') brightness(' +
      (1 + (p.brightness ?? 0) / 100) +
      ')',
  ]
    .filter(Boolean)
    .join(' ')
}
/** Where its settings and keyframes put an item at a moment of it, before any move, path or item it follows. */
export function position(p: Props, at: number): Pose {
  const { x = 0, y = 0, rotation = 0, scale = 100, opacity = 100 } = p
  const pose = { x, y, rotation, scale, opacity, at }
  for (const name of ['x', 'y', 'rotation', 'scale', 'opacity'] as const) {
    const keys = p.keys?.[name]
    if (keys?.length) pose[name] = valueAt(keys, at, p.easing) as number
  }
  return pose
}
