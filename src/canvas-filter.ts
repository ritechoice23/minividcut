// Canvas filters for web engines that have none. The Mac and Linux apps draw with WebKit, whose
// canvas has no `filter`: setting it does nothing and says nothing, so every blur, colour look and
// feathered edge in Edits was missing from the preview and from the exported video. This gives
// their canvas the same property. Where the engine has its own, as on Windows, nothing changes.

/** Numbers that turn one colour into another, row by row: red, green, blue, each from r, g, b and a fixed part. */
export type Matrix = readonly number[]
/** One step of a filter: a colour change, or a blur of this many pixels. */
export type Step = { matrix: Matrix } | { blur: number }

const mix = (r: readonly number[], g: readonly number[], b: readonly number[]): Matrix => [...r, 0, ...g, 0, ...b, 0]
const scaled = (by: number, plus: number): Matrix => [by, 0, 0, plus, 0, by, 0, plus, 0, 0, by, plus]
/** The numbers below are the ones the Filter Effects standard gives. */
const saturate = (s: number) => mix(
  [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
  [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
  [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s])
const grayscale = (amount: number) => {
  const k = 1 - amount
  return mix([0.2126 + 0.7874 * k, 0.7152 - 0.7152 * k, 0.0722 - 0.0722 * k],
    [0.2126 - 0.2126 * k, 0.7152 + 0.2848 * k, 0.0722 - 0.0722 * k],
    [0.2126 - 0.2126 * k, 0.7152 - 0.7152 * k, 0.0722 + 0.9278 * k])
}
const sepia = (amount: number) => {
  const k = 1 - amount
  return mix([0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k],
    [0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k],
    [0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k])
}
const hueRotate = (degrees: number) => {
  const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180)
  return mix([0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928],
    [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283],
    [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072])
}

const share = (value: number) => Math.min(1, value)
const COLOURS: Readonly<Record<string, (value: number) => Matrix>> = {
  brightness: value => scaled(value, 0),
  contrast: value => scaled(value, 0.5 - value * 0.5),
  saturate, grayscale: value => grayscale(share(value)), sepia: value => sepia(share(value)),
  invert: value => scaled(1 - 2 * share(value), share(value)),
}

/** The steps of a CSS filter, or undefined for one this cannot draw, which a canvas then ignores. */
export function filterSteps(text: string): Step[] | undefined {
  const steps: Step[] = []
  const rest = text.trim()
  if (!rest || rest === 'none') return steps
  const left = rest.replace(/([a-z-]+)\(\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|deg|%)?\s*\)/gi, (whole, name: string, number: string, unit = '') => {
    const kind = name.toLowerCase(), value = Number(number)
    if (kind === 'blur' && value >= 0 && (unit === 'px' || !value)) { if (value) steps.push({ blur: value }); return '' }
    if (kind === 'hue-rotate' && (unit === 'deg' || !value)) { steps.push({ matrix: hueRotate(value) }); return '' }
    if (!Object.hasOwn(COLOURS, kind) || value < 0 || (unit && unit !== '%')) return whole
    steps.push({ matrix: COLOURS[kind](unit ? value / 100 : value) })
    return ''
  })
  return left.trim() ? undefined : steps
}

/** How far outside a picture its blurs reach. */
export const reach = (steps: readonly Step[]) => Math.ceil(steps.reduce((all, step) => all + ('blur' in step ? step.blur * 3 : 0), 0))

/** Applies the steps to pixels one by one. Slower than the graphics card, and used only without one. */
export function filterPixels(data: Uint8ClampedArray, width: number, height: number, steps: readonly Step[]) {
  for (const step of steps) {
    if ('blur' in step) { blurPixels(data, width, height, step.blur); continue }
    const m = step.matrix
    for (let at = 0; at < data.length; at += 4) {
      if (!data[at + 3]) continue
      const r = data[at], g = data[at + 1], b = data[at + 2]
      data[at] = m[0] * r + m[1] * g + m[2] * b + m[3] * 255
      data[at + 1] = m[4] * r + m[5] * g + m[6] * b + m[7] * 255
      data[at + 2] = m[8] * r + m[9] * g + m[10] * b + m[11] * 255
    }
  }
}

