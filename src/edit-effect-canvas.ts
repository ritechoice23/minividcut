// Draws the effects. Movement and colour change how the picture itself is drawn, the ones that bend
// it redraw it on a canvas aside, and the rest lies over it. All of it follows the time of the clip
// alone, so the viewer, the export and a still taken twice always show the same thing.

import type { EffectKind } from './edit-effects.ts'

type Context = CanvasRenderingContext2D
type Power = (kind: EffectKind) => number
const TAU = Math.PI * 2

/** A steady pseudo-random number from 0 to 1 for a pair of whole numbers. */
export function noise(a: number, b = 0) {
  let x = Math.imul(a + 1, 374761393) ^ Math.imul(b + 7, 668265263)
  x = Math.imul(x ^ (x >>> 13), 1274126177)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}
const clamp = (value: number) => Math.min(1, Math.max(0, value))

export type Drift = { zoom: number; /** Fractions of the frame. */ x: number; y: number; /** Radians. */ turn: number }

/** How the moving effects place the picture `t` seconds into a clip. Each zooms just enough to keep its edges out of sight. */
export function effectDrift(kinds: readonly EffectKind[], power: Power, t: number, length: number): Drift {
  const drift = { zoom: 1, x: 0, y: 0, turn: 0 }
  const f = length > 0 ? clamp(t / length) : 0
  for (const kind of kinds) {
    const p = power(kind)
    switch (kind) {
      case 'punch-in': drift.zoom *= 1 + 0.15 * p; break
      case 'slow-zoom': drift.zoom *= 1 + 0.15 * p * t / length; break
      case 'zoom-back': drift.zoom *= 1 + 0.18 * p * (1 - f); break
      case 'pan-left': case 'pan-right': drift.zoom *= 1 + 0.16 * p; drift.x += (kind === 'pan-left' ? 1 : -1) * 0.07 * p * (2 * f - 1); break
      case 'tilt-up': case 'tilt-down': drift.zoom *= 1 + 0.16 * p; drift.y += (kind === 'tilt-up' ? 1 : -1) * 0.07 * p * (2 * f - 1); break
      case 'handheld':
        drift.zoom *= 1 + 0.05 * p
        drift.x += p * 0.008 * (Math.sin(t * 1.7) + 0.6 * Math.sin(t * 3.1 + 1))
        drift.y += p * 0.008 * (Math.sin(t * 2.3 + 2) + 0.6 * Math.sin(t * 1.3))
        drift.turn += p * 0.005 * Math.sin(t * 1.1 + 0.5)
        break
      case 'shake': {
        const step = Math.floor(t * 24)
        drift.zoom *= 1 + 0.07 * p
        drift.x += p * 0.028 * (noise(step, 1) - 0.5) * 2
        drift.y += p * 0.028 * (noise(step, 2) - 0.5) * 2
        break
      }
      case 'pulse': drift.zoom *= 1 + 0.07 * p * Math.exp(-6 * (t % 0.5)); break
      case 'sway': drift.zoom *= 1 + 0.11 * p; drift.turn += p * 0.045 * Math.sin(t * 1.6); break
      case 'bounce-in': drift.zoom *= 1 + 0.35 * p * Math.exp(-5 * t) * Math.cos(t * 14); break
      case 'spin-in': { const left = (1 - clamp(t / 0.6)) ** 3; drift.turn -= left * Math.PI * p; drift.zoom *= 1 + left * 0.9 * p; break }
    }
  }
  return drift
}

/** The effects that are a plain colour step or a blur, as a canvas filter. */
export function effectFilter(kinds: readonly EffectKind[], power: Power, t: number, height: number): string {
  return kinds.flatMap(kind => {
    const p = power(kind)
    switch (kind) {
      case 'black-white': return [`grayscale(${p})`]
      case 'colour-pop': return [`saturate(${1 + p * 0.55}) contrast(${1 + p * 0.15})`]
      case 'glow': return [`brightness(${1 + p * 0.32}) blur(2px)`]
      case 'negative': return [`invert(${p})`]
      case 'dim': return [`brightness(${1 - p * 0.55})`]
      case 'flicker': return [`brightness(${(1 - p * 0.3 * noise(Math.floor(t * 9))).toFixed(3)})`]
      case 'blur': return [`blur(${(p * height * 0.022).toFixed(2)}px)`]
      case 'tape': return [`saturate(${1 + p * 0.35}) contrast(${1 - p * 0.08})`]
      case 'print-dots': return [`saturate(${1 + p * 0.6}) contrast(${1 + p * 0.45})`]
      default: return []
    }
  }).join(' ')
}

