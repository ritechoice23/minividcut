// Draws the titles that are a block: a verse with its reference, a large word, a name with a line
// under it. Lines break to fit and letters shrink when they still do not, so nothing leaves the
// picture in either shape.

import type { TextItem } from '../edit-doc.ts'
import { partMoves, partShift } from '../edit-motion.ts'
import { partsOf, type Shift } from '../edit-moves.ts'
import type { TitleLook } from '../edit-title-styles.ts'
import { SAFE, spotFor } from './place.ts'

type Context = CanvasRenderingContext2D
type Word = { text: string; index: number; line: number; from: number; wide: number }
type Row = { words: Word[]; head: boolean; size: number; wide: number; font: string; top: number; high: number }
const WEIGHTS: Record<string, number> = { Light: 300, Regular: 400, Bold: 700, Black: 900 }

/** Breaks words into rows no wider than `room`. A single word wider than that stands alone. */
export function wrapWords<T extends { wide: number }>(words: readonly T[], room: number, space: number): T[][] {
  const rows: T[][] = []
  let wide = 0
  for (const word of words) {
    if (rows.length && wide + space + word.wide <= room * 1.0001) { rows.at(-1)!.push(word); wide += space + word.wide } else { rows.push([word]); wide = word.wide }
  }
  return rows
}

/**
 * `item` is the text as it is at this moment and `source` the same before its moves. The canvas is
 * already moved to the place of the item. `lit` says which word of the body is being spoken.
 */