/** Three running averages each way, which is what the standard allows in place of a true Gaussian. */
function blurPixels(data: Uint8ClampedArray, width: number, height: number, sigma: number) {
  // The widths of three averages that together spread as much as the blur asked for.
  const ideal = Math.sqrt(4 * sigma * sigma + 1)
  const odd = Math.floor(ideal) - (Math.floor(ideal) % 2 ? 0 : 1)
  const small = Math.round((12 * sigma * sigma - 3 * odd * odd - 12 * odd - 9) / (-4 * odd - 4))
  const pixels = new Float32Array(data.length)
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3] / 255
    pixels[at] = data[at] * alpha; pixels[at + 1] = data[at + 1] * alpha; pixels[at + 2] = data[at + 2] * alpha; pixels[at + 3] = data[at + 3]
  }
  const line = new Float32Array(Math.max(width, height))
  const run = (start: number, step: number, count: number, half: number) => {
    let sum = 0
    for (let n = 0; n < count; n++) line[n] = pixels[start + n * step]
    for (let n = 0; n < Math.min(half, count); n++) sum += line[n]
    for (let n = 0; n < count; n++) {
      if (n + half < count) sum += line[n + half]
      if (n - half - 1 >= 0) sum -= line[n - half - 1]
      pixels[start + n * step] = sum / (half * 2 + 1)
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    const half = ((pass < small ? odd : odd + 2) - 1) / 2
    if (!half) continue
    for (let channel = 0; channel < 4; channel++) {
      for (let y = 0; y < height; y++) run(y * width * 4 + channel, 4, width, half)
      for (let x = 0; x < width; x++) run(x * 4 + channel, width * 4, height, half)
    }
  }
  for (let at = 0; at < data.length; at += 4) {
    const alpha = pixels[at + 3] / 255
    for (let channel = 0; channel < 3; channel++) data[at + channel] = alpha > 0 ? pixels[at + channel] / alpha : 0
    data[at + 3] = pixels[at + 3]
  }
}

const VERTEX = `attribute vec2 at; varying vec2 uv; void main() { uv = at * .5 + .5; gl_Position = vec4(at, 0., 1.); }`
/** Pictures carry their colours already multiplied by how solid they are. A colour change needs them as they were. */
const COLOUR = `precision highp float; varying vec2 uv; uniform sampler2D picture; uniform vec4 rows[24]; uniform int count;
void main() {
  vec4 c = texture2D(picture, uv);
  if (c.a > 0.) {
    vec3 v = c.rgb / c.a;
    for (int n = 0; n < 8; n++) {
      if (n >= count) break;
      v = clamp(vec3(dot(rows[n * 3], vec4(v, 1.)), dot(rows[n * 3 + 1], vec4(v, 1.)), dot(rows[n * 3 + 2], vec4(v, 1.))), 0., 1.);
    }
    c.rgb = v * c.a;
  }
  gl_FragColor = c;
}`
/** Half of a blur: across or down. Beyond the picture there is nothing, as in a browser. */
const BLUR = `precision highp float; varying vec2 uv; uniform sampler2D picture; uniform vec2 step; uniform float sigma;
void main() {
  vec4 all = vec4(0.); float weight = 0.;
  for (int n = -24; n <= 24; n++) {
    float x = float(n), w = exp(-x * x / (2. * sigma * sigma));
    vec2 p = uv + step * x;
    weight += w;
    if (p.x >= 0. && p.y >= 0. && p.x <= 1. && p.y <= 1.) all += texture2D(picture, p) * w;
  }
  gl_FragColor = all / weight;
}`
/** Colour changes one pass can do, and the widest blur one pass can do. Wider ones are done on a smaller picture. */
const PASS = 8
const WIDEST = 8

type Sheet = { texture: WebGLTexture; frame: WebGLFramebuffer; width: number; height: number }

/** Draws the steps on the graphics card. The picture it returns is only good until the next one. */
class Card {
  private readonly canvas = document.createElement('canvas')
  private readonly gl: WebGLRenderingContext
  private readonly programs: Record<'colour' | 'blur', WebGLProgram>
  private readonly source: WebGLTexture
  private readonly sheets: Sheet[] = []
  readonly largest: number

