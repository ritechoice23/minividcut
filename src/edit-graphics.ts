// The drawn graphics of the Elements panel. Each is made of named parts whose colors can be changed
// one by one, and is drawn from paths, so it is the same in the preview and in the exported file.
// A graphic on the timeline is a text item with its name in `sticker`.

type Context = CanvasRenderingContext2D
export type PartColors = Record<string, string>
export type Graphic = {
  name: string
  group: 'Christmas' | 'Buttons' | 'Backgrounds'
  /** Other words it is found by. */
  words: string
  parts: PartColors
  /** Whether it fills the frame behind everything else. */
  back?: true
  /** Whether it shows the words of its item. */
  label?: true
  /** Drawn in a space of 100 by 100; a background gets the size of the frame instead. */
  draw: (ctx: Context, color: PartColors, size: { width: number; height: number; text: string }) => void
}

const path = (ctx: Context, color: string, shape: string) => { ctx.fillStyle = color; ctx.fill(new Path2D(shape)) }
const dot = (ctx: Context, color: string, x: number, y: number, r: number) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill() }
const bar = (ctx: Context, color: string, x: number, y: number, w: number, h: number, r = 0) => { ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill() }
/** A fall of flakes or lights. The places are worked out, not drawn by chance, so every frame has the same ones. */
function scatter(ctx: Context, color: string, { width, height }: { width: number; height: number }) {
  const unit = Math.max(width, height) / 960
  ctx.globalAlpha *= 0.55
  const loose = (n: number) => { const value = Math.sin(n * 127.1 + 11.7) * 43758.5453; return value - Math.floor(value) }
  for (let n = 0; n < 60; n++) dot(ctx, color, loose(n) * width, ((n + loose(n + 400)) / 60) * height, (2 + n % 4) * unit)
}
function wash(ctx: Context, from: string, to: string, { width, height }: { width: number; height: number }) {
  const fill = ctx.createLinearGradient(0, 0, 0, height)
  fill.addColorStop(0, from); fill.addColorStop(1, to)
  ctx.fillStyle = fill
  ctx.fillRect(0, 0, width, height)
}

