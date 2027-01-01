// Draws one caption line. The viewer, the export, the assistant's stills and every sample use this.

import { captionText, type CaptionLook } from './edit-caption-look.ts'
import { WEIGHT_OF } from './edit-properties.ts'
import { balanceRows } from './styles/rows.ts'

type Word = { text: string; start: number; end: number }

const ENTER = 0.2
/** How big a caption is drawn and which line each word is on. `percent` is against one line shrunk to fit `room`. */
export function captionLines(words: readonly number[], room: number, percent: number, starts: ReadonlySet<number> = new Set()): { scale: number; rows: number[]; widths: number[] } {
  // Rows the person began themselves are each measured on their own.
  let run = 0, total = 0
  words.forEach((width, at) => { run = starts.has(at) ? width : run + width; total = Math.max(total, run) })
  // One very long word still has to fit.
  const scale = Math.min(Math.min(1, room / total) * percent / 100, room / Math.max(...words, 1))
  const widths = [0]
  const rows = words.map((width, at) => {
    if (widths.at(-1)! > 0 && (starts.has(at) || (widths.at(-1)! + width) * scale > room * 1.0001)) widths.push(0)
    widths[widths.length - 1] += width
    return widths.length - 1
  })
  return { scale, rows, widths }
}

/** One entry for each written word. A line that came without word times shares its time out by length. */
export function spokenWords(words: readonly Word[]): Word[] {
  return words.flatMap(word => {
    const parts = word.text.trim().split(/\s+/).filter(Boolean)
    if (parts.length < 2) return parts.length ? [{ ...word, text: parts[0] }] : []
    const letters = parts.reduce((sum, part) => sum + part.length + 1, 0)
    let at = word.start
    return parts.map(text => {
      const start = at
      at += (word.end - word.start) * (text.length + 1) / letters
      return { text, start, end: at }
    })
  })
}

/** The words up at `time` when at most `most` show at once. A group stays until the next one starts. */
export function wordsShown(words: readonly Word[], most: number, time: number): Word[] {
  if (!most || words.length <= most) return [...words]
  // Even groups, so a line of seven in threes is not left with one word on its own.
  const groups = Math.ceil(words.length / most)
  const size = words.length / groups
  let shown = 0
  for (let group = 0; group < groups; group++) if (time >= words[Math.round(group * size)].start) shown = group
  return words.slice(Math.round(shown * size), Math.round((shown + 1) * size))
}