  constructor() {
    const gl = this.canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false })
    if (!gl) throw Error('No graphics card')
    this.gl = gl
    this.largest = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number)
    this.programs = { colour: this.program(COLOUR), blur: this.program(BLUR) }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    this.source = this.texture()
  }

  private program(fragment: string) {
    const gl = this.gl, program = gl.createProgram()!
    for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!
      gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(program, shader)
    }
    gl.bindAttribLocation(program, 0, 'at')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('The graphics card cannot draw filters')
    return program
  }

  private texture() {
    const gl = this.gl, texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, texture)
    for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, name, gl.LINEAR)
    for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE)
    return texture
  }

  private sheet(index: number, width: number, height: number): Sheet {
    const gl = this.gl
    let sheet = this.sheets[index]
    if (!sheet) {
      sheet = this.sheets[index] = { texture: this.texture(), frame: gl.createFramebuffer()!, width: 0, height: 0 }
    }
    if (sheet.width !== width || sheet.height !== height) {
      gl.bindTexture(gl.TEXTURE_2D, sheet.texture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, sheet.frame)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sheet.texture, 0)
      sheet.width = width; sheet.height = height
    }
    return sheet
  }

  /** Draws `from` through a program onto a sheet, or onto the canvas. */
  private pass(kind: 'colour' | 'blur', from: WebGLTexture, to: Sheet | undefined, set: (at: (name: string) => WebGLUniformLocation | null) => void) {
    const gl = this.gl, program = this.programs[kind]
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.frame ?? null)
    gl.viewport(0, 0, to?.width ?? this.canvas.width, to?.height ?? this.canvas.height)
    gl.useProgram(program)
    gl.bindTexture(gl.TEXTURE_2D, from)
    set(name => gl.getUniformLocation(program, name))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  draw(picture: HTMLCanvasElement, steps: readonly Step[]): HTMLCanvasElement {
    const gl = this.gl, { width, height } = picture
    if (gl.isContextLost() || Math.max(width, height) > this.largest) throw Error('The graphics card cannot take this picture')
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height }
    gl.bindTexture(gl.TEXTURE_2D, this.source)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture)
    let now = this.source, turn = 0
    const next = () => this.sheet(turn++ % 2, width, height)
    const colour = (matrices: readonly Matrix[], to: Sheet | undefined) => this.pass('colour', now, to, at => {
      gl.uniform1i(at('count'), matrices.length)
      if (matrices.length) gl.uniform4fv(at('rows'), new Float32Array(matrices.flat()))
    })
    for (let n = 0; n < steps.length;) {
      const step = steps[n]
      if ('blur' in step) {
        // Halving the picture until the blur is narrow enough. What is lost is far finer than the blur.
        let small = 1
        while (step.blur / small > WIDEST) small *= 2
        const w = Math.max(1, Math.ceil(width / small)), h = Math.max(1, Math.ceil(height / small))
        for (let half = 2; half < small; half *= 2) {
          const to = this.sheet(4 + Math.log2(half), Math.max(1, Math.ceil(width / half)), Math.max(1, Math.ceil(height / half)))
          colour([], to); now = to.texture
        }
        for (const [index, x, y] of [[2, small / width, 0], [3, 0, small / height]] as const) {
          const to = this.sheet(index, w, h)
          this.pass('blur', now, to, at => { gl.uniform2f(at('step'), x, y); gl.uniform1f(at('sigma'), step.blur / small) })
          now = to.texture
        }
        n++
        continue
      }
      const matrices: Matrix[] = []
      for (let entry = steps[n]; matrices.length < PASS && entry && 'matrix' in entry; entry = steps[++n]) matrices.push(entry.matrix)
      const to = next()
      colour(matrices, to); now = to.texture
    }
    colour([], undefined)
    if (gl.isContextLost()) throw Error('The graphics card stopped')
    return this.canvas
  }
}

let card: Card | undefined
let failures = 0
/** The picture after the steps, from the graphics card or, without one, worked out here. */
function filtered(picture: HTMLCanvasElement, ink: CanvasRenderingContext2D, steps: readonly Step[]): HTMLCanvasElement {
  // A card that keeps failing is left alone. One lost while the computer slept gets a fresh start.
  if (failures < 3) {
    try { return (card ??= new Card()).draw(picture, steps) } catch { card = undefined; failures++ }
  }
  const image = ink.getImageData(0, 0, picture.width, picture.height)
  filterPixels(image.data, picture.width, picture.height, steps)
  ink.putImageData(image, 0, 0)
  return picture
}