export const GRAPHICS: readonly Graphic[] = [
  {
    name: 'Christmas tree', group: 'Christmas', words: 'sticker emoji xmas holiday pine', parts: { Tree: '#2f7d4a', Star: '#ffd25e', Baubles: '#e5483b', Trunk: '#7a4d2c' },
    draw(ctx, c) {
      bar(ctx, c.Trunk, 44, 82, 12, 14)
      path(ctx, c.Tree, 'M50 12 72 42H62L80 64H68L88 86H12L32 64H20L38 42H28Z')
      path(ctx, c.Star, 'm50 2 3.4 7 7.6 1-5.6 5.3 1.4 7.6L50 19.2l-6.8 3.7 1.4-7.6L39 10l7.6-1Z')
      for (const [x, y] of [[45, 40], [60, 57], [36, 60], [50, 76], [73, 78]]) dot(ctx, c.Baubles, x, y, 4)
    },
  },
  {
    name: 'Bell', group: 'Christmas', words: 'sticker emoji xmas holiday jingle ring', parts: { Bell: '#f0b93a', Bow: '#d33c34', Clapper: '#9b6a17' },
    draw(ctx, c) {
      dot(ctx, c.Clapper, 50, 84, 8)
      path(ctx, c.Bell, 'M50 22c-20 0-25 17-25 34 0 12-5 17-11 24h72c-6-7-11-12-11-24 0-17-5-34-25-34Z')
      path(ctx, c.Bow, 'M50 21C38 4 20 7 23 18s18 9 27 3c9 6 24 8 27-3S62 4 50 21Z')
    },
  },
  {
    name: 'Gift', group: 'Christmas', words: 'sticker emoji xmas holiday present box birthday', parts: { Box: '#c93a34', Lid: '#e1524a', Ribbon: '#ffe3a0' },
    draw(ctx, c) {
      bar(ctx, c.Box, 17, 46, 66, 46, 4)
      bar(ctx, c.Lid, 12, 32, 76, 17, 4)
      path(ctx, c.Ribbon, 'M44 32h12v60H44zM50 32C30 34 20 14 32 11s17 13 18 21c1-8 6-24 18-21s2 23-18 21Z')
    },
  },
  {
    name: 'Santa', group: 'Christmas', words: 'sticker emoji xmas holiday father claus', parts: { Hat: '#d23b33', Beard: '#fff8ec', Face: '#e8b08a' },
    draw(ctx, c) {
      dot(ctx, c.Face, 50, 53, 24)
      path(ctx, c.Hat, 'M24 40C28 10 62 2 84 34L76 40Z')
      bar(ctx, c.Beard, 20, 35, 60, 11, 5.5)
      dot(ctx, c.Beard, 85, 37, 7)
      path(ctx, c.Beard, 'M24 56c0 28 12 40 26 40s26-12 26-40c-8 6-14 4-26 4s-18 2-26-4Z')
      dot(ctx, '#2b211c', 41, 52, 2.6); dot(ctx, '#2b211c', 59, 52, 2.6); dot(ctx, '#d9826a', 50, 59, 4)
      ctx.strokeStyle = '#a24a3b'; ctx.lineWidth = 2.5
      ctx.stroke(new Path2D('M43 70q7 6 14 0'))
    },
  },
  {
    name: 'Subscribe', group: 'Buttons', words: 'button sticker follow channel red', parts: { Button: '#e2382f', Label: '#ffffff' }, label: true,
    draw(ctx, c, { text }) {
      bar(ctx, c.Button, 2, 32, 96, 36, 18)
      ctx.fillStyle = c.Label
      ctx.font = '700 15.5px "Segoe UI", Arial, sans-serif'
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText(text.split('\n')[0], 50, 50.5, 80)
    },
  },
  {
    name: 'Like', group: 'Buttons', words: 'button sticker thumb up', parts: { Button: '#2b6fe0', Hand: '#ffffff' },
    draw(ctx, c) {
      bar(ctx, c.Button, 14, 30, 72, 40, 20)
      path(ctx, c.Hand, 'M39 48h6v14h-6zM47 48l6-11c5 0 4 5 3 9h8c3 0 4 2 3 5l-3 9c-.5 1.5-1.5 2-3 2H47Z')
    },
  },
  {
    name: 'Snowy night', group: 'Backgrounds', words: 'background backdrop christmas xmas winter snow sky blue', parts: { Top: '#17233f', Bottom: '#5c7ba6', Snow: '#ffffff', Hills: '#eef4f8' }, back: true,
    draw(ctx, c, size) {
      const { width: w, height: h } = size
      wash(ctx, c.Top, c.Bottom, size)
      ctx.save(); scatter(ctx, c.Snow, size); ctx.restore()
      ctx.fillStyle = c.Hills
      ctx.beginPath(); ctx.moveTo(0, h * 0.87); ctx.quadraticCurveTo(w * 0.25, h * 0.76, w * 0.5, h * 0.85); ctx.quadraticCurveTo(w * 0.75, h * 0.93, w, h * 0.81); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.fill()
    },
  },
  {
    name: 'Red paper', group: 'Backgrounds', words: 'background backdrop christmas xmas wrapping warm', parts: { Top: '#7c1f1f', Bottom: '#b5352f', Dots: '#ffffff' }, back: true,
    draw(ctx, c, size) { wash(ctx, c.Top, c.Bottom, size); ctx.save(); scatter(ctx, c.Dots, size); ctx.restore() },
  },
]

export const graphicOf = (name: string | undefined) => name === undefined ? undefined : GRAPHICS.find(graphic => graphic.name === name)

/** The changed part colors of a graphic, or nothing when they are not colors of its parts. */
export function parseParts(value: unknown): PartColors | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length > 20 || entries.some(([name, color]) => !/^[A-Za-z ]{1,24}$/.test(name) || typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))) return undefined
  return Object.fromEntries(entries) as PartColors
}

/** Draws a graphic around the origin. `radius` is half its height. Returns false when there is none of that name. */
export function drawGraphic(ctx: Context, name: string, radius: number, text: string, parts?: PartColors): boolean {
  const graphic = graphicOf(name)
  if (!graphic || graphic.back) return false
  ctx.save()
  ctx.shadowColor = 'transparent'
  ctx.scale(radius / 50, radius / 50)
  ctx.translate(-50, -50)
  graphic.draw(ctx, { ...graphic.parts, ...parts }, { width: 100, height: 100, text })
  ctx.restore()
  return true
}

/** Fills the whole frame with a drawn background. */
export function drawBackground(ctx: Context, name: string, parts?: PartColors) {
  const graphic = graphicOf(name)
  if (!graphic?.back) return
  ctx.save()
  graphic.draw(ctx, { ...graphic.parts, ...parts }, { width: ctx.canvas.width, height: ctx.canvas.height, text: '' })
  ctx.restore()
}
