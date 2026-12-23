// Draws one caption line. The viewer, the export, the assistant's stills and every sample use this.

import { captionText, type CaptionLook } from './edit-caption-look.ts'

type Word = { text: string; start: number; end: number }

/** Height of a caption line against the size of its letters. */
const CAPTION_STEP = 1.25
const ENTER = 0.2
/** How big a caption is drawn and which line each word is on. `percent` is against one line shrunk to fit `room`. */
export function captionLines(words: readonly number[], room: number, percent: number): { scale: number; rows: number[]; widths: number[] } {
  const total = words.reduce((sum, width) => sum + width, 0)
  // One very long word still has to fit.
  const scale = Math.min(Math.min(1, room / total) * percent / 100, room / Math.max(...words, 1))
  const widths = [0]
  const rows = words.map(width => {
    if (widths.at(-1)! > 0 && (widths.at(-1)! + width) * scale > room * 1.0001) widths.push(0)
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

export function drawCaption(ctx: CanvasRenderingContext2D, spoken: readonly Word[], look: CaptionLook, time: number) {
  const { width: w, height: h } = ctx.canvas
  const words = wordsShown(spokenWords(spoken), look.words, time)
  if (!words.length) return
  const size = h * 0.052
  const weight = { Light: '300', Regular: '400', Bold: '700', Black: '900' }[look.weight] ?? '700'
  ctx.font = `${look.italic ? 'italic ' : ''}${weight} ${size}px "${look.font}", Arial`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${look.spacing / 100 * size}px`
  const texts = words.map(word => captionText(word.text, look.letters))
  const space = ctx.measureText(' ').width
  const wide = texts.map(text => ctx.measureText(text).width)
  // One line, shrunk until it fits, is the normal size. Anything bigger wraps instead of shrinking again.
  const pad = look.box ? size * 0.6 : 0
  const lines = captionLines(wide.map(width => width + space), w * 0.92 - pad, look.size)
  const rows = lines.widths.length, step = size * CAPTION_STEP
  const since = time - words[0].start
  const enter = Math.min(1, Math.max(0, since / ENTER)), ease = 1 - (1 - enter) ** 3
  const line = look.y > 60 ? rows - 1 : look.y < 40 ? 0 : (rows - 1) / 2

  ctx.translate(w / 2, h * look.y / 100)
  // Low captions grow upwards and high ones downwards, and neither may leave the picture.
  const above = (line * step + size * 0.75) * lines.scale, below = ((rows - 1 - line) * step + size * 0.75) * lines.scale
  ctx.translate(0, Math.max(0, above - h * look.y / 100) - Math.max(0, h * look.y / 100 + below - h))
  if (look.motion === 'Fade' || look.motion === 'Rise' || look.motion === 'Slide') ctx.globalAlpha *= ease
  if (look.motion === 'Rise') ctx.translate(0, (1 - ease) * size * 0.8)
  if (look.motion === 'Slide') ctx.translate((ease - 1) * w * 0.12, 0)
  const pop = look.motion === 'Pop' ? 0.7 + 0.3 * (1 + 2.7 * (enter - 1) ** 3 + 1.7 * (enter - 1) ** 2) : 1
  ctx.scale(lines.scale * pop, lines.scale * pop)

  const y = (row: number) => (row - line) * step
  const alpha = ctx.globalAlpha
  if (look.box) {
    ctx.globalAlpha = alpha * look.box / 100
    ctx.fillStyle = look.boxColor
    const plate = (width: number, top: number, height: number) => {
      ctx.beginPath()
      ctx.roundRect(-width / 2 - size * 0.3, top, width + size * 0.6, height, Math.min(height / 2, size * 1.5 * look.round / 100))
      ctx.fill()
    }
    if (look.boxShape === 'Lines') lines.widths.forEach((width, row) => plate(width - space, y(row) - step / 2 - 0.5, step + 1))
    else plate(Math.max(...lines.widths) - space, y(0) - size * 0.75, (rows - 1) * step + size * 1.5)
    ctx.globalAlpha = alpha
  }

  let letters = look.motion === 'Typing' ? Math.floor(since * 28) + 1 : Infinity
  let x = 0, row = -1
  words.forEach((word, at) => {
    if (lines.rows[at] !== row) { row = lines.rows[at]; x = -(lines.widths[row] - space) / 2 }
    const left = x, middle = y(row)
    x += wide[at] + space
    const text = letters === Infinity ? texts[at] : texts[at].slice(0, Math.max(0, letters))
    letters -= texts[at].length
    if (!text) return
    const now = time >= word.start && time < word.end
    const lit = look.emphasis === 'Fill' ? time >= word.start : now
    ctx.save()
    ctx.shadowBlur = 0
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
