// Named moves: ways to arrive, to leave, and to keep moving while on screen. A move is a few
// settings, worked out afresh for every frame, so a way of leaving stays at the end when the item is
// made longer or shorter. Times are in seconds.

import { PACES, pace } from './edit-ease.ts'

export const SIDES = ['Left', 'Right', 'Up', 'Down'] as const
export type Side = (typeof SIDES)[number]
export const PARTS = ['Whole', 'Line', 'Word', 'Letter'] as const
export type Part = (typeof PARTS)[number]
export const PHASES = ['in', 'out', 'loop'] as const
export type Phase = (typeof PHASES)[number]
export type Move = {
  kind: string
  /** How long it takes, or how long one round of a loop takes. */
  length: number
  /** 0 to 100. */
  strength: number
  pace: string
  side?: Side
  /** Which parts of a text go one after another, and how long after the one before. */
  by?: Part
  gap?: number
  /** Seconds it waits, unseen, before it arrives; or stays away at the end after it left. */
  wait?: number
  /** For a loop: the moments it moves on, in place of a steady round. Those before and after the item are kept for when it is moved or made longer. */
  beats?: number[]
  /** The media the beats are from, and whether it moves on each of them or every second or fourth. */
  sound?: string
  every?: number
  /** For a loop: how far into its round it begins, after a cut. */
  from?: number
}
export type Moves = Partial<Record<Phase, Move>>

/** What a move does to an item, or to one part of a text, at a moment. */
export type Shift = {
  /** Percent of the frame. */
  x: number; y: number
  /** Times the size of the letters, for parts of a text. */
  ex: number; ey: number
  scale: number; turn: number
  /** 0 to 1. */
  opacity: number
  /** 0 to 100, as the blur of an item. */
  soften: number
  /** How much is hidden, and from which side it opens. */
  hidden: number; side: Side
}
export const STILL: Shift = { x: 0, y: 0, ex: 0, ey: 0, scale: 1, turn: 0, opacity: 1, soften: 0, hidden: 0, side: 'Left' }

type Kind = { hint: string; length: number; strength: number; pace: string; side?: Side; sided?: true; by?: Part; gap?: number; still?: true
  /** `h` is how far away it still is: 1 is gone, 0 is in place, and a springy pace goes past 0. */
  away: (h: number, power: number, side: Side, part: boolean) => Partial<Shift> }

const DIRECTION: Record<Side, [number, number]> = { Left: [-1, 0], Right: [1, 0], Up: [0, -1], Down: [0, 1] }
const seen = (h: number, soon = 1) => Math.min(1, Math.max(0, (1 - h) * soon))
/** Away to one side, by a share of the frame, or by the size of the letters for parts of a text. */
const aside = (h: number, side: Side, frame: number, letters: number, part: boolean): Partial<Shift> => {
  const [x, y] = DIRECTION[side]
  return part ? { ex: x * h * letters || 0, ey: y * h * letters || 0 } : { x: x * h * frame || 0, y: y * h * frame || 0 }
}
/** The moves for arriving and leaving. */
export const PASSES: Record<string, Kind> = {
  Fade: { hint: 'Appears gradually', length: 0.5, strength: 100, pace: 'linear', away: h => ({ opacity: seen(h) }) },
  Rise: { hint: 'Glides a short way into place', length: 0.7, strength: 50, pace: 'smooth', side: 'Down', sided: true, away: (h, power, side, part) => ({ ...aside(h, side, 20 * power, 1.6 * power, part), opacity: seen(h) }) },
  Reveal: { hint: 'Slides up from behind an edge', length: 0.7, strength: 50, pace: 'smooth', by: 'Line', gap: 0.12, away: (h, power, _side, part) => part ? { ey: h * 1.5, hidden: Math.min(1, Math.max(0, h)), side: 'Up' } : { y: h * 30 * power, opacity: seen(h) } },
  Slide: { hint: 'Comes from outside the frame', length: 0.8, strength: 100, pace: 'smooth', side: 'Left', sided: true, away: (h, power, side, part) => ({ ...aside(h, side, 120 * power, 6 * power, part), opacity: seen(h, 6) }) },
  Pop: { hint: 'Springs up from small', length: 0.45, strength: 60, pace: 'back', away: (h, power) => ({ scale: Math.max(0, 1 - h * power), opacity: seen(h, 4) }) },
  Zoom: { hint: 'Settles from very large', length: 0.7, strength: 50, pace: 'smooth', away: (h, power) => ({ scale: Math.max(0, 1 + h * power * 3), opacity: seen(h) }) },
  Spin: { hint: 'Turns while it grows', length: 0.8, strength: 50, pace: 'smooth', side: 'Left', sided: true, away: (h, power, side) => ({ turn: (side === 'Right' || side === 'Down' ? 1 : -1) * h * power * 360, scale: Math.max(0, 1 - h * 0.6), opacity: seen(h, 2) }) },
  Drop: { hint: 'Falls and bounces', length: 0.9, strength: 50, pace: 'bounce', side: 'Up', sided: true, away: (h, power, side, part) => ({ ...aside(h, side, 80 * power, 4 * power, part), opacity: seen(h, 8) }) },
  Blur: { hint: 'Comes into focus', length: 0.6, strength: 50, pace: 'ease-out', away: (h, power) => ({ soften: Math.max(0, h) * power * 100, opacity: seen(h) }) },
  Wipe: { hint: 'Is uncovered from one side', length: 0.6, strength: 100, pace: 'ease-in-out', side: 'Left', sided: true, still: true, away: (h, _power, side) => ({ hidden: Math.min(1, Math.max(0, h)), side }) },
  Type: { hint: 'Letters appear one by one', length: 0.04, strength: 100, pace: 'linear', by: 'Letter', gap: 0.05, still: true, away: h => ({ opacity: h < 1 ? 1 : 0 }) },
}