const BENDS = new Set<EffectKind>(['dream', 'tilt-shift', 'zoom-blur', 'pixelate', 'colour-split', 'glitch', 'waves', 'ghost', 'mirror', 'mirror-down', 'four-up', 'three-up', 'sketch'])
const pool: HTMLCanvasElement[] = []
function sheet(index: number, width: number, height: number) {
  const canvas = pool[index] ??= document.createElement('canvas')
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  const c = canvas.getContext('2d')!
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.globalCompositeOperation = 'source-over'
  c.globalAlpha = 1
  c.filter = 'none'
  c.imageSmoothingEnabled = true
  c.clearRect(0, 0, width, height)
  return { canvas, c }
}

/** The picture after the effects that bend it, or undefined when there are none. `width` and `height` are its size on screen. */
export function bendPicture(img: CanvasImageSource, width: number, height: number, frameW: number, frameH: number, kinds: readonly EffectKind[], power: Power, t: number): HTMLCanvasElement | undefined {
  const bends = kinds.filter(kind => BENDS.has(kind) && power(kind) > 0)
  if (!bends.length) return undefined
  // Never work on more pixels than the frame can show.
  const scale = Math.min(1, frameW * 1.5 / Math.max(1, width), frameH * 1.5 / Math.max(1, height))
  const W = Math.max(2, Math.round(width * scale)), H = Math.max(2, Math.round(height * scale))
  let from = 0
  sheet(0, W, H).c.drawImage(img, 0, 0, W, H)
  for (const kind of bends) {
    const p = power(kind)
    const a = pool[from]
    const { canvas: b, c } = sheet(1 - from, W, H)
    switch (kind) {
      case 'dream':
        c.drawImage(a, 0, 0)
        c.globalCompositeOperation = 'screen'
        c.globalAlpha = 0.65 * p
        c.filter = `blur(${H * 0.022}px) brightness(.95)`
        c.drawImage(a, 0, 0)
        break
      case 'tilt-shift': {
        c.filter = `blur(${H * 0.014 * p}px) saturate(${1 + 0.25 * p})`
        c.drawImage(a, 0, 0)
        c.filter = 'none'
        const sharp = sheet(2, W, H)
        sharp.c.filter = `saturate(${1 + 0.25 * p})`
        sharp.c.drawImage(a, 0, 0)
        sharp.c.filter = 'none'
        sharp.c.globalCompositeOperation = 'destination-in'
        const band = sharp.c.createLinearGradient(0, 0, 0, H)
        for (const [stop, color] of [[0.28, 'transparent'], [0.42, '#000'], [0.6, '#000'], [0.76, 'transparent']] as const) band.addColorStop(stop, color)
        sharp.c.fillStyle = band
        sharp.c.fillRect(0, 0, W, H)
        c.drawImage(sharp.canvas, 0, 0)
        break
      }
      case 'zoom-blur':
        for (let copy = 0; copy < 9; copy++) {
          const grow = 1 + copy * 0.02 * p
          c.globalAlpha = 1 / (copy + 1)
          c.drawImage(a, W / 2 * (1 - grow), H / 2 * (1 - grow), W * grow, H * grow)
        }
        break
      case 'pixelate': {
        const block = Math.max(1, H * 0.055 * p), cols = Math.max(1, Math.round(W / block)), rows = Math.max(1, Math.round(H / block))
        const small = sheet(2, cols, rows)
        small.c.drawImage(a, 0, 0, cols, rows)
        c.imageSmoothingEnabled = false
        c.drawImage(small.canvas, 0, 0, W, H)
        break
      }
      case 'colour-split': {
        const off = W * 0.012 * p * (1 + 0.5 * Math.sin(t * 7))
        c.fillStyle = '#000'
        c.fillRect(0, 0, W, H)
        c.globalCompositeOperation = 'lighter'
        for (const [color, x] of [['#f00', -off], ['#0f0', 0], ['#00f', off]] as const) {
          const one = sheet(2, W, H)
          one.c.drawImage(a, 0, 0)
          one.c.globalCompositeOperation = 'multiply'
          one.c.fillStyle = color
          one.c.fillRect(0, 0, W, H)
          c.drawImage(one.canvas, x, 0)
        }
        break
      }
      case 'glitch': {
        c.drawImage(a, 0, 0)
        const step = Math.floor(t * 12)
        if (noise(step, 40) > 0.45) break
        for (let slice = 0; slice < 7; slice++) {
          const y = Math.floor(noise(step, slice) * H), high = Math.max(2, Math.floor(noise(step, slice + 10) * H * 0.09)), x = (noise(step, slice + 20) - 0.5) * W * 0.22 * p
          c.drawImage(a, 0, y, W, high, x, y, W, high)
          c.fillStyle = slice % 2 ? '#00f0ff' : '#ff0055'
          c.globalAlpha = 0.28 * p
          if (slice < 3) c.fillRect(x, y, W, high)
          c.globalAlpha = 1
        }
        break
      }
      case 'waves': {
        const size = W * 0.014 * p, step = Math.max(1, Math.round(H / 240))
        for (let y = 0; y < H; y += step) c.drawImage(a, 0, y, W, step, -size + Math.sin(y / H * 22 + t * 3.2) * size, y, W + 2 * size, step)
        break
      }
      case 'ghost': {
        const grow = 1 + 0.12 * p + 0.02 * Math.sin(t * 2)
        c.drawImage(a, 0, 0)
        c.globalAlpha = 0.42 * p
        c.drawImage(a, W / 2 * (1 - grow) + W * 0.03 * p, H / 2 * (1 - grow), W * grow, H * grow)
        break
      }
      case 'mirror': case 'mirror-down':
        c.drawImage(a, 0, 0)
        c.globalAlpha = p
        if (kind === 'mirror') { c.translate(W, 0); c.scale(-1, 1); c.drawImage(a, 0, 0, W / 2, H, 0, 0, W / 2, H) }
        else { c.translate(0, H); c.scale(1, -1); c.drawImage(a, 0, 0, W, H / 2, 0, 0, W, H / 2) }
        break
      case 'four-up': case 'three-up':
        c.drawImage(a, 0, 0)
        c.globalAlpha = p
        if (kind === 'four-up') for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) c.drawImage(a, x * W / 2, y * H / 2, W / 2, H / 2)
        else for (let panel = 0; panel < 3; panel++) c.drawImage(a, W / 3, 0, W / 3, H, panel * W / 3, 0, W / 3, H)
        break
      case 'sketch':
        c.filter = 'grayscale(1)'
        c.drawImage(a, 0, 0)
        c.globalCompositeOperation = 'color-dodge'
        c.filter = `grayscale(1) invert(1) blur(${Math.max(1, H * 0.006)}px)`
        c.drawImage(a, 0, 0)
        c.filter = 'none'
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = 1 - p
        c.drawImage(a, 0, 0)
        break
    }
    pool[1 - from] = b
    from = 1 - from
  }
  return pool[from]
}

