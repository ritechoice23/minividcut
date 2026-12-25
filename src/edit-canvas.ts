import { active, frameLayers } from './edit-render.ts'
import { isClip, isLayer, isShape, isText, mediaById, timelineToSource, trackCaptions, type EditDocument, type Item, type LayerItem, type ShapeItem } from './edit-doc.ts'
import { gradientLine, layerFilter, polygonPoints } from './edit-elements.ts'
import { hexToRgb, keyPixels } from './edit-chroma.ts'
import type { Behind, Mask } from './edit-properties.ts'
import { outlineAt } from './edit-outline.ts'
import { colorFilter, position, stickers, symbols, type Props } from './edit-properties.ts'
import { layoutDesign, paintDesign } from './design-artwork.ts'
import { captionDimensions } from './caption-artwork.ts'
import { bendPicture, drawOverlay, effectDrift, effectFilter } from './edit-effect-canvas.ts'
import { enterWith, finishWith } from './edit-transition-canvas.ts'
import { shapeOutline } from './edit-shapes.ts'
import { drawCaption } from './edit-caption-canvas.ts'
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
function scratch(which: 'a' | 'b' | 'p', width: number, height: number) {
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

function transform(ctx: Context, item: Item, t: number) {
  const p = item.props ?? {}
  const m = position(p, t)
  const ramp = Math.min(1, t / 0.35)
  const scale = (m.scale / 100) * (p.animation === 'Pop' ? 0.65 + 0.35 * ramp : 1)
  ctx.translate(
    ctx.canvas.width * (0.5 + m.x / 100),
    ctx.canvas.height * (0.5 + m.y / 100 + (p.animation === 'Rise' ? (1 - ramp) * 0.1 : 0)),
  )
  ctx.rotate((m.rotation * Math.PI) / 180)
  ctx.scale(scale, scale)
  ctx.globalAlpha *= (m.opacity / 100) * (p.animation === 'Fade' ? ramp : 1)
  ctx.globalCompositeOperation = (p.blend ?? 'source-over') as GlobalCompositeOperation
}
function drawTitle(ctx: Context, item: Extract<Item, { kind: 'text' }>, time: number) {
  const p = item.props ?? {}
  const t = time - item.start
  ctx.save()
  transform(ctx, item, t)
  const size = ((p.size ?? 56) * ctx.canvas.height) / 480
  // A sticker is drawn, so no title style applies to it.
  const look = p.sticker ? titleLook() : titleLook(p.title)
  if (look.lower) ctx.translate(0, ctx.canvas.height * look.lower)
  if (look.slide) ctx.translate(0, Math.max(0, 0.4 - t) * size)
  const weight = p.weight ? { Light: '300', Regular: '400', Bold: '700', Black: '900' }[p.weight] : String(look.weight ?? 900)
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
    lines.forEach((line, n) => {
      const y = (n - (lines.length - 1) / 2) * size * (look.box ? 1.26 : 1.13)
      const wide = Math.min(limit, ctx.measureText(line).width)
      if (look.box && line) {
        const pad = size * (look.box.corner && look.box.corner > 0.3 ? 0.45 : look.box.edge ? 0.35 : 0.2)
        const w = wide + pad * 2
        box(leftOf(w, pad), y, w, size * 1.2, look.box.color, look.box.corner)
        if (look.box.edge) box(leftOf(w, pad), y, size * 0.12, size * 1.2, look.box.edge)
      }
      if (p.boxOpacity) {
        const w = wide + size * 0.6
        ctx.save()
        ctx.shadowBlur = 0
        ctx.globalAlpha *= p.boxOpacity / 100
        box(leftOf(w, size * 0.3), y, w, size * 1.24, p.boxColor ?? '#000000', 0.2)
        ctx.restore()
      }
      const outline = p.outline ? { width: (p.outline / 50) * size, color: p.outlineColor ?? '#000000' }
        : look.outline ? { width: (look.outline.width / 50) * size, color: look.outline.hollow ? p.color ?? look.outline.color : look.outline.color } : undefined
      if (look.drop) {
        ctx.save()
        ctx.shadowBlur = 0
        ctx.fillStyle = look.drop
        ctx.fillText(line, anchor + size * 0.07, y + size * 0.07, limit)
        ctx.restore()
      }
      if (outline) {
        ctx.save()
        ctx.shadowBlur = 0
        ctx.lineJoin = 'round'
        ctx.lineWidth = outline.width
        ctx.strokeStyle = outline.color
        ctx.strokeText(line, anchor, y, limit)
        ctx.restore()
      }
      if (look.outline?.hollow && !p.outline) return
      if (look.glow) {
        ctx.save()
        ctx.shadowColor = look.glow
        ctx.fillStyle = look.glow
        for (const spread of [0.55, 0.25]) { ctx.shadowBlur = size * spread; ctx.fillText(line, anchor, y, limit) }
        ctx.restore()
      }
      if (look.blend && !p.color) {
        const across = ctx.createLinearGradient(0, y - size * 0.45, 0, y + size * 0.45)
        across.addColorStop(0, look.blend[0])
        across.addColorStop(1, look.blend[1])
        ctx.fillStyle = across
      } else ctx.fillStyle = p.color ?? look.color ?? 'white'
      ctx.fillText(line, anchor, y, limit)
      if (look.rule && n === lines.length - 1) box(leftOf(wide, 0), y + size * 0.66, wide, size * 0.1, look.rule)
    })
  }
  ctx.restore()
}
function drawShape(ctx: Context, item: ShapeItem, time: number) {
  const t = time - item.start
  const w = (ctx.canvas.width * item.width) / 100
  const h = (ctx.canvas.width * item.height) / 100
  ctx.save()
  transform(ctx, item, t)
  const outline = new Path2D(shapeOutline(item.shape, w, h, item.sides, item.corner))
  if (item.fill.kind === 'solid') ctx.fillStyle = item.fill.color
  else {
    const [x0, y0, x1, y1] = gradientLine(item.fill.angle, w, h)
    const g = ctx.createLinearGradient(x0, y0, x1, y1)
    g.addColorStop(0, item.fill.from)
    g.addColorStop(1, item.fill.to)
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
function drawLayer(ctx: Context, item: LayerItem, time: number) {
  const m = position(item.props ?? {}, time - item.start)
  ctx.save()
  ctx.globalAlpha = m.opacity / 100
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
/** The person alone, on nothing, on a color or on their own background out of focus. */
function cutPerson(img: Picture, outline: HTMLCanvasElement, width: number, height: number, behind: Behind, frameW: number, frameH: number) {
  const scale = Math.min(1, (frameW * 2) / Math.max(1, width), (frameH * 2) / Math.max(1, height))
  const sw = Math.max(1, Math.round(width * scale)), sh = Math.max(1, Math.round(height * scale))
  const { canvas, c } = scratch('p', sw, sh)
  c.drawImage(img, 0, 0, sw, sh)
  c.globalCompositeOperation = 'destination-in'
  c.drawImage(outline, 0, 0, sw, sh)
  c.globalCompositeOperation = 'destination-over'
  if (behind.with === 'blur') {
    // Drawn a little larger, or the blur would fade out towards the edges of the picture.
    const far = Math.min(sw, sh) * 0.03
    c.filter = `blur(${far}px)`
    c.drawImage(img, -far * 2, -far * 2, sw + far * 4, sh + far * 4)
    c.filter = 'none'
  } else if (behind.with !== 'below') {
    c.fillStyle = behind.with
    c.fillRect(0, 0, sw, sh)
  }
  c.globalCompositeOperation = 'source-over'
  return canvas
}
export { captionLines } from './edit-caption-canvas.ts'

/** The captions that show in the video. A track with hidden captions has none here. */
export function captionMap(doc: EditDocument) {
  return new Map(doc.tracks.filter((t) => !t.captionsHidden).map((t) => [t.id, trackCaptions(doc, t.id)]))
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
  const layers = frameLayers(doc, time)
  const showing = (item: Item) => active(item, time) && !doc.tracks.find((t) => t.id === item.track)?.hidden
  // A drawn background is behind every picture, whichever track it is on.
  for (const item of doc.items) if (isText(item) && graphicOf(item.props?.sticker)?.back && showing(item)) {
    ctx.save()
    ctx.globalAlpha = position(item.props!, time - item.start).opacity / 100 * (item.props!.animation === 'Fade' ? Math.min(1, (time - item.start) / 0.35) : 1)
    drawBackground(ctx, item.props!.sticker!, item.props!.parts)
    ctx.restore()
  }
  for (const { item, progress: f, outgoing } of layers) {
    const img = source(item.id)
    if (!img) continue
    const [iw, ih] = pictureSize(img)
    if (!iw || !ih || ('readyState' in img && img.readyState < 2)) continue
    const p = item.props ?? {},
      t = time - item.start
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
    ctx.save()
    transform(ctx, item, t)
    if (p.crop) {
      ctx.beginPath()
      ctx.rect(-w * (0.5 - p.crop / 100), -h * (0.5 - p.crop / 100), w * (1 - p.crop / 50), h * (1 - p.crop / 50))
      ctx.clip()
    }
    const drift = effectDrift(effects, power, t, item.length)
    const zoom =
      (p.fit ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih)) *
      drift.zoom *
      (kind === 'quick-zoom' ? 1 + 0.4 * (1 - f) : 1)
    const filter = [
      original ? '' : colorFilter(p),
      effectFilter(effects, power, t, h),
      kind === 'blur' && f < 1 ? 'blur(' + (1 - f) * 20 + 'px)' : '',
    ]
      .filter(Boolean)
      .join(' ')
    const key = original ? undefined : p.chroma
    const behind = original ? undefined : p.behind
    const outline = behind && outlineAt(mediaById(doc, item.media)?.path ?? '', momentOf(item, img, time), behind)
    const keyed = outline && outline !== 'coming' ? cutPerson(img, outline, iw * zoom, ih * zoom, behind, w, h)
      : key ? keyedPicture(img, iw * zoom, ih * zoom, key, w, h).canvas : undefined
    const shown = bendPicture(keyed ?? img, iw * zoom, ih * zoom, w, h, effects, power, t) ?? keyed ?? img
    const draw = (c: Context = ctx) => {
      c.save()
      c.translate(drift.x * w, drift.y * h)
      c.rotate(drift.turn)
      c.drawImage(shown, (-iw * zoom) / 2, (-ih * zoom) / 2, iw * zoom, ih * zoom)
      c.restore()
    }
    const mask = original ? undefined : p.mask
    const hardMask = mask && mask.shape !== 'text' && !mask.feather
    if (hardMask) {
      const path = maskPath(mask, w, h)
      if (mask.invert) path.rect(-w * 4, -h * 4, w * 8, h * 8)
      ctx.clip(path, mask.invert ? 'evenodd' : 'nonzero')
    }
    if (!original && p.filter && strength < 1) {
      draw()
      ctx.globalAlpha *= strength
    }
    if (mask && !hardMask) {
      // A feathered or text mask: draw the picture aside, cut it to the mask, then lay it down.
      const { canvas: aside, c: o } = scratch('b', w, h)
      o.setTransform(ctx.getTransform())
      o.filter = filter || 'none'
      draw(o)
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
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.filter = 'none'
      ctx.drawImage(aside, 0, 0)
      ctx.restore()
    } else {
      ctx.filter = filter || 'none'
      draw()
      ctx.filter = 'none'
    }
    for (const fx of effects) drawOverlay(ctx, fx, power(fx), w, h, time, t, item.length)
    ctx.restore()
    if (item.kind === 'clip' && item.design?.length) {
      const frame = captionDimensions(doc.format)
      ctx.globalAlpha *= (p.opacity ?? 100) / 100
      ctx.scale(w / frame.width, h / frame.height)
      paintDesign(ctx, layoutDesign(ctx, item.design, doc.format, artwork))
    }
    ctx.restore()
    finishWith(ctx, kind, f)
  }
  if (!original) for (const item of doc.items.filter(isLayer)) if (showing(item)) drawLayer(ctx, item, time)
  for (const item of doc.items.filter(isShape)) if (showing(item)) drawShape(ctx, item, time)
  for (const item of doc.items.filter(isText)) if (showing(item) && !graphicOf(item.props?.sticker)?.back) drawTitle(ctx, item, time)
  const activeCue = (track: string) => cues.get(track)?.find(c => time >= c.start && time < c.end)
  const captionLayer = [...layers].reverse().find(layer => activeCue(layer.item.track))
  const mode = (captionLayer ?? layers.at(-1))?.item.props?.caption ?? 'Highlight'
  const cue = captionLayer ? activeCue(captionLayer.item.track) :
    doc.tracks.filter(t=>!t.hidden).map(t=>activeCue(t.id)).find(Boolean)
  if (!cue?.words || mode === 'Off') return
  ctx.save()
  if (captionLayer) {
    const entering = captionLayer.item.transition?.kind === 'push'
    const above = layers[layers.indexOf(captionLayer) + 1]
    ctx.translate(w * ((entering ? 1 - captionLayer.progress : 0) - captionLayer.outgoing), 0)
    ctx.globalAlpha *= (entering ? 1 : captionLayer.progress) * (above?.item.transition?.kind === 'crossfade' ? 1 - above.progress : 1)
  }
  drawCaption(ctx, cue.words, captionLook((captionLayer ?? layers.at(-1))?.item.props), time)
  ctx.restore()
}
