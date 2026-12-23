// How a picture comes in over the one before it. `f` runs from 0 to 1 while it does.

import type { TransitionKind } from './edit-effects.ts'
import { shapeOutline } from './edit-shapes.ts'

const ease = (f: number) => 1 - (1 - f) ** 3

/** Prepares the canvas for the incoming picture: moved, cut to a shape, or see-through. */
export function enterWith(ctx: CanvasRenderingContext2D, kind: TransitionKind | undefined, f: number, direction: string | undefined) {
  const { width: w, height: h } = ctx.canvas
  const veil = (color: string) => {
    ctx.fillStyle = color
    ctx.globalAlpha = Math.min(1, 2 * f)
    ctx.fillRect(0, 0, w, h)
    ctx.globalAlpha = Math.max(0, 2 * f - 1)
  }
  const cut = (d: string, x = w / 2, y = h / 2) => {
    const path = new Path2D()
    path.addPath(new Path2D(d), new DOMMatrix().translate(x, y))
    ctx.clip(path)
  }
  switch (kind) {
    case 'swipe':
      ctx.beginPath()
      if (direction === 'Right') ctx.rect(0, 0, w * f, h)
      else if (direction === 'Up' || direction === 'Down') ctx.rect(0, direction === 'Up' ? h * (1 - f) : 0, w, h * f)
      else ctx.rect(w * (1 - f), 0, w * f, h)
      ctx.clip()
      break
    case 'iris': ctx.beginPath(); ctx.arc(w / 2, h / 2, (Math.hypot(w, h) * f) / 2, 0, Math.PI * 2); ctx.clip(); break
    case 'diagonal':
      ctx.beginPath()
      ctx.moveTo(w, 0); ctx.lineTo(w * 1.3 * (1 - f), 0); ctx.lineTo(w * (1 - 1.3 * f), h); ctx.lineTo(w, h)
      ctx.clip()
      break
    case 'diamond': cut(shapeOutline('diamond', (w + h) * 1.02 * f + 0.1, (w + h) * 1.02 * f + 0.1)); break
    // These have deep notches, so they grow well past the corners before the picture is whole.
    case 'star': case 'heart': { const size = Math.max(w, h) * (kind === 'star' ? 4.4 : 2.9) * f ** 1.6 + 0.1; cut(shapeOutline(kind, size, size, 5)); break }
    case 'clock': ctx.beginPath(); ctx.moveTo(w / 2, h / 2); ctx.arc(w / 2, h / 2, Math.hypot(w, h), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f); ctx.clip(); break
    case 'doors': ctx.beginPath(); ctx.rect(w / 2 * (1 - f), 0, w * f, h); ctx.clip(); break
    case 'blinds': ctx.beginPath(); for (let slat = 0; slat < 8; slat++) ctx.rect(0, slat * h / 8, w, h / 8 * f + 0.5); ctx.clip(); break
    case 'checker': {
      const cols = 8, rows = Math.max(2, Math.round(cols * h / w)), cw = w / cols, ch = h / rows
      ctx.beginPath()
      for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
        const part = Math.min(1, Math.max(0, f * 2 - ((row + col) % 2)))
        if (part) ctx.rect(col * cw + cw / 2 * (1 - part), row * ch + ch / 2 * (1 - part), cw * part + 0.5, ch * part + 0.5)
      }
      ctx.clip()
      break
    }
    case 'push': ctx.translate((1 - f) * w, 0); break
    case 'cover': {
      const left = 1 - ease(f)
      ctx.translate(direction === 'Right' ? -left * w : direction === 'Up' || direction === 'Down' ? 0 : left * w, direction === 'Up' ? left * h : direction === 'Down' ? -left * h : 0)
      break
    }
    case 'drop': ctx.translate(0, -(1 - ease(f)) * h); break
    case 'rise': ctx.translate(0, (1 - ease(f)) * h); break
    case 'grow': case 'spin': {
      const size = ease(f)
      ctx.translate(w / 2, h / 2)
      if (kind === 'spin') { ctx.rotate((1 - size) * -Math.PI); ctx.globalAlpha = Math.min(1, f * 2) }
      ctx.scale(size, size)
      ctx.translate(-w / 2, -h / 2)
      break
    }
    case 'dip-black': veil('black'); break
    case 'dip-white': veil('white'); break
    case 'flash': ctx.globalAlpha = Math.min(1, f * 6); break
    default: ctx.globalAlpha = f
  }
}

/** What is laid over the incoming picture once it is drawn. */
export function finishWith(ctx: CanvasRenderingContext2D, kind: TransitionKind | undefined, f: number) {
  if (kind !== 'flash' || f >= 1) return
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = f < 0.17 ? f / 0.17 : (1 - (f - 0.17) / 0.83) ** 2
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.restore()
}