/** Specks that fall, rise or wander: where each is, from its number and the time alone. */
function specks(count: number, w: number, h: number, t: number, fall: number, sideways: number, seed: number, each: (x: number, y: number, size: number, at: number) => void) {
  for (let at = 0; at < count; at++) {
    const near = 0.45 + noise(at, seed) * 0.55
    const y = (((noise(at, seed + 1) + t * fall * near) % 1) + 1) % 1
    const x = (((noise(at, seed + 2) + t * sideways * near + Math.sin(t * 0.9 + at) * 0.012) % 1) + 1) % 1
    each((x * 1.1 - 0.55) * w, (y * 1.12 - 0.56) * h, near, at)
  }
}
function light(ctx: Context, x: number, y: number, r: number, color: string, edge = 0) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  if (edge) g.addColorStop(edge, color)
  g.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = g
  ctx.fillRect(x - r, y - r, r * 2, r * 2)
}

/** What lies over a picture, in a frame of `w` by `h` centred on 0, 0. `time` is the edit's own clock, `t` the clip's. */
export function drawOverlay(ctx: Context, kind: EffectKind, p: number, w: number, h: number, time: number, t: number, length: number) {
  if (p <= 0) return
  ctx.save()
  const alpha = ctx.globalAlpha
  const fill = () => ctx.fillRect(-w / 2, -h / 2, w, h)
  const shade = (color: string, strength: number) => { ctx.globalAlpha = alpha * strength; ctx.fillStyle = color; fill() }
  switch (kind) {
    case 'leak': case 'vignette': {
      const g = kind === 'leak' ? ctx.createLinearGradient(-w / 2, 0, 0, 0) : ctx.createRadialGradient(0, 0, h * 0.12, 0, 0, Math.hypot(w, h) / 2)
      g.addColorStop(0, kind === 'leak' ? '#ff7427bf' : 'transparent')
      g.addColorStop(1, kind === 'leak' ? 'transparent' : '#000c')
      ctx.globalAlpha = alpha * p
      ctx.fillStyle = g
      fill()
      break
    }
    case 'grain': {
      let seed = Math.floor(time * 30) + 1
      const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
      ctx.fillStyle = `rgba(255,255,255,${p * 0.28})`
      for (let j = 0; j < 5000; j++) ctx.fillRect((rand() - 0.5) * w, (rand() - 0.5) * h, 2, 2)
      break
    }
    case 'rainbow': {
      ctx.globalCompositeOperation = 'screen'
      ctx.globalAlpha = alpha * p * 0.55
      const x = Math.sin(t * 0.7) * w * 0.3
      const g = ctx.createLinearGradient(x - w * 0.45, -h / 2, x + w * 0.45, h / 2)
      ;['#0000', '#ff3d7a', '#ff9f43', '#ffe45f', '#3dffb0', '#4d8dff', '#0000'].forEach((color, at, all) => g.addColorStop(at / (all.length - 1), color))
      ctx.fillStyle = g
      fill()
      break
    }
    case 'flare': {
      ctx.globalCompositeOperation = 'screen'
      ctx.globalAlpha = alpha * p
      const x = w * (0.34 + 0.03 * Math.sin(t * 0.5)), y = -h * 0.34
      light(ctx, x, y, h * 0.75, '#ffb35c99')
      light(ctx, x, y, h * 0.2, '#fff6dc')
      for (const [far, size, color] of [[0.5, 0.06, '#ffd27a66'], [0.95, 0.1, '#7ad0ff44'], [1.35, 0.045, '#ff8ab066'], [1.8, 0.14, '#9dff8a2e']] as const) light(ctx, x * (1 - far), y * (1 - far), h * size, color, 0.8)
      break
    }
    case 'rays':
      ctx.globalCompositeOperation = 'screen'
      for (let beam = 0; beam < 7; beam++) {
        const angle = 0.35 + beam * 0.17 + 0.03 * Math.sin(t * 0.6 + beam), wide = 0.035 + 0.03 * noise(beam, 3), far = Math.hypot(w, h) * 1.1
        ctx.globalAlpha = alpha * p * (0.13 + 0.12 * (0.5 + 0.5 * Math.sin(t * 0.8 + beam * 2)))
        const g = ctx.createRadialGradient(-w * 0.5, -h * 0.6, 0, -w * 0.5, -h * 0.6, far)
        g.addColorStop(0, '#fff3cf'); g.addColorStop(1, '#fff3cf00')
        ctx.fillStyle = g
        ctx.beginPath(); ctx.moveTo(-w * 0.5, -h * 0.6)
        ctx.lineTo(-w * 0.5 + Math.cos(angle - wide) * far, -h * 0.6 + Math.sin(angle - wide) * far)
        ctx.lineTo(-w * 0.5 + Math.cos(angle + wide) * far, -h * 0.6 + Math.sin(angle + wide) * far)
        ctx.fill()
      }
      break
    case 'bokeh':
      ctx.globalCompositeOperation = 'screen'
      specks(18, w, h, t, -0.02, 0.015, 60, (x, y, size, at) => {
        ctx.globalAlpha = alpha * p * (0.2 + 0.25 * (0.5 + 0.5 * Math.sin(t + at)))
        light(ctx, x, y, h * 0.1 * size * (0.6 + noise(at, 9)), ['#ffd9a0', '#ffb3d1', '#a8e6ff', '#fff4d6'][at % 4], 0.82)
      })
      break
    case 'spotlight': {
      const g = ctx.createRadialGradient(0, -h * 0.04, h * 0.18, 0, -h * 0.04, h * 0.56)
      g.addColorStop(0, '#0000'); g.addColorStop(1, '#000')
      ctx.globalAlpha = alpha * p * 0.88
      ctx.fillStyle = g
      fill()
      break
    }
    case 'flash': shade('#fff', p * Math.exp(-7 * t)); break
    case 'fade-in': shade('#000', p * (1 - clamp(t / Math.min(0.8, length / 2)))); break
    case 'fade-out': shade('#000', p * clamp(1 - (length - t) / Math.min(0.8, length / 2))); break
    case 'dust': {
      const step = Math.floor(time * 14)
      ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'
      for (let mark = 0; mark < 2; mark++) if (noise(Math.floor(time * 3), mark) > 0.4) {
        const x = (noise(Math.floor(time * 3), mark + 5) - 0.5) * w + (noise(step, mark) - 0.5) * w * 0.004
        ctx.globalAlpha = alpha * p * 0.4; ctx.lineWidth = Math.max(1, h / 480)
        ctx.beginPath(); ctx.moveTo(x, -h / 2); ctx.lineTo(x + w * 0.004, h / 2); ctx.stroke()
      }
      for (let speck = 0; speck < 16; speck++) {
        ctx.globalAlpha = alpha * p * (0.3 + 0.5 * noise(step, speck + 50))
        ctx.fillStyle = speck % 3 ? '#fff' : '#140d08'
        ctx.beginPath(); ctx.ellipse((noise(step, speck) - 0.5) * w, (noise(step, speck + 90) - 0.5) * h, h * 0.006 * noise(step, speck + 20) + 0.6, h * 0.003 + 0.4, noise(step, speck) * 6, 0, TAU); ctx.fill()
      }
      break
    }
    case 'film-burn':
      ctx.globalCompositeOperation = 'screen'
      for (let blob = 0; blob < 6; blob++) {
        const side = blob % 2 ? 1 : -1
        ctx.globalAlpha = alpha * p * (0.45 + 0.4 * Math.sin(t * (1.3 + blob * 0.4) + blob * 2))
        light(ctx, side * w * (0.46 + 0.07 * Math.sin(t * 0.8 + blob)), (noise(blob, 4) - 0.5) * h, h * (0.3 + 0.3 * noise(blob, 5)), ['#ff5a1fcc', '#ffb02ecc', '#ff2e4dcc'][blob % 3])
      }
      break
    case 'scan-lines': case 'tape': {
      const line = Math.max(2, h / 180)
      ctx.globalAlpha = alpha * p * (kind === 'tape' ? 0.18 : 0.38)
      ctx.fillStyle = '#000'
      for (let y = -h / 2; y < h / 2; y += line * 2) ctx.fillRect(-w / 2, y, w, line)
      if (kind === 'scan-lines') break
      const roll = ((t * 0.22) % 1.3 - 0.65) * h
      ctx.globalAlpha = alpha * p * 0.16; ctx.fillStyle = '#fff'
      ctx.fillRect(-w / 2, roll, w, h * 0.09)
      const step = Math.floor(time * 24)
      ctx.globalAlpha = alpha * p * 0.6
      for (let mark = 0; mark < 46; mark++) ctx.fillRect((noise(step, mark) - 0.5) * w, h * (0.44 + 0.06 * noise(step, mark + 70)), w * 0.09 * noise(step, mark + 30), line * 0.8)
      break
    }
    case 'print-dots': {
      const cell = Math.max(3, h / 72)
      ctx.globalAlpha = alpha * p * 0.32
      ctx.fillStyle = '#1b1030'
      ctx.beginPath()
      for (let row = 0, y = -h / 2; y < h / 2 + cell; y += cell, row++) for (let x = -w / 2 + (row % 2) * cell / 2; x < w / 2 + cell; x += cell) { ctx.moveTo(x + cell * 0.27, y); ctx.arc(x, y, cell * 0.27, 0, TAU) }
      ctx.fill()
      break
    }
    case 'rain':
      ctx.strokeStyle = '#dcebff'; ctx.lineCap = 'round'
      specks(130, w, h, t, 2.4, 0.18, 11, (x, y, size) => {
        ctx.globalAlpha = alpha * p * 0.5 * size; ctx.lineWidth = Math.max(0.8, h * 0.003 * size)
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - h * 0.008, y - h * 0.075 * size); ctx.stroke()
      })
      break
    case 'snow':
      ctx.fillStyle = '#fff'
      specks(110, w, h, t, 0.16, 0.03, 12, (x, y, size) => { ctx.globalAlpha = alpha * p * 0.9 * size; ctx.beginPath(); ctx.arc(x, y, h * 0.009 * size * size + 0.5, 0, TAU); ctx.fill() })
      break
    case 'fog':
      for (let bank = 0; bank < 9; bank++) {
        ctx.globalAlpha = alpha * p * 0.4
        const x = (((noise(bank, 6) + t * 0.025 * (bank % 2 ? 1 : 0.6)) % 1) * 1.8 - 0.9) * w
        light(ctx, x, h * (0.08 + 0.42 * noise(bank, 7)), h * (0.45 + 0.25 * noise(bank, 8)), '#e4ebf0b0')
      }
      break
    case 'sparkles':
      ctx.fillStyle = '#fffbe0'
      for (let star = 0; star < 34; star++) {
        const life = t * 0.9 + noise(star, 13) * 5, turn = Math.floor(life), glint = Math.sin((life - turn) * Math.PI), r = h * 0.034 * glint * (0.4 + noise(star, 14))
        const x = (noise(star, turn) - 0.5) * w, y = (noise(star + 99, turn) - 0.5) * h
        ctx.globalAlpha = alpha * p * glint
        ctx.beginPath()
        for (let point = 0; point < 8; point++) { const angle = point * Math.PI / 4, far = point % 2 ? r * 0.16 : r; ctx.lineTo(x + Math.cos(angle) * far, y + Math.sin(angle) * far) }
        ctx.fill()
      }
      break
    case 'fireflies': case 'embers': {
      const rising = kind === 'embers'
      ctx.globalCompositeOperation = 'screen'
      specks(rising ? 60 : 30, w, h, t, rising ? -0.24 : -0.03, rising ? 0.05 : 0.04, rising ? 15 : 16, (x, y, size, at) => {
        ctx.globalAlpha = alpha * p * (0.35 + 0.65 * Math.abs(Math.sin(t * (rising ? 4 : 1.4) + at)))
        light(ctx, x, y, h * (rising ? 0.014 : 0.03) * size, rising ? '#ff8a2e' : '#e8ff7a', 0.25)
      })
      break
    }
    case 'bubbles':
      specks(26, w, h, t, -0.12, 0.02, 17, (x, y, size, at) => {
        const r = h * 0.042 * size * (0.4 + noise(at, 18))
        ctx.globalAlpha = alpha * p * 0.7
        ctx.strokeStyle = '#eafaff'; ctx.lineWidth = Math.max(1, h * 0.003)
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke()
        ctx.beginPath(); ctx.arc(x, y, r * 0.68, 3.6, 4.5); ctx.stroke()
      })
      break
    case 'confetti': case 'petals': {
      const paper = kind === 'confetti'
      specks(paper ? 90 : 34, w, h, t, paper ? 0.34 : 0.13, paper ? 0.04 : 0.14, paper ? 19 : 20, (x, y, size, at) => {
        ctx.save()
        ctx.globalAlpha = alpha * p * 0.95
        ctx.translate(x, y); ctx.rotate(at + t * (paper ? 3 : 1.2) * (at % 2 ? 1 : -1)); ctx.scale(1, 0.35 + 0.65 * Math.abs(Math.sin(t * (paper ? 5 : 1.6) + at)))
        ctx.fillStyle = paper ? ['#ff5d5d', '#ffd84d', '#5fd38a', '#4d8dff', '#ff7ab8', '#cefa72'][at % 6] : ['#ffc4dc', '#ff9ac1', '#ffe3ee'][at % 3]
        const r = h * 0.02 * size
        if (paper) ctx.fillRect(-r / 2, -r, r, r * 1.6)
        else { ctx.beginPath(); ctx.moveTo(0, -r * 1.2); ctx.quadraticCurveTo(r * 1.3, 0, 0, r * 1.2); ctx.quadraticCurveTo(-r * 1.1, 0, 0, -r * 1.2); ctx.fill() }
        ctx.restore()
      })
      break
    }
    case 'hearts':
      specks(24, w, h, t, -0.18, 0.02, 21, (x, y, size, at) => {
        const r = h * 0.032 * size
        ctx.save()
        ctx.globalAlpha = alpha * p * 0.9
        ctx.translate(x, y); ctx.rotate(0.25 * Math.sin(t * 2 + at))
        ctx.fillStyle = ['#ff5f8a', '#ff8fb0', '#ff3d5e'][at % 3]
        ctx.beginPath(); ctx.moveTo(0, r); ctx.bezierCurveTo(-r * 1.6, 0, -r * 0.9, -r * 1.2, 0, -r * 0.35); ctx.bezierCurveTo(r * 0.9, -r * 1.2, r * 1.6, 0, 0, r); ctx.fill()
        ctx.restore()
      })
      break
    case 'letterbox': {
      const bar = Math.max(0, (h - Math.min(h, w / 2.35)) / 2, h * 0.09) * p
      ctx.fillStyle = '#000'
      ctx.fillRect(-w / 2 - 1, -h / 2 - 1, w + 2, bar + 1); ctx.fillRect(-w / 2 - 1, h / 2 - bar, w + 2, bar + 1)
      break
    }
    case 'rounded': case 'white-frame': {
      const edge = Math.min(w, h) * (kind === 'rounded' ? 0.035 : 0.06) * p, r = Math.min(w, h) * (kind === 'rounded' ? 0.09 : 0.012) * p
      ctx.fillStyle = kind === 'rounded' ? '#000' : '#faf8f2'
      ctx.beginPath(); ctx.rect(-w / 2 - 1, -h / 2 - 1, w + 2, h + 2); ctx.roundRect(-w / 2 + edge, -h / 2 + edge, w - edge * 2, h - edge * 2, r); ctx.fill('evenodd')
      break
    }
    case 'thin-frame': {
      const edge = Math.min(w, h) * 0.05
      ctx.globalAlpha = alpha * p; ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1, h * 0.005)
      ctx.strokeRect(-w / 2 + edge, -h / 2 + edge, w - edge * 2, h - edge * 2)
      break
    }
    case 'film-strip': {
      const side = Math.min(w, h) * 0.085, step = h / 9, slide = (t * step * 2) % step
      ctx.globalAlpha = alpha * p
      for (const x of [-w / 2, w / 2 - side]) {
        ctx.fillStyle = '#0c0b0a'; ctx.fillRect(x, -h / 2, side, h)
        ctx.fillStyle = '#f2ede0'
        for (let hole = -1; hole < 10; hole++) { ctx.beginPath(); ctx.roundRect(x + side * 0.27, -h / 2 + hole * step + slide + step * 0.25, side * 0.46, step * 0.46, side * 0.09); ctx.fill() }
      }
      break
    }
    case 'viewfinder': {
      const edge = Math.min(w, h) * 0.07, arm = Math.min(w, h) * 0.13
      ctx.globalAlpha = alpha * p; ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, h * 0.006)
      for (const x of [-1, 1]) for (const y of [-1, 1]) {
        const cx = x * (w / 2 - edge), cy = y * (h / 2 - edge)
        ctx.beginPath(); ctx.moveTo(cx - x * arm, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy - y * arm); ctx.stroke()
      }
      ctx.lineWidth /= 2
      ctx.beginPath(); ctx.moveTo(-arm * 0.3, 0); ctx.lineTo(arm * 0.3, 0); ctx.moveTo(0, -arm * 0.3); ctx.lineTo(0, arm * 0.3); ctx.stroke()
      if (t % 1.2 < 0.75) { ctx.fillStyle = '#ff3b3b'; ctx.beginPath(); ctx.arc(-w / 2 + edge * 1.7, -h / 2 + edge * 1.75, h * 0.018, 0, TAU); ctx.fill() }
      break
    }
  }
  ctx.restore()
}
