import { surfacePicture } from './edit-surface.ts'
import { clonePatch, pointsAt, repair } from './edit-vision.ts'
import { active, frameLayers } from './edit-render.ts'
import { isClip, isLayer, isShape, isText, mediaById, timelineToSource, type EditDocument, type Item, type LayerItem, type ShapeItem, type TextItem } from './edit-doc.ts'
import { gradientLine, layerFilter, polygonPoints } from './edit-elements.ts'
import { cutOut, gradePicture } from './grade/render.ts'
import { hexToRgb, keyPixels } from './edit-chroma.ts'
import type { Behind, Mask } from './edit-properties.ts'
import { outlineAt } from './edit-outline.ts'
import { colorFilter, WEIGHT_OF, stickers, symbols, type Props } from './edit-properties.ts'
import { partMoves, partShift, partTravel, shownAt, type Shown } from './edit-motion.ts'
import { partsOf, STILL, type Shift } from './edit-moves.ts'
import { layoutDesign, paintDesign } from './design-artwork.ts'
import { captionDimensions } from './caption-artwork.ts'
import { bendPicture, drawOverlay, effectDrift, effectFilter } from './edit-effect-canvas.ts'
import { enterWith, finishWith } from './edit-transition-canvas.ts'
import { shapeOutline } from './edit-shapes.ts'
import { drawCaption } from './edit-caption-canvas.ts'
import { drawCard, type Spoken } from './styles/card-canvas.ts'
import { cardMoment, drawShade } from './styles/card-moment.ts'
import { rowStarts, shownCues } from './styles/moments.ts'
import { captionLook } from './edit-caption-look.ts'
import { drawSticker } from './edit-stickers.ts'
import { drawBackground, drawGraphic, graphicOf } from './edit-graphics.ts'
import { titleLook } from './edit-title-styles.ts'
type Context = CanvasRenderingContext2D
export type Picture = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | VideoFrame
export const pictureSize = (img: Picture): [number, number] =>
  'videoWidth' in img ? [img.videoWidth, img.videoHeight] : 'naturalWidth' in img ? [img.naturalWidth, img.naturalHeight]
    : 'displayWidth' in img ? [img.displayWidth, img.displayHeight] : [img.width, img.height]

const spare = new Map<string, HTMLCanvasElement>()
/** A reusable canvas of an exact size, cleared and with no transform. */
function scratch(which: `tucked-${number}` | 'a' | 'b' | 'p' | 'one' | 'all' | 'soft' | 'flat' | 'bent' | 'repair' | 'surface', width: number, height: number) {
  const canvas = spare.get(which) ?? document.createElement('canvas')
  spare.set(which, canvas)
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  const c = canvas.getContext('2d', { willReadFrequently: which === 'a' })!
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.globalCompositeOperation = 'source-over'
  c.globalAlpha = 1
  c.filter = 'none'
  c.clearRect(0, 0, width, height)
  return { canvas, c }
}

/** The outline of a mask in the picture's own space (centred on 0, 0), w by h being the whole frame. */
function maskPath(mask: Mask, w: number, h: number): Path2D {
  const mw = (w * mask.size) / 100
  const mh = (h * mask.size) / 100
  const shape = new Path2D()
  const poly = (points: [number, number][]) => points.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y))), close = () => shape.closePath()
  switch (mask.shape) {
    case 'rectangle': shape.rect(-mw / 2, -mh / 2, mw, mh); break
    case 'ellipse': shape.ellipse(0, 0, mw / 2, mh / 2, 0, 0, Math.PI * 2); break
    case 'diamond': poly([[0, -mh / 2], [mw / 2, 0], [0, mh / 2], [-mw / 2, 0]]); close(); break
    case 'star': poly(polygonPoints(5, mw, mh, true)); close(); break
    case 'heart':
      shape.moveTo(0, -0.25 * mh)
      shape.bezierCurveTo(0, -0.5 * mh, -0.5 * mw, -0.5 * mh, -0.5 * mw, -0.1 * mh)
      shape.bezierCurveTo(-0.5 * mw, 0.2 * mh, -0.1 * mw, 0.4 * mh, 0, 0.5 * mh)
      shape.bezierCurveTo(0.1 * mw, 0.4 * mh, 0.5 * mw, 0.2 * mh, 0.5 * mw, -0.1 * mh)
      shape.bezierCurveTo(0.5 * mw, -0.5 * mh, 0, -0.5 * mh, 0, -0.25 * mh)
      shape.closePath()
      break
    case 'split': { const big = Math.max(w, h) * 3; shape.rect(0, -big, big, big * 2); break }
    case 'bars': shape.rect(-w * 2, -mh / 2, w * 4, mh); break
    case 'text': break
  }
  const placed = new Path2D()
  placed.addPath(shape, new DOMMatrix().translate((mask.x / 100) * w, (mask.y / 100) * h).rotate(mask.rotation))
  return placed
}

