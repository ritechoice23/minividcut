// What small samples of a clip say about its picture: how light it is, how warm, and whether
// anything can be seen or moves at all.

import { analyzeShots, FRAME } from '../edit-analysis.ts'

/** Levels go from 0 to 255; warmth is red against blue. `black` and `white` are the darkest and lightest parts, leaving out stray pixels. */
export type Colour = { brightness: number; warmth: number; saturation: number; black?: number; white?: number; crushed?: number; blown?: number; still?: boolean }

export function measurePicture(bytes: Uint8Array, seconds: number): Colour {
  const { brightness, warmth, saturation } = analyzeShots(bytes, seconds)
  const levels = new Uint32Array(256)
  for (let at = 0; at < bytes.length; at += 3) levels[Math.round((bytes[at] + bytes[at + 1] + bytes[at + 2]) / 3)]++
  const pixels = bytes.length / 3
  const level = (part: number) => { let left = pixels * part; for (let at = 0; at < 256; at++) { left -= levels[at]; if (left <= 0) return at } return 255 }
  const share = (from: number, to: number) => levels.subarray(from, to + 1).reduce((sum, count) => sum + count, 0) / pixels
  let moved = 0
  for (let at = FRAME; at < bytes.length; at++) moved = Math.max(moved, Math.abs(bytes[at] - bytes[at - FRAME]))
  return { brightness, warmth, saturation, black: level(0.02), white: level(0.98), crushed: share(0, 4), blown: share(251, 255), still: moved <= 2 }
}

/** One line of numbers for the assistant. */
export const writeColour = (id: string, colour: Colour) => {
  const { brightness, warmth, saturation, black, white, crushed = 0, blown = 0 } = colour
  return `${id} brightness ${Math.round(brightness)}, warmth ${Math.round(warmth)}, colour ${Math.round(saturation)}`
    + (black === undefined ? '' : `, darkest ${black}, lightest ${white}`)
    + (crushed > 0.05 ? `, ${Math.round(crushed * 100)}% pure black` : '') + (blown > 0.03 ? `, ${Math.round(blown * 100)}% blown out` : '')
}
