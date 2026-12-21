// Drawn stickers. Each one is made of shapes, not a font glyph, so it looks the same on every
// computer and in the exported file. `size` is the radius of the sticker's own space.
type Context = CanvasRenderingContext2D

/** The two lines on the stamp. A stamp left with its default label keeps its first wording. */
export function stampLines(text: string): [string, string] {
  if (!text.trim() || text.trim() === 'Alpine stamp') return ['DOLOMITES', 'ITALIA']
  const [top = '', bottom = ''] = text.split('\n')
  return [top.trim().slice(0, 14).toUpperCase(), bottom.trim().slice(0, 14).toUpperCase()]
}

function disc(ctx: Context, x: number, y: number, r: number, fill: string, stroke?: string, line = 0) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fillStyle = fill
  ctx.fill()
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = line
    ctx.stroke()
  }
}

const shapes: Record<string, (ctx: Context, s: number, text: string) => void> = {
  'Alpine stamp'(ctx, s, text) {
    disc(ctx, 0, 0, s, '#fff4d3', '#254b45', s * 0.05)
    ctx.fillStyle = '#254b45'
    ctx.font = 'bold ' + s * 0.22 + 'px Arial'
    const [top, bottom] = stampLines(text)
    if (top) ctx.fillText(top, 0, -s * 0.53, s * 1.5)
    if (bottom) ctx.fillText(bottom, 0, s * 0.55, s * 1.5)
    ctx.fillStyle = '#cb5835'
    ctx.beginPath()
    ctx.moveTo(-s * 0.48, s * 0.25)
    ctx.lineTo(-s * 0.12, -s * 0.28)
    ctx.lineTo(s * 0.06, -s * 0.02)
    ctx.lineTo(s * 0.2, -s * 0.17)
    ctx.lineTo(s * 0.48, s * 0.25)
    ctx.closePath()
    ctx.fill()
    ctx.fillStyle = '#fff4d3'
    ctx.beginPath()
    ctx.moveTo(-s * 0.12, -s * 0.28)
    ctx.lineTo(-s * 0.2, -s * 0.12)
    ctx.lineTo(-s * 0.12, -s * 0.15)
    ctx.lineTo(-s * 0.05, -s * 0.1)
    ctx.closePath()
    ctx.fill()
  },
  Location(ctx, s) {
    ctx.beginPath()
    ctx.moveTo(0, s * 0.95)
    ctx.bezierCurveTo(-s * 0.9, -s * 0.05, -s * 0.62, -s * 0.9, 0, -s * 0.9)
    ctx.bezierCurveTo(s * 0.62, -s * 0.9, s * 0.9, -s * 0.05, 0, s * 0.95)
    ctx.fillStyle = '#e5483b'
    ctx.fill()
    disc(ctx, 0, -s * 0.38, s * 0.25, '#ffffff')
  },
  Explore(ctx, s) {
    ctx.beginPath()
    ctx.roundRect(-s * 1.3, -s * 0.5, s * 2.6, s, s * 0.5)
    ctx.fillStyle = '#cefa72'
    ctx.fill()
    ctx.fillStyle = '#161715'
    ctx.font = '900 ' + s * 0.55 + 'px Arial'
    ctx.fillText('Explore!', 0, 0, s * 2.3)
  },
  Compass(ctx, s) {
    disc(ctx, 0, 0, s, '#fff4d3', '#254b45', s * 0.07)
    for (let n = 0; n < 12; n++) {
      ctx.save()
      ctx.rotate((n * Math.PI) / 6)
      ctx.fillStyle = '#254b45'
      ctx.fillRect(-s * 0.02, -s * 0.92, s * 0.04, s * (n % 3 ? 0.08 : 0.16))
      ctx.restore()
    }
    ctx.rotate(Math.PI / 4)
    ctx.fillStyle = '#cb5835'
    ctx.beginPath()
    ctx.moveTo(0, -s * 0.7)
    ctx.lineTo(s * 0.16, 0)
    ctx.lineTo(-s * 0.16, 0)
    ctx.fill()
    ctx.fillStyle = '#254b45'
    ctx.beginPath()
    ctx.moveTo(0, s * 0.7)
    ctx.lineTo(s * 0.16, 0)
    ctx.lineTo(-s * 0.16, 0)
    ctx.fill()
  },
  Sunshine(ctx, s) {
    ctx.strokeStyle = '#ffb703'
    ctx.lineWidth = s * 0.12
    ctx.lineCap = 'round'
    for (let n = 0; n < 8; n++) {
      ctx.save()
      ctx.rotate((n * Math.PI) / 4)
      ctx.beginPath()
      ctx.moveTo(0, -s * 0.68)
      ctx.lineTo(0, -s * 0.95)
      ctx.stroke()
      ctx.restore()
    }
    disc(ctx, 0, 0, s * 0.5, '#ffd23f')
  },
  Flight(ctx, s) {
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = '#254b45'
    ctx.lineWidth = s * 0.05
    ctx.rotate(-Math.PI / 4)
    ctx.beginPath()
    ctx.moveTo(s * 0.95, 0)
    ctx.lineTo(s * 0.25, s * 0.14)
    ctx.lineTo(-s * 0.1, s * 0.75)
    ctx.lineTo(-s * 0.28, s * 0.7)
    ctx.lineTo(-s * 0.2, s * 0.14)
    ctx.lineTo(-s * 0.7, s * 0.1)
    ctx.lineTo(-s * 0.85, s * 0.3)
    ctx.lineTo(-s * 0.95, s * 0.25)
    ctx.lineTo(-s * 0.9, 0)
    ctx.lineTo(-s * 0.95, -s * 0.25)
    ctx.lineTo(-s * 0.85, -s * 0.3)
    ctx.lineTo(-s * 0.7, -s * 0.1)
    ctx.lineTo(-s * 0.2, -s * 0.14)
    ctx.lineTo(-s * 0.28, -s * 0.7)
    ctx.lineTo(-s * 0.1, -s * 0.75)
    ctx.lineTo(s * 0.25, -s * 0.14)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  },
  Camera(ctx, s) {
    ctx.fillStyle = '#2b2d2a'
    ctx.beginPath()
    ctx.roundRect(-s * 0.95, -s * 0.5, s * 1.9, s * 1.2, s * 0.18)
    ctx.fill()
    ctx.fillRect(-s * 0.45, -s * 0.72, s * 0.5, s * 0.25)
    disc(ctx, 0, s * 0.1, s * 0.4, '#ffffff')
    disc(ctx, 0, s * 0.1, s * 0.26, '#4a90b8')
    disc(ctx, s * 0.7, -s * 0.28, s * 0.07, '#cefa72')
  },
  Arrow(ctx, s) {
    ctx.fillStyle = '#cefa72'
    ctx.strokeStyle = '#161715'
    ctx.lineWidth = s * 0.06
    ctx.rotate(-Math.PI / 4)
    ctx.beginPath()
    ctx.moveTo(s * 0.95, 0)
    ctx.lineTo(s * 0.3, -s * 0.55)
    ctx.lineTo(s * 0.3, -s * 0.22)
    ctx.lineTo(-s * 0.95, -s * 0.22)
    ctx.lineTo(-s * 0.95, s * 0.22)
    ctx.lineTo(s * 0.3, s * 0.22)
    ctx.lineTo(s * 0.3, s * 0.55)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  },
}

/** Draws a named sticker at the origin. Returns false when the name is not a drawn one. */
export function drawSticker(ctx: Context, name: string, size: number, text: string): boolean {
  const shape = shapes[name]
  if (!shape) return false
  ctx.save()
  ctx.shadowBlur = 0
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  shape(ctx, size, text)
  ctx.restore()
  return true
}
