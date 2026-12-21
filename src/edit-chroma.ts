// Colour keying: makes the pixels near a chosen colour see-through.

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/**
 * Where a colour sits on the red-green plane once its brightness is taken out, so a shadow
 * on a green screen is still the same green. A near-black pixel has no real colour: it counts as neutral.
 */
const chroma = (r: number, g: number, b: number): [number, number] => {
  const sum = r + g + b
  return sum < 24 ? [1 / 3, 1 / 3] : [r / sum, g / sum]
}
const smooth = (edge0: number, edge1: number, x: number) => {
  if (edge1 <= edge0) return x < edge0 ? 0 : 1
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/**
 * Sets the alpha of every pixel by how far its colour is from the key. `tolerance` (0 to 100) is how
 * much counts as the key colour; `softness` (0 to 100) is how wide the fade to solid is beyond that.
 * RGBA data is changed in place.
 */
export function keyPixels(data: Uint8ClampedArray, key: readonly [number, number, number], tolerance: number, softness: number) {
  const [kr, kg] = chroma(key[0], key[1], key[2])
  // Distances on that plane run from 0 to about 1.
  const inner = (tolerance / 100) * 0.45
  const outer = inner + (softness / 100) * 0.35 + 0.005
  for (let i = 0; i < data.length; i += 4) {
    const [cr, cg] = chroma(data[i], data[i + 1], data[i + 2])
    const distance = Math.hypot(cr - kr, cg - kg)
    const alpha = smooth(inner, outer, distance)
    if (alpha < 1) data[i + 3] = Math.round(data[i + 3] * alpha)
  }
  return data
}
