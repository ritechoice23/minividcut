// Every shape that can be drawn, as an outline in a box from -50 to 50 both ways. The renderer and
// the tiles in the library fill the same outline, so a tile cannot promise a different shape.

const families = {
  Basic: [
    ['rectangle', 'Rectangle'], ['pill', 'Pill'], ['ellipse', 'Ellipse'], ['triangle', 'Triangle'], ['corner-triangle', 'Corner triangle'], ['diamond', 'Diamond'],
    ['parallelogram', 'Slanted box'], ['trapezoid', 'Trapezoid'], ['polygon', 'Polygon'], ['semicircle', 'Half circle'], ['quarter', 'Quarter circle'], ['arch', 'Arch'],
  ],
  'Lines and arrows': [
    ['line', 'Line'], ['dashes', 'Dashed line'], ['wave-line', 'Wavy line'], ['arrow', 'Arrow'], ['double-arrow', 'Two-way arrow'], ['block-arrow', 'Arrow box'], ['bent-arrow', 'Bent arrow'],
    ['chevron', 'Chevron'], ['fast-forward', 'Double chevron'], ['brackets', 'Brackets'], ['underline', 'Brush underline'],
  ],
  'Speech and labels': [
    ['speech', 'Speech bubble'], ['round-speech', 'Round bubble'], ['thought', 'Thought bubble'], ['shout', 'Shout'], ['ribbon', 'Ribbon'], ['tag', 'Price tag'], ['ticket', 'Ticket'], ['bookmark', 'Bookmark'], ['banner', 'Banner'],
  ],
  Frames: [
    ['ring', 'Ring'], ['frame', 'Frame'], ['round-frame', 'Rounded frame'], ['focus', 'Focus corners'], ['circle-gap', 'Open ring'],
  ],
  Symbols: [
    ['star', 'Star'], ['burst', 'Burst'], ['seal', 'Seal'], ['heart', 'Heart'], ['tick', 'Tick'], ['cross', 'Cross'], ['plus', 'Plus'], ['minus', 'Minus'], ['play', 'Play'], ['pause', 'Pause'], ['bolt', 'Lightning'],
    ['pin', 'Map pin'], ['shield', 'Shield'], ['crown', 'Crown'], ['gear', 'Gear'], ['bell', 'Bell'], ['home', 'House'],
  ],
  Nature: [
    ['cloud', 'Cloud'], ['drop', 'Drop'], ['moon', 'Moon'], ['sun', 'Sun'], ['flower', 'Flower'], ['leaf', 'Leaf'], ['flame', 'Flame'], ['mountain', 'Mountains'], ['wave', 'Wave'], ['blob', 'Blob'], ['splash', 'Splash'],
  ],
} as const
export type ShapeFamily = keyof typeof families
export type ShapeKind = (typeof families)[ShapeFamily][number][0]
export const SHAPES: readonly { kind: ShapeKind; label: string; family: ShapeFamily }[] =
  (Object.keys(families) as ShapeFamily[]).flatMap(family => families[family].map(([kind, label]) => ({ kind, label, family })))

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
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