export function drawCaption(ctx: CanvasRenderingContext2D, spoken: readonly Word[], look: CaptionLook, time: number, leaves = Infinity, begins?: ReadonlySet<number>) {
  const { width: w, height: h } = ctx.canvas
  const words = wordsShown(spokenWords(spoken), look.words, time)
  if (!words.length) return
  const starts = new Set(begins ? words.flatMap((word, at) => at && begins.has(word.start) ? [at] : []) : [])
  const size = h * 0.052
  ctx.font = `${look.italic ? 'italic ' : ''}${WEIGHT_OF[look.weight] ?? 700} ${size}px "${look.font}", Arial`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${look.spacing / 100 * size}px`
  const texts = words.map(word => captionText(word.text, look.letters))
  const space = ctx.measureText(' ').width
  const wide = texts.map(text => ctx.measureText(text).width)
  const pad = look.box ? size * 0.6 : 0
  const room = w * (1 - look.margin / 50) - pad
  const lines = look.fit === 'Same size' ? evenLines(texts.map((text, at) => ({ text, wide: wide[at] })), space, room, look.size / 100, h, starts)
    // One line, shrunk until it fits, is the normal size. Anything bigger wraps instead of shrinking again.
    : captionLines(wide.map(width => width + space), room, look.size, starts)
  const rows = lines.widths.length, step = size * look.leading / 100
  const since = time - words[0].start
  const enter = Math.min(1, Math.max(0, since / ENTER)), ease = 1 - (1 - enter) ** 3
  const line = look.grow === 'Up' ? rows - 1 : look.grow === 'Down' ? 0 : look.grow === 'Middle' ? (rows - 1) / 2 : look.y > 60 ? rows - 1 : look.y < 40 ? 0 : (rows - 1) / 2

  const edge = look.align === 'Left' ? w * look.margin / 100 + pad / 2 : look.align === 'Right' ? w * (1 - look.margin / 100) - pad / 2 : w / 2
  ctx.translate(edge, h * look.y / 100)
  // Low captions grow upwards and high ones downwards, and neither may leave the picture.
  const above = (line * step + size * 0.75) * lines.scale, below = ((rows - 1 - line) * step + size * 0.75) * lines.scale
  ctx.translate(0, Math.max(0, above - h * look.y / 100) - Math.max(0, h * look.y / 100 + below - h))
  if (look.motion === 'Fade' || look.motion === 'Rise' || look.motion === 'Slide') ctx.globalAlpha *= ease
  if (look.motion === 'Rise') ctx.translate(0, (1 - ease) * size * 0.8)
  if (look.motion === 'Slide') ctx.translate((ease - 1) * w * 0.12, 0)
  const pop = look.motion === 'Pop' ? 0.7 + 0.3 * (1 + 2.7 * (enter - 1) ** 3 + 1.7 * (enter - 1) ** 2) : 1
  ctx.scale(lines.scale * pop, lines.scale * pop)

  const y = (row: number) => (row - line) * step
  /** Where a row of this width begins. */
  const from = (width: number) => look.align === 'Left' ? 0 : look.align === 'Right' ? -width : -width / 2
  const alpha = ctx.globalAlpha
  if (look.box) {
    ctx.globalAlpha = alpha * look.box / 100
    ctx.fillStyle = look.boxColor
    const plate = (width: number, top: number, height: number) => {
      ctx.beginPath()
      ctx.roundRect(from(width) - size * 0.3, top, width + size * 0.6, height, Math.min(height / 2, size * 1.5 * look.round / 100))
      ctx.fill()
    }
    if (look.boxShape === 'Lines') lines.widths.forEach((width, row) => plate(width - space, y(row) - step / 2 - 0.5, step + 1))
    else plate(Math.max(...lines.widths) - space, y(0) - size * 0.75, (rows - 1) * step + size * 1.5)
    ctx.globalAlpha = alpha
  }

  const snug = look.emphasis === 'Snug box' ? capitals(ctx) : undefined
  let letters = look.motion === 'Typing' ? Math.floor(since * 28) + 1 : Infinity
  let x = 0, row = -1
  const fromRight = rightToLeft(texts)
  words.forEach((word, at) => {
    if (lines.rows[at] !== row) { row = lines.rows[at]; x = from(lines.widths[row] - space) }
    // The first word of an Arabic or a Hebrew row stands at its right end.
    const left = fromRight ? 2 * from(lines.widths[row] - space) + lines.widths[row] - space - x - wide[at] : x, middle = y(row)
    x += wide[at] + space
    const text = letters === Infinity ? texts[at] : texts[at].slice(0, Math.max(0, letters))
    letters -= texts[at].length
    if (!text) return
    const now = time >= word.start && time < (snug ? Math.min(words[at + 1]?.start ?? leaves, leaves) : word.end)
    const lit = look.emphasis === 'Fill' ? time >= word.start : now
    ctx.save()
    if (look.motion === 'Reveal') {
      const shift = reveal(since, row, leaves - time)
      if (Math.abs(shift) >= 1) { ctx.restore(); return }
      if (shift) {
        ctx.beginPath()
        ctx.rect(-w * 4, middle - size * 0.68, w * 8, size * 1.36)
        ctx.clip()
        ctx.translate(0, shift * size * 1.3)
      }
    }
    ctx.shadowBlur = 0
    if (now && snug) snugBox(ctx, left, middle, wide[at], size, snug, look.accent)
    if (now && look.emphasis === 'Box') {
      ctx.fillStyle = look.accent
      ctx.beginPath()
      ctx.roundRect(left - size * 0.16, middle - size * 0.62, wide[at] + size * 0.32, size * 1.2, size * 0.2)
      ctx.fill()
    }
    if (now && look.emphasis === 'Underline') {
      ctx.fillStyle = look.accent
      ctx.fillRect(left, middle + size * 0.52, wide[at] * Math.min(1, (time - word.start) / Math.max(0.08, (word.end - word.start) * 0.6)), size * 0.11)
    }
    if (time < word.start) ctx.globalAlpha = alpha * look.rest / 100
    ctx.translate(left + wide[at] / 2, middle)
    if (now && look.emphasis === 'Grow') ctx.scale(1.16, 1.16)
    ctx.shadowColor = look.shadowColor
    // A shadow blur is in real pixels, so it has to follow the size of the picture.
    ctx.shadowBlur = look.shadow / 100 * h * (look.shadowColor === '#000000' ? 0.014 : 0.03)
    if (look.outline) {
      ctx.lineWidth = look.outline / 50 * size
      ctx.strokeStyle = look.outlineColor
      ctx.strokeText(text, -wide[at] / 2, 0)
      ctx.shadowBlur = 0
    }
    ctx.fillStyle = lit && ['Colour', 'Grow', 'Fill'].includes(look.emphasis) ? look.accent : look.color
    ctx.fillText(text, -wide[at] / 2, 0)
    ctx.restore()
  })
}

/** Whether these words are read from right to left. */
export function rightToLeft(words: readonly string[]) {
  const text = words.join(''), right = text.match(/[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/g)?.length ?? 0
  return right > 0 && right > (text.match(/[A-Za-z\u00C0-\u024F\u0370-\u052F]/g)?.length ?? 0)
}

/** Rows about as wide as each other, in letters of one size. Only a word wider than the room shrinks them. */
function evenLines(words: readonly { text: string; wide: number }[], space: number, room: number, scale: number, high: number, starts: ReadonlySet<number>) {
  let fits = Math.min(scale, room / Math.max(1, ...words.map(word => word.wide)))
  let rows = balanceRows(words, space, room / fits, starts)
  // More rows than the picture has room for only happens with a caption nobody split.
  while (rows.at(-1)! > 3 && fits * high * 0.052 * 1.2 * (rows.at(-1)! + 1) > high * 0.45) { fits *= 0.92; rows = balanceRows(words, space, room / fits, starts) }
  const widths: number[] = []
  words.forEach((word, at) => { widths[rows[at]] = (widths[rows[at]] ?? 0) + word.wide + space })
  return { scale: fits, rows, widths }
}

/** How far the capitals of the font reach above and below the middle that text is drawn on. */
export function capitals(ctx: CanvasRenderingContext2D): [number, number] {
  const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = ctx.measureText('H')
  return [up, down]
}
/** A rounded box close around a spoken word, which leaves the words beside it where they are. */
export function snugBox(ctx: CanvasRenderingContext2D, left: number, middle: number, wide: number, size: number, [up, down]: [number, number], color: string) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(left - size * 0.13, middle - up - size * 0.1, wide + size * 0.24, up + down + size * 0.36, size * 0.2)
  ctx.fill()
}
/** How far below its place a row still is as it rises from behind an edge, as a share of its height; 1 is out of sight. */
export function reveal(since: number, row: number, left = Infinity) {
  const p = Math.min(1, Math.max(0, (since + 0.04 - row * 0.05) / 0.45))
  const out = Math.min(1, Math.max(0, 1 - left / 0.2))
  return p >= 1 ? -out * out : 2 ** (-10 * p)
}