type Loop = { hint: string; length: number; strength: number; beats: boolean; at: (turn: number, power: number, side: Side, part: boolean) => Partial<Shift>
  /** What one beat does: `hit` is 1 on the beat and dies away, `n` counts the beats. */
  hit?: (hit: number, power: number, side: Side, part: boolean, n: number) => Partial<Shift> }
const wave = (turn: number) => Math.sin(turn * Math.PI * 2)
const swell = (turn: number) => (1 - Math.cos(turn * Math.PI * 2)) / 2
/** The moves for while something is on screen. `turn` counts the rounds. */
export const LOOPS: Record<string, Loop> = {
  Float: { hint: 'Drifts up and down', length: 3, strength: 40, beats: true, at: (turn, power, _side, part) => part ? { ey: -wave(turn) * power * 0.6 } : { y: -wave(turn) * power * 6 }, hit: (hit, power, _side, part) => part ? { ey: -hit * power } : { y: -hit * power * 8 } },
  Pulse: { hint: 'Grows and shrinks', length: 1.2, strength: 40, beats: true, at: (turn, power) => ({ scale: 1 + swell(turn) * power * 0.4 }), hit: (hit, power) => ({ scale: 1 + hit * power * 0.5 }) },
  Sway: { hint: 'Rocks from side to side', length: 2, strength: 30, beats: true, at: (turn, power) => ({ turn: wave(turn) * power * 30 }), hit: (hit, power, _side, _part, n) => ({ turn: hit * power * 30 * (n % 2 ? -1 : 1) }) },
  Turn: { hint: 'Keeps turning', length: 6, strength: 100, beats: false, at: (turn, _power, side) => ({ turn: (side === 'Left' || side === 'Up' ? -1 : 1) * turn * 360 }) },
  Shake: { hint: 'Trembles', length: 0.4, strength: 30, beats: true, at: (turn, power, _side, part) => shaken(turn, power, part), hit: (hit, power, _side, part, n) => shaken(hit * 2 + n * 0.37, power * hit * 2, part) },
  Blink: { hint: 'Fades down and up', length: 1, strength: 80, beats: true, at: (turn, power) => ({ opacity: 1 - swell(turn) * power }), hit: (hit, power) => ({ opacity: 1 - hit * power }) },
}
function shaken(turn: number, power: number, part: boolean): Partial<Shift> {
  const x = (Math.sin(turn * 7.1) + Math.sin(turn * 12.7)) / 2 * power, y = (Math.sin(turn * 9.3) + Math.sin(turn * 15.1)) / 2 * power
  return { ...(part ? { ex: x * 0.3, ey: y * 0.3 } : { x: x * 4, y: y * 4 }), turn: Math.sin(turn * 8.3) * power * 6 }
}

