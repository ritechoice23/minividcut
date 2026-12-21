import { active, frameLayers } from './edit-render.ts'
import { isLayer, isShape, isText, trackCaptions, type EditDocument, type Item, type LayerItem, type ShapeItem } from './edit-doc.ts'
import { gradientLine, layerFilter, polygonPoints } from './edit-elements.ts'
import { position, filters, stickers, symbols, type Props } from './edit-properties.ts'
import { layoutDesign, paintDesign } from './design-artwork.ts'
import { captionDimensions } from './caption-artwork.ts'
import { drawSticker } from './edit-stickers.ts'
type Context = CanvasRenderingContext2D
type Picture = HTMLVideoElement | HTMLImageElement

export function colorFilter(p: Props) {
  const look = filters[p.filter as keyof typeof filters]
  return [
    look,
    p.warmth ? 'sepia(' + Math.abs(p.warmth) / 150 + ') hue-rotate(' + (p.warmth < 0 ? 165 : 0) + 'deg)' : '',
    'contrast(' +
      (1 + (p.contrast ?? 0) / 100) +
      ') saturate(' +
      (1 + (p.saturation ?? 0) / 100) +
      ') brightness(' +
      (1 + (p.brightness ?? 0) / 100) +
      ')',
  ]
    .filter(Boolean)
    .join(' ')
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
  const style = p.title
  if (style === 'Lower third') ctx.translate(0, ctx.canvas.height * 0.3)
  if (style === 'Motion') ctx.translate(0, Math.max(0, 0.4 - t) * size)
  const font =
    p.font ?? (style === 'Editorial' || style === 'Journal' ? 'Georgia' : style === 'Typewriter' ? 'Consolas' : 'Arial')
  ctx.font = (style === 'Journal' ? 'italic ' : '') + (style === 'Editorial' ? '400 ' : '900 ') + size + 'px "' + font + '"'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.shadowColor = '#0008'
  ctx.shadowBlur = 8
  const text = p.sticker
    ? symbols[stickers.indexOf(p.sticker)]
    : style === 'Typewriter'
      ? item.text.slice(0, Math.ceil(t * 14))
      : item.text
  if(p.sticker==='Badge'){
    const width=Math.min(ctx.measureText(item.text).width,ctx.canvas.width*.55)+size
    ctx.fillStyle=p.color??'#28422d'
    ctx.beginPath();ctx.roundRect(-width/2,-size*.8,width,size*1.6,size*.62);ctx.fill()
    ctx.shadowBlur=0;ctx.fillStyle='#ffffff';ctx.fillText(item.text,0,0,width-size)
  } else if (p.sticker && drawSticker(ctx, p.sticker, size, item.text)) {
    // Drawn from shapes, not a font glyph.
  } else {
    const lines = text.split('\n')
    lines.forEach((line, n) => {
      const y = (n - (lines.length - 1) / 2) * size * 1.13
      const limit = ctx.canvas.width * 0.9
      if (style === 'Highlight' || style === 'Callout') {
        const w = Math.min(limit, ctx.measureText(line).width) + size * 0.4
        ctx.fillStyle = style === 'Highlight' ? '#cefa72' : '#161715'
        ctx.fillRect(-w / 2, y - 0.6 * size, w, size * 1.2)
      }
      ctx.fillStyle = p.color ?? (style === 'Highlight' ? '#161715' : 'white')
      ctx.fillText(line, 0, y, limit)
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
  ctx.beginPath()
  if (item.shape === 'rectangle') {
    const r = (Math.min(w, h) * item.corner) / 100
    if (r > 0) ctx.roundRect(-w / 2, -h / 2, w, h, r)
    else ctx.rect(-w / 2, -h / 2, w, h)
  } else if (item.shape === 'ellipse') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
  else {
    polygonPoints(item.sides, w, h, item.shape === 'star').forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.closePath()
  }
  if (item.fill.kind === 'solid') ctx.fillStyle = item.fill.color
  else {
    const [x0, y0, x1, y1] = gradientLine(item.fill.angle, w, h)
    const g = ctx.createLinearGradient(x0, y0, x1, y1)
    g.addColorStop(0, item.fill.from)
    g.addColorStop(1, item.fill.to)
    ctx.fillStyle = g
  }
  ctx.fill()
  if (item.stroke && item.stroke.width > 0) {
    ctx.lineJoin = 'round'
    ctx.lineWidth = (item.stroke.width * ctx.canvas.width) / 480
    ctx.strokeStyle = item.stroke.color
    ctx.stroke()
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
export function captionMap(doc: EditDocument) {
  return new Map(doc.tracks.map((t) => [t.id, trackCaptions(doc, t.id)]))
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
  for (const { item, progress: f, outgoing } of layers) {
    const img = source(item.id)
    if (!img) continue
    const iw = 'videoWidth' in img ? img.videoWidth : img.naturalWidth
    const ih = 'videoHeight' in img ? img.videoHeight : img.naturalHeight
    if (!iw || !ih || ('readyState' in img && img.readyState < 2)) continue
    const p = item.props ?? {},
      t = time - item.start
    const effects = original ? [] : item.effects.filter(fx => !p.fxOff?.includes(fx))
    const strength = (p.intensity ?? 100) / 100
    const power = (fx: string) => (p.fx?.[fx] ?? p.intensity ?? 100) / 100
    const kind = item.transition?.kind
    ctx.save()
    if (outgoing) ctx.translate(-outgoing * w, 0)
    if (f < 1) {
      if (kind === 'swipe' || kind === 'iris' || kind === 'diagonal') {
        ctx.beginPath()
        if (kind === 'iris') ctx.arc(w / 2, h / 2, (Math.hypot(w, h) * f) / 2, 0, Math.PI * 2)
        else if (kind === 'diagonal') {
          ctx.moveTo(w, 0)
          ctx.lineTo(w * 1.3 * (1 - f), 0)
          ctx.lineTo(w * (1 - 1.3 * f), h)
          ctx.lineTo(w, h)
        } else if (p.direction === 'Right') ctx.rect(0, 0, w * f, h)
        else if (p.direction === 'Up' || p.direction === 'Down')
          ctx.rect(0, p.direction === 'Up' ? h * (1 - f) : 0, w, h * f)
        else ctx.rect(w * (1 - f), 0, w * f, h)
        ctx.clip()
      } else if (kind === 'push') ctx.translate((1 - f) * w, 0)
      else if (kind === 'dip-black') {
        ctx.fillStyle = 'black'
        ctx.globalAlpha = Math.min(1, 2 * f)
        ctx.fillRect(0, 0, w, h)
        ctx.globalAlpha = Math.max(0, 2 * f - 1)
      } else ctx.globalAlpha = f
    }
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
    const zoom =
      (p.fit ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih)) *
      (effects.includes('punch-in') ? 1 + 0.15 * power('punch-in') : 1) *
      (effects.includes('slow-zoom') ? 1 + (0.15 * power('slow-zoom') * t) / item.length : 1) *
      (kind === 'quick-zoom' ? 1 + 0.4 * (1 - f) : 1)
    const filter = [
      original ? '' : colorFilter(p),
      effects.includes('black-white') ? 'grayscale(' + power('black-white') + ')' : '',
      effects.includes('colour-pop')
        ? 'saturate(' + (1 + power('colour-pop') * 0.55) + ') contrast(' + (1 + power('colour-pop') * 0.15) + ')'
        : '',
      effects.includes('glow') ? 'brightness(' + (1 + power('glow') * 0.32) + ') blur(2px)' : '',
      kind === 'blur' && f < 1 ? 'blur(' + (1 - f) * 20 + 'px)' : '',
    ]
      .filter(Boolean)
      .join(' ')
    const draw = () => ctx.drawImage(img, (-iw * zoom) / 2, (-ih * zoom) / 2, iw * zoom, ih * zoom)
    if (!original && p.filter && strength < 1) {
      draw()
      ctx.globalAlpha *= strength
    }
    ctx.filter = filter || 'none'
    draw()
    ctx.filter = 'none'
    for (const fx of effects) {
      if (fx === 'leak' || fx === 'vignette') {
        const g =
          fx === 'leak'
            ? ctx.createLinearGradient(-w / 2, 0, 0, 0)
            : ctx.createRadialGradient(0, 0, h * 0.12, 0, 0, Math.hypot(w, h) / 2)
        g.addColorStop(0, fx === 'leak' ? '#ff7427bf' : 'transparent')
        g.addColorStop(1, fx === 'leak' ? 'transparent' : '#000c')
        ctx.fillStyle = g
        ctx.save()
        ctx.globalAlpha *= power(fx)
        ctx.fillRect(-w / 2, -h / 2, w, h)
        ctx.restore()
      }
      if (fx === 'grain') {
        let seed = Math.floor(time * 30) + 1
        const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
        ctx.fillStyle = 'rgba(255,255,255,' + power('grain') * 0.28 + ')'
        for (let j = 0; j < 5000; j++) ctx.fillRect((rand() - 0.5) * w, (rand() - 0.5) * h, 2, 2)
      }
    }
    ctx.restore()
    if (item.kind === 'clip' && item.design?.length) {
      const frame = captionDimensions(doc.format)
      ctx.globalAlpha *= (p.opacity ?? 100) / 100
      ctx.scale(w / frame.width, h / frame.height)
      paintDesign(ctx, layoutDesign(ctx, item.design, doc.format, artwork))
    }
    ctx.restore()
  }
  const showing = (item: Item) => active(item, time) && !doc.tracks.find((t) => t.id === item.track)?.hidden
  if (!original) for (const item of doc.items.filter(isLayer)) if (showing(item)) drawLayer(ctx, item, time)
  for (const item of doc.items.filter(isShape)) if (showing(item)) drawShape(ctx, item, time)
  for (const item of doc.items.filter(isText)) if (showing(item)) drawTitle(ctx, item, time)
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
  const words = cue.words.filter((word) => mode !== 'Word by word' || (time >= word.start && time < word.end))
  // Minimal is quieter than the rest: smaller, regular weight, a thin shadow and no highlight.
  const minimal = mode === 'Minimal'
  const size = h * (minimal ? 0.041 : 0.052)
  ctx.font = (minimal ? '400 ' : 'bold ') + size + 'px ' + (mode === 'Serif' ? 'Georgia' : 'Arial')
  ctx.textBaseline = 'middle'
  const width = words.reduce((sum, word) => sum + ctx.measureText(word.text.trim() + ' ').width, 0)
  ctx.translate(w / 2, h * 0.84)
  const scale = Math.min(1, (w * 0.92) / width)
  ctx.scale(scale, scale)
  let x = -width / 2
  if (mode === 'Soft box') {
    ctx.fillStyle = '#111c'
    ctx.fillRect(x - size * 0.2, -size * 0.75, width + size * 0.4, size * 1.5)
  }
  for (const word of words) {
    const str = word.text.trim() + ' '
    ctx.shadowColor = minimal ? '#0009' : '#000'
    ctx.shadowBlur = minimal ? 3 : 7
    ctx.fillStyle =
      mode === 'Bold yellow'
        ? '#ffda55'
        : mode === 'Highlight' && time >= word.start && time < word.end
          ? '#cefa72'
          : 'white'
    ctx.fillText(str, x, 0)
    x += ctx.measureText(str).width
  }
  ctx.restore()
}