const n = (value: number) => +value.toFixed(3)
const poly = (points: readonly (readonly [number, number])[]) => points.map(([x, y], at) => `${at ? 'L' : 'M'}${n(x)} ${n(y)}`).join('') + 'Z'
const box = (x: number, y: number, w: number, h: number) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]])
/** The same box walked the other way round, which leaves a hole where it lies inside another outline. */
const hole = (x: number, y: number, w: number, h: number) => poly([[x, y], [x, y + h], [x + w, y + h], [x + w, y]])
const K = 0.5523
const oval = (x: number, y: number, rx: number, ry = rx, back = false) => {
  const s = back ? -1 : 1
  return `M${n(x)} ${n(y - ry)}C${n(x + s * K * rx)} ${n(y - ry)} ${n(x + s * rx)} ${n(y - K * ry)} ${n(x + s * rx)} ${n(y)}C${n(x + s * rx)} ${n(y + K * ry)} ${n(x + s * K * rx)} ${n(y + ry)} ${n(x)} ${n(y + ry)}` +
    `C${n(x - s * K * rx)} ${n(y + ry)} ${n(x - s * rx)} ${n(y + K * ry)} ${n(x - s * rx)} ${n(y)}C${n(x - s * rx)} ${n(y - K * ry)} ${n(x - s * K * rx)} ${n(y - ry)} ${n(x)} ${n(y - ry)}Z`
}
const round = (x: number, y: number, w: number, h: number, rx: number, ry = rx, back = false) => {
  const r = x + w, b = y + h, i = 1 - K
  return back
    ? `M${n(x + rx)} ${y}C${n(x + i * rx)} ${y} ${x} ${n(y + i * ry)} ${x} ${n(y + ry)}L${x} ${n(b - ry)}C${x} ${n(b - i * ry)} ${n(x + i * rx)} ${b} ${n(x + rx)} ${b}L${n(r - rx)} ${b}C${n(r - i * rx)} ${b} ${r} ${n(b - i * ry)} ${r} ${n(b - ry)}L${r} ${n(y + ry)}C${r} ${n(y + i * ry)} ${n(r - i * rx)} ${y} ${n(r - rx)} ${y}Z`
    : `M${n(x + rx)} ${y}L${n(r - rx)} ${y}C${n(r - i * rx)} ${y} ${r} ${n(y + i * ry)} ${r} ${n(y + ry)}L${r} ${n(b - ry)}C${r} ${n(b - i * ry)} ${n(r - i * rx)} ${b} ${n(r - rx)} ${b}L${n(x + rx)} ${b}C${n(x + i * rx)} ${b} ${x} ${n(b - i * ry)} ${x} ${n(b - ry)}L${x} ${n(y + ry)}C${x} ${n(y + i * ry)} ${n(x + i * rx)} ${y} ${n(x + rx)} ${y}Z`
}
const spikes = (count: number, inner: number, outer = 50) => poly(Array.from({ length: count * 2 }, (_, at) => {
  const angle = -Math.PI / 2 + at * Math.PI / count, r = at % 2 ? inner : outer
  return [Math.cos(angle) * r, Math.sin(angle) * r] as const
}))
/** A closed smooth line through points around a circle, for soft edges. */
const petals = (count: number, inner: number, outer = 50, phase = 0) => {
  const at = (index: number, r: number) => { const angle = phase - Math.PI / 2 + index * Math.PI / count; return `${n(Math.cos(angle) * r)} ${n(Math.sin(angle) * r)}` }
  return `M${at(-1, inner)}` + Array.from({ length: count }, (_, index) => `C${at(index * 2 - 0.75, outer * 1.16)} ${at(index * 2 + 0.75, outer * 1.16)} ${at(index * 2 + 1, inner)}`).join('') + 'Z'
}
const wavy = (thick: number, high: number) => {
  const xs = [-50, -25, 0, 25]
  return `M-50 ${-thick}` + xs.map((x, at) => `Q${x + 12.5} ${(at % 2 ? high : -high) - thick} ${x + 25} ${-thick}`).join('') + `L50 ${thick}` + [...xs].reverse().map((x, at) => `Q${x + 12.5} ${(at % 2 ? -high : high) + thick} ${x} ${thick}`).join('') + 'Z'
}
const outlines: Record<Exclude<ShapeKind, 'rectangle' | 'pill' | 'ellipse' | 'polygon' | 'star' | 'round-frame' | 'frame' | 'ring'>, string> = {
  triangle: poly([[0, -50], [50, 50], [-50, 50]]),
  'corner-triangle': poly([[-50, -50], [50, 50], [-50, 50]]),
  diamond: poly([[0, -50], [50, 0], [0, 50], [-50, 0]]),
  parallelogram: poly([[-28, -50], [50, -50], [28, 50], [-50, 50]]),
  trapezoid: poly([[-28, -50], [28, -50], [50, 50], [-50, 50]]),
  semicircle: 'M-50 50C-50 -83 50 -83 50 50Z',
  quarter: 'M-50 50L-50 -50C5.23 -50 50 -5.23 50 50Z',
  arch: 'M-50 50L-50 0C-50 -27.6 -27.6 -50 0 -50C27.6 -50 50 -27.6 50 0L50 50Z',
  line: box(-50, -50, 100, 100),
  dashes: [-50, -28.5, -7, 14.5, 36].map(x => box(x, -50, 14, 100)).join(''),
  'wave-line': wavy(9, 62),
  arrow: poly([[-50, -9], [14, -9], [14, -38], [50, 0], [14, 38], [14, 9], [-50, 9]]),
  'double-arrow': poly([[-50, 0], [-22, -38], [-22, -10], [22, -10], [22, -38], [50, 0], [22, 38], [22, 10], [-22, 10], [-22, 38]]),
  'block-arrow': poly([[-50, -50], [22, -50], [50, 0], [22, 50], [-50, 50]]),
  'bent-arrow': 'M-50 50L-50 -4C-50 -28 -36 -38 -16 -38L16 -38L16 -50L50 -22L16 6L16 -8L-12 -8C-20 -8 -22 -4 -22 4L-22 50Z',
  chevron: poly([[-38, -50], [2, -50], [40, 0], [2, 50], [-38, 50], [0, 0]]),
  'fast-forward': poly([[-50, -46], [-24, -46], [2, 0], [-24, 46], [-50, 46], [-24, 0]]) + poly([[-2, -46], [24, -46], [50, 0], [24, 46], [-2, 46], [24, 0]]),
  brackets: poly([[-50, -50], [-28, -50], [-28, -40], [-40, -40], [-40, 40], [-28, 40], [-28, 50], [-50, 50]]) + poly([[50, -50], [50, 50], [28, 50], [28, 40], [40, 40], [40, -40], [28, -40], [28, -50]]),
  underline: 'M-50 8C-20 -30 20 -42 50 -30C22 -26 -2 -10 -10 6C10 -2 30 -4 46 4C20 6 -4 20 -16 42C-18 20 -30 12 -50 8Z',
  speech: 'M-42 -46L42 -46C46.4 -46 50 -42.4 50 -38L50 18C50 22.4 46.4 26 42 26L-10 26L-32 50L-28 26L-42 26C-46.4 26 -50 22.4 -50 18L-50 -38C-50 -42.4 -46.4 -46 -42 -46Z',
  'round-speech': 'M0 -46C27.6 -46 50 -30 50 -9C50 12 27.6 28 0 28C-6 28 -12 27.2 -17 26L-38 50L-34 18C-44 11 -50 2 -50 -9C-50 -30 -27.6 -46 0 -46Z',
  thought: petals(9, 34, 40).replace(/(-?[\d.]+) (-?[\d.]+)/g, (_all, x: string, y: string) => `${n(Number(x) * 1.12)} ${n(Number(y) * 0.72 - 14)}`) + oval(-26, 32, 9, 8) + oval(-40, 45, 5, 4.5),
  shout: spikes(13, 33),
  ribbon: poly([[-50, -26], [-36, -26], [-36, -40], [36, -40], [36, -26], [50, -26], [40, 4], [50, 34], [24, 34], [24, 24], [-24, 24], [-24, 34], [-50, 34], [-40, 4]]),
  tag: poly([[-50, 0], [-24, -50], [50, -50], [50, 50], [-24, 50]]) + oval(-24, 0, 6, 9, true),
  ticket: 'M-50 -50L50 -50L50 -16C41 -16 41 16 50 16L50 50L-50 50L-50 16C-41 16 -41 -16 -50 -16Z',
  bookmark: poly([[-34, -50], [34, -50], [34, 50], [0, 22], [-34, 50]]),
  banner: poly([[-50, -50], [50, -50], [36, 0], [50, 50], [-50, 50], [-36, 0]]),
  focus: [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => poly([[-50 * x, -50 * y], [-22 * x, -50 * y], [-22 * x, -42 * y], [-42 * x, -42 * y], [-42 * x, -22 * y], [-50 * x, -22 * y]])).join(''),
  'circle-gap': 'M20 -45.8C-12 -60 -50 -36 -50 0C-50 27.6 -27.6 50 0 50C27.6 50 50 27.6 50 0C50 -14 44.5 -26.5 35.4 -35.4L27.6 -27.6C34.7 -20.5 39 -10.8 39 0C39 21.5 21.5 39 0 39C-21.5 39 -39 21.5 -39 0C-39 -28 -9 -46.6 15.6 -35.7Z',
  burst: spikes(16, 38), seal: petals(14, 42, 46),
  heart: 'M0 50C-10 38 -50 20 -50 -14C-50 -36 -34 -46 -22 -46C-10 -46 -3 -38 0 -30C3 -38 10 -46 22 -46C34 -46 50 -36 50 -14C50 20 10 38 0 50Z',
  tick: poly([[-50, 4], [-36, -11], [-15, 11], [36, -42], [50, -28], [-15, 40]]),
  cross: poly([[-50, -34], [-34, -50], [0, -16], [34, -50], [50, -34], [16, 0], [50, 34], [34, 50], [0, 16], [-34, 50], [-50, 34], [-16, 0]]),
  plus: poly([[-15, -50], [15, -50], [15, -15], [50, -15], [50, 15], [15, 15], [15, 50], [-15, 50], [-15, 15], [-50, 15], [-50, -15], [-15, -15]]),
  minus: box(-50, -14, 100, 28),
  play: 'M-36 -44C-36 -50 -30 -52 -25 -49L44 -6C49 -3 49 3 44 6L-25 49C-30 52 -36 50 -36 44Z',
  pause: box(-38, -50, 26, 100) + box(12, -50, 26, 100),
  bolt: poly([[10, -50], [-34, 8], [-4, 8], [-12, 50], [34, -12], [4, -12]]),
  pin: 'M0 50C-10 30 -36 8 -36 -14C-36 -34 -20 -50 0 -50C20 -50 36 -34 36 -14C36 8 10 30 0 50Z' + oval(0, -14, 14, 14, true),
  shield: 'M0 -50C14 -40 30 -36 44 -36C46 6 34 34 0 50C-34 34 -46 6 -44 -36C-30 -36 -14 -40 0 -50Z',
  crown: poly([[-50, -30], [-25, 0], [0, -44], [25, 0], [50, -30], [40, 38], [-40, 38]]),
  gear: poly(Array.from({ length: 40 }, (_, at) => { const angle = (at + 0.5) * Math.PI / 20, r = at % 5 < 2 ? 50 : at % 5 === 3 ? 38 : 39; return [Math.cos(angle) * r, Math.sin(angle) * r] as const })) + oval(0, 0, 16, 16, true),
  bell: 'M0 -50C4 -50 7 -47 7 -43C22 -39 32 -26 32 -10L32 14C32 22 38 28 44 32L44 36L-44 36L-44 32C-38 28 -32 22 -32 14L-32 -10C-32 -26 -22 -39 -7 -43C-7 -47 -4 -50 0 -50ZM-12 40L12 40C11 46 6 50 0 50C-6 50 -11 46 -12 40Z',
  home: poly([[0, -50], [50, -4], [36, -4], [36, 50], [10, 50], [10, 18], [-10, 18], [-10, 50], [-36, 50], [-36, -4], [-50, -4]]),
  cloud: 'M-28 34C-42 34 -50 25 -50 14C-50 3 -42 -5 -32 -6C-32 -23 -20 -34 -5 -34C8 -34 18 -27 22 -15C38 -18 50 -6 50 9C50 24 40 34 26 34Z',
  drop: 'M0 -50C10 -28 34 -8 34 16C34 35 19 50 0 50C-19 50 -34 35 -34 16C-34 -8 -10 -28 0 -50Z',
  moon: 'M14 -49C-16 -56 -46 -34 -46 0C-46 34 -16 56 14 49C-8 40 -20 22 -20 0C-20 -22 -8 -40 14 -49Z',
  sun: oval(0, 0, 25) + Array.from({ length: 12 }, (_, at) => { const angle = at * Math.PI / 6, p = (r: number, turn: number) => [Math.cos(angle + turn) * r, Math.sin(angle + turn) * r] as const; return poly([p(31, -0.12), p(50, -0.05), p(50, 0.05), p(31, 0.12)]) }).join(''),
  flower: petals(6, 17, 46) + oval(0, 0, 9, 9, true),
  leaf: 'M-44 44C-56 -8 -20 -50 48 -48C54 14 16 56 -30 38L-44 50L-50 44L-36 30C-20 6 2 -14 24 -26C-4 -18 -28 4 -44 44Z',
  flame: 'M4 -50C10 -28 36 -14 36 14C36 36 20 50 0 50C-20 50 -36 36 -36 16C-36 2 -28 -8 -20 -18C-18 -8 -14 -4 -8 -2C-14 -20 -8 -38 4 -50Z',
  mountain: poly([[-50, 42], [-16, -26], [0, 4], [16, -42], [50, 42]]),
  wave: 'M-50 50L-50 -4C-34 -4 -34 -34 -12 -34C8 -34 8 -4 24 -4C36 -4 40 -16 50 -20L50 50Z',
  blob: 'M-8 -49C18 -54 46 -36 49 -8C52 18 34 28 24 40C12 54 -16 52 -34 38C-52 24 -54 -2 -44 -22C-36 -38 -24 -46 -8 -49Z',
  splash: petals(8, 22, 44, 0.2) + oval(43, -36, 6) + oval(-45, 32, 4),
}