export const kindsOf = (phase: Phase): string[] => Object.keys(phase === 'loop' ? LOOPS : PASSES)
export const hasSide = (phase: Phase, kind: string) => phase === 'loop' ? kind === 'Turn' : !!PASSES[kind]?.sided
/** A move as it is when only its name is chosen. */
export function newMove(phase: Phase, kind: string): Move {
  if (phase === 'loop') { const { length, strength } = LOOPS[kind]; return { kind, length, strength, pace: 'linear' } }
  const { length, strength, pace: speed, side, by, gap } = PASSES[kind]
  return { kind, length, strength, pace: speed, ...(side ? { side } : {}), ...(by ? { by, gap } : {}) }
}

export const MOVE_LENGTH = [0.02, 60] as const
export const MOVE_GAP = [0, 5] as const
const DEFAULT_GAP: Record<Part, number> = { Whole: 0, Line: 0.2, Word: 0.12, Letter: 0.04 }
export const gapOf = (move: Move) => move.gap ?? DEFAULT_GAP[move.by ?? 'Whole']
export const MAX_BEATS = 1000

const between = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
function parseMove(phase: Phase, raw: unknown): Move | undefined {
  const m = (raw ?? {}) as Record<string, unknown>
  if (typeof m.kind !== 'string' || !kindsOf(phase).includes(m.kind) || !between(m.length, ...MOVE_LENGTH) || !between(m.strength, 0, 100) || !(PACES as readonly unknown[]).includes(m.pace)) return undefined
  if ((m.side !== undefined && !SIDES.includes(m.side as Side)) || (m.by !== undefined && !PARTS.includes(m.by as Part)) || (m.gap !== undefined && !between(m.gap, ...MOVE_GAP))) return undefined
  if ((m.wait !== undefined && !between(m.wait, 0, 86400)) || (m.from !== undefined && !between(m.from, 0, 86400))) return undefined
  if (m.beats !== undefined && (!Array.isArray(m.beats) || m.beats.length > MAX_BEATS || !m.beats.every(at => between(at, -86400, 86400)))) return undefined
  return {
    kind: m.kind, length: m.length, strength: m.strength, pace: m.pace as string,
    ...(m.side ? { side: m.side as Side } : {}), ...(m.by && m.by !== 'Whole' ? { by: m.by as Part } : {}), ...(m.gap !== undefined ? { gap: m.gap as number } : {}),
    ...(m.wait ? { wait: m.wait as number } : {}), ...(m.from ? { from: m.from as number } : {}),
    ...((m.beats as number[] | undefined)?.length && typeof m.sound === 'string' && /^m\d{1,9}$/.test(m.sound) ? { sound: m.sound } : {}), ...((m.beats as number[] | undefined)?.length && (m.every === 2 || m.every === 4) ? { every: m.every } : {}),
    ...((m.beats as number[] | undefined)?.length ? { beats: [...m.beats as number[]].sort((a, b) => a - b) } : {}),
  }
}
export function parseMoves(raw: unknown): Moves | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Moves = {}
  for (const [phase, value] of Object.entries(raw)) {
    const move = PHASES.includes(phase as Phase) ? parseMove(phase as Phase, value) : undefined
    if (!move) return undefined
    out[phase as Phase] = move
  }
  return out
}

/** How long arriving and leaving take with every part counted, made to fit when the item is too short for both. */
export function moveTimes(moves: Moves, length: number, parts: (by: Part) => number = () => 1) {
  const whole = (move?: Move) => move ? move.length + gapOf(move) * Math.max(0, parts(move.by ?? 'Whole') - 1) : 0
  const waits = (moves.in?.wait ?? 0) + (moves.out?.wait ?? 0)
  const waitFit = waits > length * 0.9 ? length * 0.9 / waits : 1
  const [waitIn, waitOut] = [(moves.in?.wait ?? 0) * waitFit, (moves.out?.wait ?? 0) * waitFit]
  const room = Math.max(0.001, length - waitIn - waitOut), all = whole(moves.in) + whole(moves.out)
  const fit = all > room ? room / all : 1
  return { fit, in: { start: waitIn, length: whole(moves.in) * fit }, out: { start: length - waitOut - whole(moves.out) * fit, length: whole(moves.out) * fit } }
}