/** How an item is blurred as a whole, for a frame this high. */
const softness = (p: Props | undefined, height: number) => p?.soften ? `blur(${(p.soften / 100) * 0.06 * height}px)` : ''
/** Puts the context where the item is. It is given as `shownAt` works it out, so nothing in it still moves. */
function transform(ctx: Context, { item, hidden, side }: Shown) {
  const { x = 0, y = 0, scale = 100, rotation = 0, opacity = 100, blend } = item.props ?? {}
  const { width: w, height: h } = ctx.canvas
  if (hidden) {
    // Uncovered from one side of the frame to the other, over the reach of the item itself for shapes.
    const reach = item.kind === 'shape' ? { w: w * item.width / 100 * scale / 100, h: w * item.height / 100 * scale / 100 } : { w, h }
    const [left, top] = [w * (0.5 + x / 100) - reach.w / 2, h * (0.5 + y / 100) - reach.h / 2]
    const open = 1 - hidden, across = side === 'Left' || side === 'Right'
    const pad = item.kind === 'shape' ? w * 0.05 : 0
    ctx.beginPath()
    ctx.rect(side === 'Right' ? left + reach.w * hidden : left - pad, side === 'Down' ? top + reach.h * hidden : top - pad, across ? reach.w * open + (open ? pad : 0) : reach.w + pad * 2, across ? reach.h + pad * 2 : reach.h * open + (open ? pad : 0))
    ctx.clip()
  }
  ctx.translate(w * (0.5 + x / 100), h * (0.5 + y / 100))
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.scale(scale / 100, scale / 100)
  ctx.globalAlpha *= opacity / 100
  ctx.globalCompositeOperation = (blend ?? 'source-over') as GlobalCompositeOperation
}
/** Samples taken while the shutter is open: more for what goes far, or it would show as separate copies. */
const SAMPLES = [3, 32] as const
/** How far from its middle something reaches, as a share of the height of the frame: turning or growing carries its edges that much further. */
const reachOf = (item: Item, scale: number, aspect: number) => (item.kind === 'shape' ? Math.max(item.width, item.height) / 200 : 0.4) * aspect * scale / 100
/**
 * Draws an item as it is at a moment, or smeared over the time the shutter is open while it moves. `draw`
 * gets the item with nothing in it left to move. `single` says that it puts down only one coat of paint.
 */