/** The outline of a shape filling a w by h box centred on 0, 0. `sides` is for polygons and stars, `corner` (0 to 50) for rectangles. */
export function shapeOutline(kind: ShapeKind, w: number, h: number, sides = 5, corner = 0): string {
  const small = Math.min(w, h)
  switch (kind) {
    case 'rectangle': case 'pill': {
      const r = small * (kind === 'pill' ? 50 : corner) / 100
      return r > 0 ? round(-w / 2, -h / 2, w, h, r) : box(-w / 2, -h / 2, w, h)
    }
    case 'ellipse': return oval(0, 0, w / 2, h / 2)
    case 'polygon': case 'star': return poly(polygonPoints(sides, w, h, kind === 'star'))
    // The band of a frame is as wide on every side, whatever the shape of the box.
    case 'ring': return oval(0, 0, w / 2, h / 2) + oval(0, 0, w / 2 - small * 0.11, h / 2 - small * 0.11, true)
    case 'frame': { const t = small * 0.08; return box(-w / 2, -h / 2, w, h) + hole(-w / 2 + t, -h / 2 + t, w - 2 * t, h - 2 * t) }
    case 'round-frame': { const t = small * 0.08; return round(-w / 2, -h / 2, w, h, small * 0.16) + round(-w / 2 + t, -h / 2 + t, w - 2 * t, h - 2 * t, small * 0.09, small * 0.09, true) }
  }
  return outlines[kind].replace(/(-?[\d.]+) (-?[\d.]+)/g, (_all, x: string, y: string) => `${n(Number(x) * w / 100)} ${n(Number(y) * h / 100)}`)
}