const add = (a: Shift, b: Partial<Shift>): Shift => ({
  x: a.x + (b.x ?? 0), y: a.y + (b.y ?? 0), ex: a.ex + (b.ex ?? 0), ey: a.ey + (b.ey ?? 0),
  scale: a.scale * (b.scale ?? 1), turn: a.turn + (b.turn ?? 0), opacity: a.opacity * (b.opacity ?? 1), soften: a.soften + (b.soften ?? 0),
  ...((b.hidden ?? 0) > a.hidden ? { hidden: b.hidden!, side: b.side ?? 'Left' } : { hidden: a.hidden, side: a.side }),
})

/**
 * What the moves do at a moment of an item. `wanted` picks the moves that go by the same parts, `index` and
 * `count` say which part of how many this is.
 */
export function shiftAt(moves: Moves, at: number, length: number, wanted: (move: Move) => boolean = () => true, index = 0, count: (by: Part) => number = () => 1): Shift {
  const times = moveTimes(moves, length, count)
  let shift = STILL
  for (const phase of ['in', 'out'] as const) {
    const move = moves[phase]
    if (!move || !wanted(move)) continue
    const kind = PASSES[move.kind]
    const t = (at - times[phase].start - gapOf(move) * index * times.fit) / (move.length * times.fit)
    // Both go by the same pace, so something that settles gently when it arrives also sets off gently.
    const h = phase === 'in' ? 1 - pace(move.pace, t) : 1 - pace(move.pace, 1 - t)
    if (h !== 0) shift = add(shift, kind.away(h, move.strength / 100, move.side ?? kind.side ?? 'Left', !!move.by))
  }
  const loop = moves.loop
  if (loop && wanted(loop)) {
    const kind = LOOPS[loop.kind], power = loop.strength / 100, side = loop.side ?? 'Right'
    const t = at + (loop.from ?? 0) - gapOf(loop) * index
    if (loop.beats?.length && kind.hit) {
      const every = loop.every ?? 1, { beats } = loop
      // The last beat before now, found by halves: a song has hundreds, and every letter asks.
      let low = 0, high = beats.length
      while (low < high) { const mid = (low + high) >> 1; if (beats[mid] > t) high = mid; else low = mid + 1 }
      const n = Math.floor((low - 1) / every)
      if (low > 0) {
        const on = beats[n * every], next = beats[(n + 1) * every]
        const gone = (t - on) / Math.min(loop.length, next === undefined ? Infinity : Math.max(0.05, next - on))
        if (gone < 1) shift = add(shift, kind.hit((1 - gone) ** 2, power, side, !!loop.by, n))
      }
    } else if (t > 0) shift = add(shift, kind.at(t / loop.length, power, side, !!loop.by))
  }
  return shift
}

/** A text in the parts a move goes by, each with where it begins in its line. Spaces have no part of their own. */
type TextPart = { line: number; from: number; text: string }
const split = new Map<string, TextPart[]>()
/** Remembered, since finding the letters of a text costs more than drawing them and every frame asks for each. */
export function partsOf(text: string, by: Part): readonly TextPart[] {
  const key = `${by}:${text}`
  let parts = split.get(key)
  if (!parts) {
    if (split.size > 200) split.clear()
    split.set(key, parts = cutUp(text, by))
  }
  return parts
}
function cutUp(text: string, by: Part): TextPart[] {
  return text.split('\n').flatMap((line, at) => {
    if (by === 'Whole' || by === 'Line') return line ? [{ line: at, from: 0, text: line }] : []
    if (by === 'Word') return [...line.matchAll(/\S+/g)].map(match => ({ line: at, from: match.index, text: match[0] }))
    return graphemes(line).filter(letter => letter.text.trim()).map(letter => ({ line: at, ...letter }))
  })
}
const splitter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined
/** Letters as they are seen: an accent or an emoji of several characters is one. */
const graphemes = (line: string): { from: number; text: string }[] => {
  if (splitter) return [...splitter.segment(line)].map(part => ({ from: part.index, text: part.segment }))
  let from = 0
  return [...line].map(text => { const at = from; from += text.length; return { from: at, text } })
}