export function drawCard(ctx: Context, item: TextItem, source: TextItem, look: TitleLook, t: number, lit?: (word: number) => boolean) {
  const card = look.card!, p = item.props ?? {}, rest = source.props ?? {}
  const { width: w, height: h } = ctx.canvas, short = Math.min(w, h), tall = h > w
  const accent = p.boxColor ?? card.accent, letters = p.color ?? look.color ?? '#ffffff'
  const lines = item.text.split('\n'), parts = partsOf(item.text, 'Word')
  const headed = !!card.head && (lines.length > 1 || !!card.lead)
  const weight = p.weight ? WEIGHTS[p.weight] : look.weight ?? 900
  const font = (size: number, head: boolean) => `${p.italic ?? (look.italic && !head) ? 'italic ' : ''}${head && !p.weight ? card.head!.weight ?? weight : weight} ${size}px "${p.font ?? (head ? card.head!.font : undefined) ?? look.font ?? 'Arial'}", Arial`
  const set = (size: number, head: boolean) => {
    ctx.font = font(size, head)
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(p.tracking ?? look.spacing ?? 0) / 100 * size}px`
  }

  const most = h * (1 - SAFE * 2), widest = w * (1 - SAFE * 2) * (tall ? 1 : card.wide ?? 1)
  const lay = (size: number) => {
    const pad = card.panel ? size * 0.55 : 0, icons = card.icons ? size * 1.25 : 0
    const rows: Row[] = []
    let high = icons
    lines.forEach((_, line) => {
      const head = headed && line === 0, own = size * (head ? card.head!.size : headed ? card.body ?? 1 : 1)
      set(own, head)
      const space = ctx.measureText(' ').width, inset = head && card.head!.label ? own * 0.9 : 0
      const words = parts.flatMap((part, index): Word[] => {
        if (part.line !== line) return []
        const text = look.capitals || (head && card.head!.capitals) ? part.text.toUpperCase() : part.text
        return [{ ...part, text, index, wide: ctx.measureText(text).width }]
      })
      for (const row of wrapWords(words, widest - pad * 2 - inset, space)) {
        const step = own * (head && card.head!.label ? 1.55 : 1.2)
        rows.push({ words: row, head, size: own, font: '', wide: row.reduce((sum, word) => sum + word.wide, space * (row.length - 1)) + inset, top: high, high: step })
        high += step
      }
      if (head && rows.length) high += size * (card.bar ? 0.42 : card.head!.label ? 0.3 : 0.06)
    })
    return { rows, pad, icons, wide: Math.max(icons ? size * 4.1 : 0, ...rows.map(row => row.wide)) + pad * 2, high: high + pad * 2 }
  }
  let size = p.size !== undefined ? p.size * h / 480 : card.size / 100 * short
  let block = lay(size)
  for (let tries = 0; tries < 60 && (block.wide > widest * 1.001 || block.high > most * 1.001); tries++) {
    // One long word tells at once how far it has to shrink; lines that only run too deep take small steps.
    size *= Math.max(0.5, Math.min(0.96, block.wide > widest ? widest / block.wide : 1))
    block = lay(size)
  }
  if (!block.rows.length) return

  const scale = (rest.scale ?? 100) / 100
  const side = card.side && !tall && rest.x === undefined ? w * 0.25 : 0
  const down = card.y && rest.y === undefined ? h * card.y / 100 : 0
  let left = side + (rest.align === 'Left' ? -w * 0.42 : rest.align === 'Right' ? w * 0.42 - block.wide : -block.wide / 2)
  let top = down - block.high / 2
  // It rests inside the safe area. Something that turns or travels goes where its movement takes it.
  if (!rest.rotation && !rest.path && !rest.follow && !rest.keys?.x && !rest.keys?.y && scale > 0) {
    const [cx, cy] = [w * (0.5 + (rest.x ?? 0) / 100), h * (0.5 + (rest.y ?? 0) / 100)]
    const spot = source.by?.place && spotFor(source.by.place, tall ? 'portrait' : 'landscape')
    if (spot?.hold.startsWith('top')) top = (h * SAFE + spot.y / 100 * short - cy) / scale
    if (spot?.hold.startsWith('bottom')) top = (h * (1 - SAFE) - spot.y / 100 * short - cy) / scale - block.high
    const inside = (at: number, size: number, whole: number, middle: number) => Math.max((whole * SAFE - middle) / scale, Math.min((whole * (1 - SAFE) - middle) / scale - size, at))
    left = inside(left, block.wide, w, cx)
    top = inside(top, block.high, h, cy)
  }

  const moves = partMoves(source)
  const shiftsOf = (word: Word): Shift[] => !moves ? [] : (['Line', 'Word', 'Letter'] as const).filter(by => Object.values(moves).some(move => move.by === by)).map(by => {
    // Words are drawn whole, so one arrives with its first letter.
    const at = by === 'Word' ? word.index : partsOf(item.text, by).findIndex(part => part.line === word.line && part.from <= word.from && part.from + part.text.length > word.from)
    return partShift(source, t, by, Math.max(0, at))
  })
  const seen = (shifts: readonly Shift[]) => shifts.reduce((all, shift) => all * Math.min(1, shift.opacity) * (1 - shift.hidden), 1)
  const shown = moves ? Math.min(1, Math.max(0, ...block.rows.flatMap(row => row.words.map(word => seen(shiftsOf(word)))))) : 1
  if (shown <= 0) return
  const alpha = ctx.globalAlpha, align = rest.align ?? card.align ?? 'Center'
  const inner = { left: left + block.pad, right: left + block.wide - block.pad }
  const at = (wide: number) => align === 'Left' ? inner.left : align === 'Right' ? inner.right - wide : (inner.left + inner.right - wide) / 2
  const plate = (x: number, y: number, wide: number, high: number, color: string, corner: number) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(x, y, wide, high, Math.min(corner, high / 2, wide / 2))
    ctx.fill()
  }
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  if (card.panel) {
    ctx.globalAlpha = alpha * shown * (p.boxOpacity ?? card.panel.opacity) / 100
    plate(left, top, block.wide, block.high, card.panel.color, size * card.panel.corner)
    ctx.globalAlpha = alpha * shown
    if (card.panel.edge) plate(align === 'Right' ? left + block.wide - size * 0.14 : left, top, size * 0.14, block.high, accent, 0)
  }
  ctx.globalAlpha = alpha * shown
  if (card.icons) drawPlaces(ctx, at(size * 4.1), top + block.pad, size * 1.05, letters)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.lineJoin = 'round'
  const first = parts.filter(part => headed && part.line === 0).length
  const end = block.rows.filter(row => row.head).at(-1)
  for (const row of block.rows) {
    const label = row.head && card.head!.label
    let x = at(row.wide)
    const y = top + block.pad + row.top
    if (label) {
      ctx.globalAlpha = alpha * shown
      plate(x, y, row.wide, row.high, accent, row.size * 0.28)
      x += row.size * 0.45
    }
    set(row.size, row.head)
    const space = ctx.measureText(' ').width
    for (const word of row.words) {
      const shifts = shiftsOf(word), opacity = seen(shifts)
      if (opacity > 0) {
        ctx.save()
        ctx.globalAlpha = alpha * opacity
        ctx.translate(x + word.wide / 2, y + row.high / 2)
        for (const shift of shifts) {
          ctx.translate(shift.ex * row.size + shift.x / 100 * w, shift.ey * row.size + shift.y / 100 * h)
          ctx.rotate(shift.turn * Math.PI / 180)
          ctx.scale(Math.max(0.001, shift.scale), Math.max(0.001, shift.scale))
        }
        if (!card.panel && !label) { ctx.shadowColor = '#000b'; ctx.shadowBlur = h * 0.014 }
        if (p.outline) {
          ctx.lineWidth = p.outline / 50 * row.size
          ctx.strokeStyle = p.outlineColor ?? '#000000'
          ctx.strokeText(word.text, -word.wide / 2, 0)
          ctx.shadowBlur = 0
        }
        ctx.fillStyle = label ? card.head!.color : row.head && card.head!.accent ? accent : !row.head && lit?.(word.index - first) ? accent : letters
        ctx.fillText(word.text, -word.wide / 2, 0)
        ctx.restore()
      }
      x += word.wide + space
    }
    if (card.bar && row === (end ?? block.rows.at(-1))) {
      const wide = Math.min(row.wide, size * 1.6)
      ctx.globalAlpha = alpha * shown
      plate(at(wide), y + row.high + size * 0.1, wide, size * 0.1, accent, 0)
    }
  }
  ctx.globalAlpha = alpha
}

/** Three plain signs for where people post: a camera, a play button and a speech bubble. None is the mark of a company. */
function drawPlaces(ctx: Context, x: number, y: number, size: number, color: string) {
  ctx.save()
  ctx.strokeStyle = ctx.fillStyle = color
  ctx.lineWidth = size * 0.1
  ctx.lineJoin = 'round'
  const step = size * 1.45, inset = size * 0.08, side = size - inset * 2
  ctx.beginPath(); ctx.roundRect(x + inset, y + inset, side, side, size * 0.24); ctx.stroke()
  ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size * 0.2, 0, Math.PI * 2); ctx.stroke()
  ctx.beginPath(); ctx.arc(x + size * 0.73, y + size * 0.27, size * 0.05, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.roundRect(x + step, y + size * 0.16, size, size * 0.68, size * 0.2); ctx.stroke()
  ctx.beginPath(); ctx.moveTo(x + step + size * 0.41, y + size * 0.35); ctx.lineTo(x + step + size * 0.67, y + size * 0.5); ctx.lineTo(x + step + size * 0.41, y + size * 0.65); ctx.closePath(); ctx.fill()
  ctx.beginPath(); ctx.roundRect(x + step * 2 + inset, y + size * 0.12, side, size * 0.62, size * 0.2); ctx.stroke()
  ctx.beginPath(); ctx.moveTo(x + step * 2 + size * 0.28, y + size * 0.76); ctx.lineTo(x + step * 2 + size * 0.28, y + size * 0.95); ctx.lineTo(x + step * 2 + size * 0.52, y + size * 0.76); ctx.closePath(); ctx.fill()
  ctx.restore()
}