function drawn(ctx: Context, doc: EditDocument, item: Item, time: number, single: boolean, draw: (c: Context, now: Shown) => void) {
  const now = shownAt(doc, item, time)
  if(item.props?.surface){
    const layer=scratch('surface',ctx.canvas.width,ctx.canvas.height)
    // On its own layer there is nothing to blend with, so it blends as it is put on the frame.
    draw(layer.c,{...now,item:{...now.item,props:{...now.item.props,blend:undefined}} as Item})
    const corners=pointsAt(item.props.surface,time-item.start)
    ctx.save()
    ctx.globalCompositeOperation=(now.item.props?.blend??'source-over') as GlobalCompositeOperation
    ctx.drawImage(surfacePicture(layer.canvas,corners),0,0)
    ctx.restore()
    return
  }
  const open = (item.props?.motionBlur ?? 0) / 100 / 30
  const at = (share: number) => Math.min(item.start + item.length - 0.0005, Math.max(item.start, time + open * share))
  const place = ({ item: { props: p = {} } }: Shown) => [p.x ?? 0, p.y ?? 0, p.scale ?? 100, p.rotation ?? 0]
  const [first, last] = open ? [place(shownAt(doc, item, at(-0.5))), place(shownAt(doc, item, at(0.5)))] : [[], []]
  if (!open) return draw(ctx, now)
  const { width, height } = ctx.canvas, aspect = width / height
  // As a share of the height, so that a preview and an export take the same samples.
  const far = Math.hypot((last[0] - first[0]) * aspect, last[1] - first[1]) / 100
    + reachOf(item, Math.max(first[2], last[2]), aspect) * (Math.abs(last[2] - first[2]) / Math.max(1, first[2], last[2]) + Math.abs(last[3] - first[3]) * Math.PI / 180)
    + partTravel(item, at(-0.5) - item.start, at(0.5) - item.start, aspect) * now.item.props!.scale! / 100
  if (far < 0.0004) return draw(ctx, now)
  // Close together while the distance is small, where edges show most, and further apart in a long smear.
  const samples = Math.min(SAMPLES[1], Math.max(SAMPLES[0], Math.ceil(Math.min(far * 540, Math.max(8, far * 180)))))
  const all = scratch('all', width, height)
  all.c.globalCompositeOperation = 'lighter'
  const outer = ctx.getTransform()
  for (let sample = 0; sample < samples; sample++) {
    const moment = shownAt(doc, item, at((sample + 0.5) / samples - 0.5))
    const blended = (blend: Props['blend']): Shown => ({ ...moment, item: { ...moment.item, props: { ...moment.item.props, blend } } as Item })
    all.c.globalAlpha = 1 / samples
    if (single) {
      all.c.save()
      all.c.setTransform(outer)
      draw(all.c, blended('lighter'))
      all.c.restore()
      continue
    }
    // Several coats are flattened first, or an outline and what it lies under would add up.
    const one = scratch('one', width, height)
    one.c.setTransform(outer)
    one.c.save()
    draw(one.c, blended(undefined))
    one.c.restore()
    all.c.drawImage(one.canvas, 0, 0)
  }
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = (item.props?.blend ?? 'source-over') as GlobalCompositeOperation
  ctx.drawImage(all.canvas, 0, 0)
  ctx.restore()
}
/** `source` is the text before its moves were worked out, which its parts still go by. */
function drawTitle(ctx: Context, now: Shown, source: Item, t: number, spoken?: Spoken) {
  const item = now.item as Extract<Item, { kind: 'text' }>
  const p = item.props ?? {}
  ctx.save()
  transform(ctx, now)
  ctx.filter = softness(p, ctx.canvas.height) || 'none'
  const size = ((p.size ?? 56) * ctx.canvas.height) / 480
  // A sticker is drawn, so no title style applies to it.
  const look = p.sticker ? titleLook() : titleLook(p.title)
  if (look.card) { drawCard(ctx, item, source as TextItem, look, t, spoken); ctx.restore(); return }
  if (look.lower) ctx.translate(0, ctx.canvas.height * look.lower)
  if (look.slide) ctx.translate(0, Math.max(0, 0.4 - t) * size)
  const weight = p.weight ? String(WEIGHT_OF[p.weight] ?? 900) : String(look.weight ?? 900)
  ctx.font = (p.italic ?? look.italic ? 'italic ' : '') + weight + ' ' + size + 'px "' + (p.font ?? look.font ?? 'Arial') + '"'
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D).letterSpacing = ((p.tracking ?? look.spacing ?? 0) / 100) * size + 'px'
  const anchor = p.align === 'Left' ? -ctx.canvas.width * 0.42 : p.align === 'Right' ? ctx.canvas.width * 0.42 : 0
  ctx.textAlign = p.align === 'Left' ? 'left' : p.align === 'Right' ? 'right' : 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = '#0008'
  ctx.shadowBlur = 8
  const words = look.capitals ? item.text.toUpperCase() : item.text
  const text = p.sticker ? symbols[stickers.indexOf(p.sticker)] : look.typed ? words.slice(0, Math.ceil(t * 14)) : words
  if(p.sticker==='Badge'){
    const width=Math.min(ctx.measureText(item.text).width,ctx.canvas.width*.55)+size
    ctx.fillStyle=p.color??'#28422d'
    ctx.beginPath();ctx.roundRect(-width/2,-size*.8,width,size*1.6,size*.62);ctx.fill()
    ctx.shadowBlur=0;ctx.fillStyle='#ffffff';ctx.fillText(item.text,0,0,width-size)
  } else if (p.sticker && (drawGraphic(ctx, p.sticker, size, item.text, p.parts) || drawSticker(ctx, p.sticker, size, item.text))) {
    // Drawn from shapes, not a font glyph.
  } else {
    const lines = text.split('\n')
    const limit = ctx.canvas.width * 0.9
    /** The left edge of something this wide behind a line, `pad` beyond the letters. */
    const leftOf = (w: number, pad: number) => p.align === 'Left' ? anchor - pad : p.align === 'Right' ? anchor + pad - w : anchor - w / 2
    const box = (left: number, y: number, w: number, h: number, color: string, corner = 0) => {
      ctx.fillStyle = color
      ctx.beginPath()
      if (corner) ctx.roundRect(left, y - h / 2, w, h, Math.min(corner * size, h / 2)); else ctx.rect(left, y - h / 2, w, h)
      ctx.fill()
    }
    const outline = p.outline ? { width: (p.outline / 50) * size, color: p.outlineColor ?? '#000000' }
      : look.outline ? { width: (look.outline.width / 50) * size, color: look.outline.hollow ? p.color ?? look.outline.color : look.outline.color } : undefined
    const hollow = !!look.outline?.hollow && !p.outline
    /** One coat of a stretch of letters. A line gets them all in turn; letters that move apart get each coat together, so none lies over its neighbour. */
    const coats: Record<'drop' | 'outline' | 'glow' | 'fill', (letters: string, x: number, y: number, most?: number) => void> = {
      drop: (letters, x, y, most) => {
        if (!look.drop) return
        ctx.save()
        ctx.shadowBlur = 0
        ctx.fillStyle = look.drop
        ctx.fillText(letters, x + size * 0.07, y + size * 0.07, most)
        ctx.restore()
      },
      outline: (letters, x, y, most) => {
        if (!outline) return
        ctx.save()
        ctx.shadowBlur = 0
        ctx.lineJoin = 'round'
        ctx.lineWidth = outline.width
        ctx.strokeStyle = outline.color
        ctx.strokeText(letters, x, y, most)
        ctx.restore()
      },
      glow: (letters, x, y, most) => {
        if (!look.glow || hollow) return
        ctx.save()
        ctx.shadowColor = look.glow
        ctx.fillStyle = look.glow
        for (const spread of [0.55, 0.25]) { ctx.shadowBlur = size * spread; ctx.fillText(letters, x, y, most) }
        ctx.restore()
      },
      fill: (letters, x, y, most) => {
        if (hollow) return
        if (look.blend && !p.color) {
          const across = ctx.createLinearGradient(0, y - size * 0.45, 0, y + size * 0.45)
          across.addColorStop(0, look.blend[0])
          across.addColorStop(1, look.blend[1])
          ctx.fillStyle = across
        } else ctx.fillStyle = p.color ?? look.color ?? 'white'
        ctx.fillText(letters, x, y, most)
      },
    }
    const lineY = (n: number) => (n - (lines.length - 1) / 2) * size * (look.box ? 1.26 : 1.13)
    const wideOf = (line: string) => Math.min(limit, ctx.measureText(line).width)
    const backs = (line: string, n: number) => {
      const y = lineY(n), wide = wideOf(line)
      if (look.box && line) {
        const pad = size * (look.box.corner && look.box.corner > 0.3 ? 0.45 : look.box.edge ? 0.35 : 0.2)
        const w = wide + pad * 2
        box(leftOf(w, pad), y, w, size * 1.2, look.box.color, look.box.corner)
        if (look.box.edge) box(leftOf(w, pad), y, size * 0.12, size * 1.2, look.box.edge)
      }
      if (p.boxOpacity) {
        const padX = size * (p.boxPadX ?? 30) / 100, w = wide + padX * 2
        ctx.save()
        ctx.shadowBlur = 0
        ctx.globalAlpha *= p.boxOpacity / 100
        box(leftOf(w, padX), y, w, size * (1 + (p.boxPadY ?? 12) / 50), p.boxColor ?? '#000000', (p.boxRound ?? 20) / 100)
        ctx.restore()
      }
    }
    const rule = (line: string, n: number) => { if (look.rule && !hollow && n === lines.length - 1) { const wide = wideOf(line); box(leftOf(wide, 0), lineY(n) + size * 0.66, wide, size * 0.1, look.rule) } }
    const moves = partMoves(source)
    const levels = (['Line', 'Word', 'Letter'] as const).filter(by => moves && Object.values(moves).some(move => move.by === by))
    const groups = new Map(levels.map(by => [by, partsOf(text, by)]))
    const shifts = new Map(levels.map(by => [by, groups.get(by)!.map((_, index) => partShift(source, t, by, index))]))
    // Once every part is in place the line is drawn in one go again.
    if (levels.every(by => shifts.get(by)!.every(shift => shift === STILL))) lines.forEach((line, n) => {
      backs(line, n)
      for (const coat of Object.values(coats)) coat(line, anchor, lineY(n), limit)
      rule(line, n)
    })
    else {
      const natural = lines.map(line => ctx.measureText(line).width)
      const squeeze = natural.map(wide => wide > limit ? limit / wide : 1)
      /** Where a stretch of a line begins and ends, before the line is squeezed into the frame. */
      const reach = (n: number, from: number, to: number) => { const before = ctx.measureText(lines[n].slice(0, from)).width; return [before, before + ctx.measureText(lines[n].slice(from, to)).width] }
      const spans = new Map(levels.map(by => [by, groups.get(by)!.map(part => reach(part.line, part.from, part.from + part.text.length))]))
      const pieces = groups.get(levels[levels.length - 1])!.map((piece, index) => ({
        ...piece, x: spans.get(levels[levels.length - 1])![index][0],
        over: levels.map(by => { const at = groups.get(by)!.findIndex(part => part.line === piece.line && part.from <= piece.from && part.from + part.text.length > piece.from); return { shift: shifts.get(by)![at], span: spans.get(by)![at] } }),
      }))
      const within = (piece: (typeof pieces)[number], paint: () => void) => {
        const y = lineY(piece.line)
        const seen = piece.over.reduce((all, { shift }) => all * shift.opacity, 1)
        if (seen <= 0 || piece.over.some(({ shift }) => shift.hidden >= 1 || shift.scale <= 0)) return
        ctx.save()
        ctx.globalAlpha *= Math.min(1, seen)
        ctx.translate(leftOf(natural[piece.line] * squeeze[piece.line], 0), y)
        ctx.scale(squeeze[piece.line], 1)
        for (const { shift, span: [from, to] } of piece.over) {
          const middle = (from + to) / 2
          ctx.translate(middle + shift.ex * size + shift.x / 100 * ctx.canvas.width, shift.ey * size + shift.y / 100 * ctx.canvas.height)
          ctx.rotate(shift.turn * Math.PI / 180)
          ctx.scale(shift.scale, shift.scale)
          ctx.translate(-middle, 0)
          if (shift.hidden) clipOpen(ctx, shift, from - size * 0.1, to + size * 0.1, size * 0.75)
        }
        paint()
        ctx.restore()
      }
      // What lies behind a line comes and goes with the first of its parts to show.
      const lineSeen = lines.map((_, n) => Math.min(1, Math.max(0, ...pieces.filter(piece => piece.line === n).map(piece => piece.over.reduce((all, { shift }) => all * shift.opacity * (1 - shift.hidden), 1)))))
      const behind = (draw: (line: string, n: number) => void) => lines.forEach((line, n) => { if (!lineSeen[n]) return; ctx.save(); ctx.globalAlpha *= lineSeen[n]; draw(line, n); ctx.restore() })
      behind(backs)
      const letters = (all: typeof pieces) => {
        ctx.save()
        ctx.textAlign = 'left'
        for (const coat of ['drop', 'outline', 'glow', 'fill'] as const) for (const piece of all) within(piece, () => coats[coat](piece.text, piece.x, 0))
        // Once more without their shadows, which fell on the letters beside them.
        ctx.shadowBlur = 0
        ctx.shadowColor = 'transparent'
        for (const piece of all) if (piece.over.every(({ shift }) => shift.opacity >= 1)) within(piece, () => coats.fill(piece.text, piece.x, 0))
        ctx.restore()
      }
      // Letters about as blurred as each other are blurred in one go: a blur costs far more than a letter.
      const bySoftness = new Map<number, typeof pieces>()
      for (const piece of pieces) {
        const soft = Math.min(100, (p.soften ?? 0) + piece.over.reduce((all, { shift }) => all + shift.soften, 0))
        const step = soft < 0.5 ? 0 : 1 + Math.round(Math.log2(soft / 0.5) * 3)
        bySoftness.set(step, [...bySoftness.get(step) ?? [], piece])
      }
      ctx.filter = 'none'
      for (const [step, alike] of [...bySoftness].sort(([a], [b]) => b - a)) {
        if (!step) { letters(alike); continue }
        if (alike.every(piece => piece.over.some(({ shift }) => shift.opacity <= 0))) continue
        const { width, height } = ctx.canvas, outer = ctx, { canvas, c } = scratch('soft', width, height)
        c.save()
        c.setTransform(outer.getTransform())
        c.font = outer.font; c.textBaseline = outer.textBaseline
        if ('letterSpacing' in c) c.letterSpacing = outer.letterSpacing
        c.shadowColor = outer.shadowColor; c.shadowBlur = outer.shadowBlur
        ctx = c
        letters(alike)
        ctx = outer
        c.restore()
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.shadowColor = 'transparent'
        ctx.filter = softness({ soften: 0.5 * 2 ** ((step - 1) / 3) }, height)
        ctx.drawImage(canvas, 0, 0)
        ctx.restore()
      }
      ctx.filter = softness(p, ctx.canvas.height) || 'none'
      behind(rule)
    }
  }
  ctx.restore()
}
/** Leaves only the uncovered part of a stretch of letters. */
function clipOpen(ctx: Context, { hidden, side }: Shift, left: number, right: number, half: number) {
  const open = 1 - hidden, wide = right - left
  ctx.beginPath()
  if (side === 'Left' || side === 'Right') ctx.rect(side === 'Left' ? left : left + wide * hidden, -half, wide * open, half * 2)
  else ctx.rect(left, side === 'Up' ? -half : -half + half * 2 * hidden, wide, half * 2 * open)
  ctx.clip()
}
function drawShape(ctx: Context, now: Shown) {
  const item = now.item as ShapeItem
  const w = (ctx.canvas.width * item.width) / 100
  const h = (ctx.canvas.width * item.height) / 100
  ctx.save()
  transform(ctx, now)
  ctx.filter = softness(item.props, ctx.canvas.height) || 'none'
  const outline = new Path2D(shapeOutline(item.shape, w, h, item.sides, item.corner))
  if (item.fill.kind === 'solid') ctx.fillStyle = item.fill.color
  else {
    const [x0, y0, x1, y1] = gradientLine(item.fill.angle, w, h)
    const g = ctx.createLinearGradient(x0, y0, x1, y1)
    const { from, to, fromOpacity = 100, toOpacity = 100 } = item.fill
    const ends = (color: string, solid: number) => { const [r, g_, b] = hexToRgb(color); return `rgba(${r},${g_},${b},${solid / 100})` }
    if (fromOpacity === 100 && toOpacity === 100) { g.addColorStop(0, from); g.addColorStop(1, to) }
    // Where it begins from nothing it starts softly, or the eye sees a line there.
    else for (let step = 0; step <= 8; step++) { const t = step / 8, soft = fromOpacity === 0 ? t * (2 - t) * (t < 0.25 ? 0.6 + t * 1.6 : 1) : t; g.addColorStop(t, ends(t < 0.5 ? from : to, fromOpacity + (toOpacity - fromOpacity) * soft)) }
    ctx.fillStyle = g
  }
  ctx.fill(outline)
  if (item.stroke && item.stroke.width > 0) {
    ctx.lineJoin = 'round'
    ctx.lineWidth = (item.stroke.width * ctx.canvas.width) / 480
    ctx.strokeStyle = item.stroke.color
    ctx.stroke(outline)
  }
  ctx.restore()
}
/** An effect layer redraws everything painted so far through its filter. */
function drawLayer(ctx: Context, item: LayerItem) {
  ctx.save()
  ctx.globalAlpha = (item.props?.opacity ?? 100) / 100
  ctx.filter = layerFilter(item.effect, item.amount, ctx.canvas.height)
  ctx.drawImage(ctx.canvas, 0, 0)
  ctx.restore()
}
/** The picture with its key colour made see-through, drawn at the size it will be shown. */
function keyedPicture(img: Picture, width: number, height: number, key: NonNullable<Props['chroma']>, frameW: number, frameH: number) {
  // Never key more pixels than the frame can show.
  const scale = Math.min(1, (frameW * 2) / Math.max(1, width), (frameH * 2) / Math.max(1, height))
  const sw = Math.max(1, Math.round(width * scale)), sh = Math.max(1, Math.round(height * scale))
  const { canvas, c } = scratch('a', sw, sh)
  c.drawImage(img, 0, 0, sw, sh)
  try {
    const data = c.getImageData(0, 0, sw, sh)
    keyPixels(data.data, hexToRgb(key.color), key.tolerance, key.softness)
    c.putImageData(data, 0, 0)
  } catch {
    // A picture the browser will not let us read is shown as it is.
  }
  return { canvas }
}
/** The moment of its file that a picture shows. A player says so itself, since it can be a little off the clock while it plays. */
export const momentOf = (item: Item, img: Picture, time: number) =>
  !isClip(item) ? 0 : 'currentTime' in img ? img.currentTime : timelineToSource(item, Math.min(time, item.start + item.length - 0.001))