type State = { text: string; steps: readonly Step[] }
const NONE: State = { text: 'none', steps: [] }
/** What a shape or a word is drawn with. Shadows, see-through and blending belong to the finished picture. */
const COPIED = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'font', 'textAlign', 'textBaseline',
  'direction', 'letterSpacing', 'wordSpacing', 'fontKerning', 'fontStretch', 'fontVariantCaps', 'textRendering', 'imageSmoothingEnabled', 'imageSmoothingQuality'] as const
const PATHS = ['moveTo', 'lineTo', 'closePath', 'quadraticCurveTo', 'bezierCurveTo', 'arc', 'arcTo', 'ellipse', 'rect', 'roundRect'] as const
const DRAWN = ['drawImage', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'fill', 'stroke'] as const

/** Gives canvases a working `filter`. Does nothing where they have one, unless `force` asks for it in a test. */
export function installCanvasFilter(force = false) {
  if (typeof CanvasRenderingContext2D === 'undefined') return
  const kind = CanvasRenderingContext2D.prototype as unknown as Record<string, (...args: unknown[]) => unknown>
  if (!force && 'filter' in kind) return
  const states = new WeakMap<object, State>()
  const saved = new WeakMap<object, State[]>()
  /** A copy of the path being drawn, because a canvas does not hand over its own. Only kept while a filter is on. */
  const paths = new WeakMap<object, Path2D>()
  const { save, restore, drawImage } = CanvasRenderingContext2D.prototype
  let layer: CanvasRenderingContext2D | undefined
  /** Set while this draws for itself, so its own strokes are not filtered again. */
  let drawing = false

  Object.defineProperty(kind, 'filter', {
    configurable: true, enumerable: true,
    get(this: object) { return (states.get(this) ?? NONE).text },
    set(this: object, value: unknown) {
      const text = String(value), steps = filterSteps(text)
      // As in a browser, a filter that makes no sense leaves the last one in place.
      if (steps) states.set(this, steps.length ? { text, steps } : NONE)
    },
  })
  kind.save = function (this: CanvasRenderingContext2D) {
    save.call(this)
    const stack = saved.get(this) ?? []
    stack.push(states.get(this) ?? NONE)
    saved.set(this, stack)
  }
  kind.restore = function (this: CanvasRenderingContext2D) {
    restore.call(this)
    const state = saved.get(this)?.pop()
    if (state) states.set(this, state)
  }
  const { beginPath } = CanvasRenderingContext2D.prototype
  kind.beginPath = function (this: CanvasRenderingContext2D) {
    beginPath.call(this)
    if (!drawing && states.get(this)?.steps.length) paths.set(this, new Path2D()); else paths.delete(this)
  }
  for (const name of PATHS) {
    const add = kind[name]
    if (!add) continue
    kind[name] = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      add.apply(this, args)
      const path = paths.get(this) as unknown as Record<string, (...args: unknown[]) => void> | undefined
      path?.[name](...args)
    }
  }
  for (const name of DRAWN) {
    const draw = kind[name]
    kind[name] = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      const { steps } = states.get(this) ?? NONE
      if (drawing || !steps.length) return draw.apply(this, args)
      if ((name === 'fill' || name === 'stroke') && !(args[0] instanceof Path2D)) {
        const path = paths.get(this)
        if (!path) return draw.apply(this, args)
        args = [path, ...args]
      }
      const edge = reach(steps), width = this.canvas.width + edge * 2, height = this.canvas.height + edge * 2
      if (!layer) {
        layer = document.createElement('canvas').getContext('2d') ?? undefined
        if (!layer) return draw.apply(this, args)
      }
      const ink = layer
      drawing = true
      try {
        // A new size also clears it and puts every setting back.
        if (ink.canvas.width !== width || ink.canvas.height !== height) { ink.canvas.width = width; ink.canvas.height = height }
        else { ink.setTransform(1, 0, 0, 1, 0, 0); ink.clearRect(0, 0, width, height) }
        const from = this as unknown as Record<string, unknown>, to = ink as unknown as Record<string, unknown>
        for (const part of COPIED) if (part in this) to[part] = from[part]
        ink.setLineDash(this.getLineDash())
        const { a, b, c, d, e, f } = this.getTransform()
        ink.setTransform(a, b, c, d, e + edge, f + edge)
        draw.apply(ink, args)
        const done = filtered(ink.canvas, ink, steps)
        save.call(this)
        this.setTransform(1, 0, 0, 1, 0, 0)
        Reflect.apply(drawImage, this, [done, -edge, -edge])
        restore.call(this)
      } finally { drawing = false }
    }
  }
}