/** How big a shape starts, against the width of the frame, and its colour. */
export function shapeStart(kind: ShapeKind): { width: number; height: number; color: string } {
  const color = { Basic: '#cefa72', 'Lines and arrows': '#ffffff', 'Speech and labels': '#ffffff', Frames: '#cefa72', Symbols: '#f5c542', Nature: '#6cc4ff' }[SHAPES.find(shape => shape.kind === kind)!.family]
  const special: Partial<Record<ShapeKind, [number, number, string?]>> = {
    polygon: [34, 34], star: [34, 34], rectangle: [50, 28], pill: [40, 12], ellipse: [34, 34, '#ff7a59'], line: [40, 0.8], dashes: [40, 0.8], 'wave-line': [40, 3], underline: [40, 5], arrow: [30, 14], 'double-arrow': [32, 13], 'block-arrow': [34, 12],
    brackets: [40, 24], speech: [34, 24], 'round-speech': [34, 26], thought: [34, 28], ribbon: [44, 12], tag: [28, 12], ticket: [34, 14], bookmark: [12, 18], banner: [44, 9], frame: [44, 26], 'round-frame': [44, 26], focus: [40, 26],
    semicircle: [34, 17], arch: [24, 32], parallelogram: [40, 14], trapezoid: [36, 18], heart: [24, 22, '#ff5f8a'], tick: [22, 18, '#5fd38a'], cross: [18, 18, '#ff5d5d'], minus: [20, 20, '#ff5d5d'], plus: [20, 20, '#5fd38a'],
    bolt: [16, 24], pin: [16, 22, '#ff5d5d'], shield: [20, 24, '#6cc4ff'], crown: [28, 20], cloud: [34, 24, '#ffffff'], drop: [14, 22], moon: [20, 24, '#fff3c4'], sun: [28, 28, '#ffcf4a'], flower: [26, 26, '#ff9ad5'],
    leaf: [22, 22, '#7ac77a'], flame: [18, 26, '#ff8a3d'], mountain: [40, 24, '#8fa3ab'], wave: [100, 20], play: [18, 18, '#ffffff'], pause: [14, 16, '#ffffff'], burst: [26, 26, '#ff7a59'], shout: [32, 24, '#ffe04a'],
  }
  const [width, height, own] = special[kind] ?? [24, 24]
  return { width, height, color: own ?? color }
}