/** Whether the outline a picture is cut out with is still being fetched. */
export function outlineComing(doc: EditDocument, time: number, source: (id: string) => Picture | undefined) {
  return frameLayers(doc, time).some(({ item }) => {
    const [img, media] = [source(item.id), mediaById(doc, item.media)]
    return !!item.props?.behind && !!img && !!media && outlineAt(media.path, momentOf(item, img, time), item.props.behind) === 'coming'
  })
}
/** How large an item is drawn at its largest, against how it fills the frame. It is the same all the while it is shown, so nothing is measured again as it grows. */
function largest(item: Item) {
  const scales = [item.props?.scale ?? 100, ...(item.props?.keys?.scale ?? []).map(key => Number(key.v)).filter(Number.isFinite)]
  return Math.max(1, ...scales.map(scale => scale / 100))
}
/** How large a picture is worked on: never more pixels than the frame can show or than it has itself, unless the frame asks for them. */
function working(item: Item, iw: number, ih: number, fill: number, frameW: number, frameH: number): [number, number] {
  const scale = Math.min(Math.max(1, fill), fill * largest(item), (frameW * 2) / iw, (frameH * 2) / ih)
  return [Math.max(1, Math.round(iw * scale)), Math.max(1, Math.round(ih * scale))]
}
/** What shows around the person: nothing, a color, or their own background, sharp or out of focus. */
function roomBehind(room: Picture, sw: number, sh: number, behind: Behind): Picture | undefined {
  if (behind.with === 'below') return undefined
  if (behind.with === 'own') return room
  const { canvas, c } = scratch('p', sw, sh)
  if (behind.with === 'blur') {
    // Drawn a little larger, or the blur would fade out towards the edges of the picture.
    const far = Math.min(sw, sh) * 0.03
    c.filter = `blur(${far}px)`
    c.drawImage(room, -far * 2, -far * 2, sw + far * 4, sh + far * 4)
    c.filter = 'none'
  } else {
    c.fillStyle = behind.with
    c.fillRect(0, 0, sw, sh)
  }
  return canvas
}
/** The person in front of what is around them, as one picture. */
function together(room: Picture | undefined, person: HTMLCanvasElement) {
  if (!room) return person
  const { canvas, c } = scratch('bent', person.width, person.height)
  c.drawImage(room, 0, 0, person.width, person.height)
  c.drawImage(person, 0, 0)
  return canvas
}
export { captionLines } from './edit-caption-canvas.ts'

