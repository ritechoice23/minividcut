// The picture side of a style: colors for the person and for the room behind them, the look that
// faces are matched to, a closer picture on every other cut, and layers that fill the frame.

import { readMaster, type Master } from '../edit-master.ts'
import { readGrade, type Grade } from '../grade/grade.ts'
import { readMeasured, type Measured } from '../grade/match.ts'
import { properties, type Behind, type Props } from '../edit-properties.ts'
import type { Paint } from '../edit-doc.ts'

/** Every other shot is shown `to` percent large, held around a point, and all of them drift closer by `push` percent. */
export type Zoom = { to: number; x: number; y: number; push: number }
/** How the music sits: its volume in dB, how far it dips under speech, and whether its own ending falls on the end. */
export type Music = { gain: number; dip: number; ending?: boolean }
export const ADJUST = ['warmth', 'contrast', 'saturation', 'brightness'] as const
export type Adjust = Partial<Record<(typeof ADJUST)[number], number>>
export type Look = {
  grade?: Grade
  roomGrade?: Grade
  behind?: Behind
  /** What faces and rooms measure in the approved look of this style. */
  match?: Measured
  zoom?: Zoom
  /** Plain color settings, which lie over the grade. */
  adjust?: Adjust
  /** A film grain, in percent. */
  grain?: number
  /** Voices are treated as in a studio. */
  voice?: boolean
  music?: Music
  /** How the whole mix is finished. */
  master?: Master
}
export const LOOK_KEYS = ['grade', 'roomGrade', 'behind', 'match', 'zoom', 'adjust', 'grain', 'voice', 'music', 'master'] as const

const between = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= least && value <= most
export function readLook(raw: Record<string, unknown>, left: (key: (typeof LOOK_KEYS)[number]) => void): Look {
  const look: Look = {}
  const of = (key: 'grade' | 'roomGrade') => { if (raw[key] === undefined) return; const grade = readGrade(raw[key], () => left(key)); if (grade) look[key] = grade }
  of('grade'); of('roomGrade')
  if (raw.behind !== undefined) try { look.behind = properties({ behind: raw.behind }).behind } catch { left('behind') }
  if (raw.match !== undefined) { const match = readMeasured(raw.match); if (match) look.match = match; else left('match') }
  if (raw.zoom !== undefined) {
    const { to, x, y, push } = (raw.zoom ?? {}) as Record<string, unknown>
    if (between(to, 100, 200) && between(x, 0, 100) && between(y, 0, 100) && between(push, 0, 15)) look.zoom = { to, x, y, push }; else left('zoom')
  }
  if (raw.adjust !== undefined) try { const read = properties(raw.adjust); const adjust = Object.fromEntries(ADJUST.flatMap(key => read[key] === undefined ? [] : [[key, read[key]]])); if (Object.keys(adjust).length) look.adjust = adjust } catch { left('adjust') }
  if (raw.grain !== undefined) { if (between(raw.grain, 0, 100)) look.grain = raw.grain; else left('grain') }
  if (typeof raw.voice === 'boolean') look.voice = raw.voice
  if (raw.master !== undefined) { const master = readMaster(raw.master); if (master) look.master = master; else left('master') }
  if (raw.music !== undefined) {
    const { gain, dip, ending } = (raw.music ?? {}) as Record<string, unknown>
    if (between(gain, -60, 12) && between(dip, -40, 0)) look.music = { gain, dip, ...(ending === true ? { ending: true } : {}) }; else left('music')
  }
  return look
}

/** The place and size of shot number `at`. The point the zoom holds on to stays where it is in the picture. */
export function zoomed(zoom: Zoom, at: number): Pick<Props, 'scale' | 'x' | 'y'> {
  const by = at % 2 ? zoom.to / 100 : 1, round = (value: number) => Math.round(value * 100) / 100 || 0
  return by === 1 ? { scale: undefined, x: undefined, y: undefined } : { scale: zoom.to, x: round((1 - by) * (zoom.x - 50)), y: round((1 - by) * (zoom.y - 50)) }
}

/** A color that grows stronger towards one side of the frame, so that words on it can be read. */
export type Shade = { color: string; opacity: number; from: 'bottom' | 'top' | 'left' | 'right' | 'all'; size: number }
export function readShade(raw: Record<string, unknown>): Shade | undefined {
  const { color, opacity, from, size } = raw
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) && between(opacity, 1, 100) && ['bottom', 'top', 'left', 'right', 'all'].includes(from as string) && between(size, 5, 100)
    ? { color: color.toLowerCase(), opacity, from: from as Shade['from'], size } : undefined
}
/** The shape that draws a shade. Shapes are measured by the width of the frame, `tall` is its height against that. */
export function shadeShape({ color, opacity, from, size }: Shade, tall: number): { width: number; height: number; fill: Paint; x: number; y: number } {
  if (from === 'all') return { width: 101, height: Math.min(200, 101 * tall), x: 0, y: 0, fill: { kind: 'gradient', from: color, to: color, angle: 90, fromOpacity: opacity, toOpacity: opacity } }
  const upright = from === 'bottom' || from === 'top', far = (100 - size) / 2
  return {
    width: upright ? 101 : size, height: Math.min(200, (upright ? size : 101) * tall),
    x: from === 'left' ? -far : from === 'right' ? far : 0, y: from === 'top' ? -far : from === 'bottom' ? far : 0,
    fill: { kind: 'gradient', from: color, to: color, angle: { bottom: 90, top: -90, right: 0, left: 180 }[from], fromOpacity: 0, toOpacity: opacity },
  }
}