/** Something that stands behind the person: it is drawn into the picture of that person, so it moves and grows with it. */
function drawTucked(ctx: Context, doc: EditDocument, item: Item, time: number, source: (id: string) => Picture | undefined) {
  if (isShape(item)) return drawn(ctx, doc, item, time, !item.stroke?.width, drawShape)
  if (isText(item)) return drawn(ctx, doc, item, time, false, (c, now) => drawTitle(c, now, item, time - item.start))
  const img = source(item.id)
  if (!img || ('readyState' in img && img.readyState < 2)) return
  const [iw, ih] = pictureSize(img), { width: w, height: h } = ctx.canvas
  if (!iw || !ih) return
  const p = shownAt(doc, item, time).item.props ?? {}, zoom = p.fit ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih)
  const shown = p.grade ? gradePicture(img, ...working(item, iw, ih, zoom, w, h), p.grade, 'tucked') : img
  drawn(ctx, doc, item, time, true, (c, now) => {
    c.save()
    transform(c, now)
    c.filter = [colorFilter(p), softness(p, h)].filter(Boolean).join(' ')
    c.drawImage(shown, -iw * zoom / 2, -ih * zoom / 2, iw * zoom, ih * zoom)
    c.restore()
  })
}

/** The captions that show in the video. A track with hidden captions has none here. */
export function captionMap(doc: EditDocument) {
  return new Map(doc.tracks.filter((t) => !t.captionsHidden).map((t) => [t.id, shownCues(doc, t.id)]))
}
export function paint(
  ctx: Context,
  doc: EditDocument,
  time: number,
  source: (id: string) => Picture | undefined,
  cues: ReturnType<typeof captionMap>,
  original = false,
  artwork: ReadonlyMap<string, ImageBitmap> = new Map(),
) {
  const { width: w, height: h } = ctx.canvas
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  const every = frameLayers(doc, time)
  // What stands behind the person is drawn with the picture of that person, not as a layer of its own.
  // While one shot fades into the next, it is in both of them.
  const host = original ? undefined : every.filter(({ item }) => item.props?.behind && !item.props.tuck).at(-1)?.item
  const hosts = host ? every.filter(({ item }) => item.track === host.track && item.props?.behind && !item.props.tuck).map(({ item }) => item) : []
  const layers = host ? every.filter(({ item }) => !item.props?.tuck) : every
  const showing = (item: Item) => active(item, time) && !doc.tracks.find((t) => t.id === item.track)?.hidden
  // A drawn background is behind every picture, whichever track it is on.
  for (const item of doc.items) if (isText(item) && graphicOf(item.props?.sticker)?.back && showing(item)) {
    ctx.save()
    ctx.globalAlpha = (shownAt(doc, item, time).item.props?.opacity ?? 100) / 100
    drawBackground(ctx, item.props!.sticker!, item.props!.parts)
    ctx.restore()
  }
  for (const { item, progress: f, outgoing } of layers) {
    let img = source(item.id)
    if (!img) continue
    const [iw, ih] = pictureSize(img)
    if (!iw || !ih || ('readyState' in img && img.readyState < 2)) continue
    const t = time - item.start
    // Colors, effects and what is cut out are the same all the while the shutter is open; only the place is not.
    const p = shownAt(doc, item, time).item.props ?? {}
    const effects = original ? [] : item.effects.filter(fx => !p.fxOff?.includes(fx))
    const strength = (p.intensity ?? 100) / 100
    const power = (fx: string) => (p.fx?.[fx] ?? p.intensity ?? 100) / 100
    const kind = item.transition?.kind
    ctx.save()
    if (outgoing) ctx.translate(-outgoing * w, 0)
    if (f < 1) enterWith(ctx, kind, f, p.direction)
    if (p.fit && f < 1) {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, w, h)
    }
    const drift = effectDrift(effects, power, t, item.length)
    const fill = p.fit ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih)
    const zoom =
      fill *
      drift.zoom *
      (kind === 'quick-zoom' ? 1 + 0.4 * (1 - f) : 1)
    const blurs = [effectFilter(effects, power, t, h), kind === 'blur' && f < 1 ? 'blur(' + (1 - f) * 20 + 'px)' : '', softness(p, h)].filter(Boolean).join(' ')
    const filter = [original ? '' : colorFilter(p), blurs].filter(Boolean).join(' ')
    const key = original ? undefined : p.chroma
    const behind = original ? undefined : p.behind
    const outline = behind && outlineAt(mediaById(doc, item.media)?.path ?? '', momentOf(item, img, time), behind)
    const area = working(item, iw, ih, fill, w, h)
    if (p.repair && !original && area[0]>=4 && area[1]>=4) {
      const [sw,sh]=area, {canvas,c}=scratch('repair',sw,sh)
      c.drawImage(img,0,0,sw,sh)
      const centre=p.repair.track?pointsAt(p.repair.track,t)[0]:p.repair
      const rw=Math.min(sw,Math.ceil(sw*p.repair.size/100)+2), rh=Math.min(sh,Math.ceil(sh*p.repair.size/100)+2)
      const x=Math.max(0,Math.min(sw-rw,Math.round(sw*centre.x/100-rw/2)))
      const y=Math.max(0,Math.min(sh-rh,Math.round(sh*centre.y/100-rh/2)))
      if(p.repair.donor)clonePatch(c,x,y,rw,rh,{
        x:p.repair.donor.x+centre.x-p.repair.x,
        y:p.repair.donor.y+centre.y-p.repair.y
      })
      else {
        const patch=c.getImageData(x,y,rw,rh)
        repair(patch.data,rw,rh)
        c.putImageData(patch,x,y)
      }
      img=canvas
    }
    const cut = outline && outline !== 'coming' ? outline : undefined
    const graded = (grade: Props['grade'], name: string): Picture => grade && !original ? gradePicture(img, ...area, grade, name, cut ? undefined : key) : img
    const picture = graded(p.grade, 'picture'), room = cut && behind!.with !== 'below' ? graded(p.roomGrade, 'room') : picture
    // What stands behind the person goes between them and their room, so those two are drawn apart.
    const tucked = hosts.includes(item) ? doc.items.filter(other => other.props?.tuck && showing(other)) : []
    const person = cut && cutOut(picture, cut, ...area, (behind!.repair ?? 0) / 100), around = cut && roomBehind(room, ...area, behind!)
    const keyed = person ? tucked.length ? person : together(around, person)
      : key && !p.grade ? keyedPicture(picture, iw * zoom, ih * zoom, key, w, h).canvas : picture === img ? undefined : picture
    const bend = (from: Picture) => bendPicture(from, iw * zoom, ih * zoom, w, h, effects, power, t) ?? from
    /** Drawn one on the other: pictures in the space of this one, and what stands behind, in the space of the frame. */
    const coats: { picture: Picture; frame?: boolean; blend?: Props['blend'] }[] = []
    if (tucked.length) {
      if (around) {
        const bent = bend(around)
        // The next picture is bent on the same canvas.
        if (bent === around) coats.push({ picture: around })
        else { const { canvas, c } = scratch('bent', (bent as HTMLCanvasElement).width, (bent as HTMLCanvasElement).height); c.drawImage(bent, 0, 0); coats.push({ picture: canvas }) }
      }
      // What blends does so with the room, so it is a coat of its own. The rest share one until then.
      const sharp = Math.min(2, largest(item)), between: typeof coats = []
      let shared: Context | undefined
      for (const other of tucked) {
        const blend = other.props?.blend
        if (blend || !shared) {
          const { canvas, c } = scratch(`tucked-${between.length}`, Math.round(w * sharp), Math.round(h * sharp))
          between.push({ picture: canvas, frame: true, blend })
          if (blend) { drawTucked(c, doc, { ...other, props: { ...other.props, blend: undefined } } as Item, time, source); shared = undefined; continue }
          shared = c
        }
        drawTucked(shared, doc, other, time, source)
      }
      // Until the person is outlined, it stands in front of them rather than nowhere.
      if (person) coats.push(...between, { picture: bend(person) })
      else coats.push({ picture: bend(keyed ?? img) }, ...between)
    } else coats.push({ picture: bend(keyed ?? img) })
    /** A color look that is not at its full strength lies over the picture as it was. */
    const part = !original && !!p.filter && strength < 1
    drawn(ctx, doc, item, time, !effects.length, (ctx, now) => {
    ctx.save()
    transform(ctx, now)
    if (p.crop) {
      ctx.beginPath()
      ctx.rect(-w * (0.5 - p.crop / 100), -h * (0.5 - p.crop / 100), w * (1 - p.crop / 50), h * (1 - p.crop / 50))
      ctx.clip()
    }
    const draw = (c: Context) => {
      c.save()
      c.translate(drift.x * w, drift.y * h)
      c.rotate(drift.turn)
      for (const coat of coats) {
        if (coat.frame) {
          c.filter = 'none'
          c.globalCompositeOperation = (coat.blend ?? 'source-over') as GlobalCompositeOperation
          c.drawImage(coat.picture, -w * drift.zoom / 2, -h * drift.zoom / 2, w * drift.zoom, h * drift.zoom)
          c.globalCompositeOperation = 'source-over'
          continue
        }
        const put = (how: string) => { c.filter = how || 'none'; c.drawImage(coat.picture, (-iw * zoom) / 2, (-ih * zoom) / 2, iw * zoom, ih * zoom) }
        if (part) { put(blurs); c.globalAlpha = strength }
        put(filter)
        if (part) c.globalAlpha = 1
      }
      c.restore()
    }
    /** Several coats are put together first, or what lies under them would show through where the item is see-through. */
    const aside = (which: 'b' | 'flat') => {
      const made = scratch(which, w, h)
      made.c.setTransform(ctx.getTransform())
      draw(made.c)
      return made
    }
    const lay = (canvas: HTMLCanvasElement) => {
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.filter = 'none'
      ctx.drawImage(canvas, 0, 0)
      ctx.restore()
    }
    const mask = original ? undefined : p.mask
    const hardMask = mask && mask.shape !== 'text' && !mask.feather
    if (hardMask) {
      const path = maskPath(mask, w, h)
      if (mask.invert) path.rect(-w * 4, -h * 4, w * 8, h * 8)
      ctx.clip(path, mask.invert ? 'evenodd' : 'nonzero')
    }
    if (mask && !hardMask) {
      // A feathered or text mask: draw the picture aside, cut it to the mask, then lay it down.
      const { canvas, c: o } = aside('b')
      o.filter = 'none'
      o.globalCompositeOperation = mask.invert ? 'destination-out' : 'destination-in'
      if (mask.feather) o.filter = 'blur(' + (mask.feather / 100) * 0.08 * Math.min(w, h) + 'px)'
      if (mask.shape === 'text') {
        o.save()
        o.translate((mask.x / 100) * w, (mask.y / 100) * h)
        o.rotate((mask.rotation * Math.PI) / 180)
        o.font = '900 ' + (h * mask.size) / 100 + 'px Arial'
        o.textAlign = 'center'
        o.textBaseline = 'middle'
        o.fillStyle = '#fff'
        o.fillText(mask.text ?? 'TEXT', 0, 0, w * 1.5)
        o.restore()
      } else o.fill(maskPath(mask, w, h))
      lay(canvas)
    } else if (part || coats.length > 1) lay(aside('flat').canvas)
    else draw(ctx)
    ctx.filter = 'none'
    for (const fx of effects) drawOverlay(ctx, fx, power(fx), w, h, time, t, item.length)
    ctx.restore()
    })
    if (item.kind === 'clip' && item.design?.length) {
      const frame = captionDimensions(doc.format)
      ctx.globalAlpha *= (item.props?.opacity ?? 100) / 100
      ctx.scale(w / frame.width, h / frame.height)
      paintDesign(ctx, layoutDesign(ctx, item.design, doc.format, artwork))
    }
    ctx.restore()
    finishWith(ctx, kind, f)
  }
  if (!original) for (const item of doc.items.filter(isLayer)) if (showing(item)) drawLayer(ctx, shownAt(doc, item, time).item as LayerItem)
  for (const item of doc.items.filter(isShape)) if (showing(item) && !(host && item.props?.tuck)) drawn(ctx, doc, item, time, !item.stroke?.width, drawShape)
  for (const item of doc.items.filter(isText)) if (showing(item) && !(host && item.props?.tuck) && !graphicOf(item.props?.sticker)?.back) drawn(ctx, doc, item, time, false, (c, now) => drawTitle(c, now, item, time - item.start))
  const activeCue = (track: string) => cues.get(track)?.find(c => time >= c.start && time < c.end)
  const captionLayer = [...layers].reverse().find(layer => activeCue(layer.item.track))
  const cue = captionLayer ? activeCue(captionLayer.item.track) :
    doc.tracks.filter(t=>!t.hidden).map(t=>activeCue(t.id)).find(Boolean)
  // Words of a sound alone look as that sound says, when it says anything.
  const voice = captionLayer || !cue ? undefined : doc.items.find(item => item.kind === 'audio' && active(item, time) && Object.keys(item.props ?? {}).some(key => key.startsWith('caption')) && activeCue(item.track) === cue)
  const look = (captionLayer?.item ?? voice ?? layers.at(-1)?.item)?.props
  const mode = look?.caption ?? 'Highlight'
  // A card was asked for word by word, so it shows where captions are turned off too.
  if (!cue?.words || (mode === 'Off' && !cue.card)) return
  ctx.save()
  if (captionLayer) {
    const entering = captionLayer.item.transition?.kind === 'push'
    const above = layers[layers.indexOf(captionLayer) + 1]
    ctx.translate(w * ((entering ? 1 - captionLayer.progress : 0) - captionLayer.outgoing), 0)
    ctx.globalAlpha *= (entering ? 1 : captionLayer.progress) * (above?.item.transition?.kind === 'crossfade' ? 1 - above.progress : 1)
  }
  if (cue.card) {
    const { item, now, t, alpha, spoken, shade } = cardMoment(doc, { ...cue, card: cue.card, words: cue.words }, time)
    if (shade) drawShade(ctx, shade)
    ctx.globalAlpha *= alpha
    drawTitle(ctx, { item: now, hidden: 0, side: 'Left' }, item, t, spoken)
  } else drawCaption(ctx, cue.words, captionLook(look), time, cue.end, rowStarts(doc, cue.words))
  ctx.restore()
}
