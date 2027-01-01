import { hexToRgb, keyPixels } from '../edit-chroma.ts'
import type { Chroma } from '../edit-properties.ts'
// Draws a graded picture on the graphics card: the color table, grain taken out, sharpening, a soft
// light, and the cut-out of a person with the edges repaired. The preview, the export and every
// still use this, so they cannot differ. Without WebGL 2 the colors are worked out on the processor.

import { colorTable, hasColor, TABLE, type Grade } from './grade.ts'

type Source = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | VideoFrame
type Target = { tex: WebGLTexture; frame: WebGLFramebuffer | null; w: number; h: number }

const HEAD = '#version 300 es\nprecision highp float;precision highp sampler2D;precision highp sampler3D;in vec2 uv;out vec4 o;\n'
const SHADERS = {
  color: `uniform sampler2D a;uniform sampler3D t;uniform float steps,on;uniform vec4 light;uniform vec2 dim;uniform vec2 shape;
void main(){vec4 p=texture(a,uv);vec3 c=p.rgb;if(on>.5)c=texture(t,clamp(c,0.,1.)*((steps-1.)/steps)+.5/steps).rgb;
if(dim.x>=0.){vec2 d=(uv-light.xy)*shape/light.z;c*=dim.y+(dim.x-dim.y)*exp(-1.5*dot(d,d));}o=vec4(c,p.a);}`,
  // Only what is nearly the same color is averaged, so grain goes and edges stay.
  clean: `uniform sampler2D a;uniform float much,gap,near;void main(){ivec2 p=ivec2(gl_FragCoord.xy),m=textureSize(a,0)-1;vec4 c=texelFetch(a,p,0);vec3 s=vec3(0);float w=0.,e2=2.*much*much;
for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){if(x*x+y*y>4)continue;vec3 q=texelFetch(a,clamp(p+ivec2(round(vec2(x,y)*gap)),ivec2(0),m),0).rgb,d=abs(q-c.rgb);float e=d.r+d.g+d.b,k=exp(-e*e/e2-float(x*x+y*y)/(18.*near*near));s+=q*k;w+=k;}o=vec4(s/w,c.a);}`,
  blur: `uniform sampler2D a;uniform vec2 dir;uniform float s;void main(){ivec2 p=ivec2(gl_FragCoord.xy),m=textureSize(a,0)-1;int r=int(ceil(s*2.6));vec4 v=vec4(0);float w=0.;
for(int i=-r;i<=r;i++){float k=exp(-float(i*i)/(2.*s*s));v+=texelFetch(a,clamp(p+ivec2(dir*float(i)),ivec2(0),m),0)*k;w+=k;}o=v/w;}`,
  sharp: `uniform sampler2D a,b;uniform float much;void main(){vec4 c=texture(a,uv);o=vec4(clamp(c.rgb+much*(c.rgb-texture(b,uv).rgb),0.,1.),c.a);}`,
  alpha: `uniform sampler2D a;void main(){o=vec4(texture(a,uv).a);}`,
  // The inside of the person, well away from the edge, with its own weight.
  core: `uniform sampler2D a,b;uniform vec2 off;void main(){float k=1.;for(int i=-2;i<=2;i++){k=min(k,texture(b,uv+vec2(float(i),0)*off).r);k=min(k,texture(b,uv+vec2(0,float(i))*off).r);}k=step(.97,k);o=vec4(texture(a,uv).rgb*k,k);}`,
  // Near the edge the old background shines through the hair. There the color comes from inside the person.
  cut: `uniform sampler2D a,b,wide,near;uniform float repair,on;void main(){vec3 c=texture(a,uv).rgb;float k=texture(b,uv).r*texture(a,uv).a;
if(repair>0.){vec4 w=texture(wide,uv);float e=clamp(1.-texture(near,uv).a*1.15,0.,1.)*clamp(w.a*12.,0.,1.)*repair;c+=(w.rgb/(w.a+1e-4)-c)*e;}o=vec4(c*k,k);}`,
  copy: `uniform sampler2D a;void main(){o=texture(a,uv);}`,
  // `solid` gives a picture that is see-through in places the weight its colors need there.
  // Half a step of noise, so that a soft gradient does not show bands.
  out: `uniform sampler2D a;uniform float solid;uniform vec4 key;
vec2 chroma(vec3 c){float sum=c.r+c.g+c.b;return sum<24./255.?vec2(1./3.):c.rg/sum;}
float n(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}void main(){vec4 c=texture(a,uv);if(key.w>0.)c.a*=smoothstep(key.z,key.w,distance(chroma(c.rgb),key.xy));
c.rgb*=mix(1.,c.a,solid);o=vec4(c.rgb+(n(gl_FragCoord.xy)-.5)/255.*c.a,c.a);}`,
} as const
type Shader = keyof typeof SHADERS
type Card = {
  gl: WebGL2RenderingContext; canvas: HTMLCanvasElement; programs: Map<Shader, WebGLProgram>
  targets: Map<string, Target>; tables: Map<string, WebGLTexture>; inputs: Map<string, WebGLTexture>; lost: boolean
}
let card: Card | null | undefined

function start(): Card | null {
  if (card && !card.lost) return card
  if (card === null) return null
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' })
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return card = null
  const made: Card = { gl, canvas, programs: new Map(), targets: new Map(), tables: new Map(), inputs: new Map(), lost: false }
  canvas.addEventListener('webglcontextlost', () => { made.lost = true })
  return card = made
}

const compile = (gl: WebGL2RenderingContext, kind: number, text: string) => {
  const shader = gl.createShader(kind)!
  gl.shaderSource(shader, text)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(shader) ?? 'A picture stage could not be made.')
  return shader
}
function program({ gl, programs }: Card, name: Shader) {
  let found = programs.get(name)
  if (!found) {
    found = gl.createProgram()
    gl.attachShader(found, compile(gl, gl.VERTEX_SHADER, '#version 300 es\nout vec2 uv;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0,1);}'))
    gl.attachShader(found, compile(gl, gl.FRAGMENT_SHADER, HEAD + SHADERS[name]))
    gl.linkProgram(found)
    programs.set(name, found)
  }
  return found
}
function smoothTexture(gl: WebGL2RenderingContext, kind: number) {
  for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(kind, side, gl.LINEAR)
  for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(kind, side, gl.CLAMP_TO_EDGE)
}
/** A picture to draw into, kept under a name and made again only when its size changes. */
function target({ gl, targets }: Card, name: string, w: number, h: number): Target {
  const old = targets.get(name)
  if (old?.w === w && old.h === h) return old
  if (old) { gl.deleteTexture(old.tex); gl.deleteFramebuffer(old.frame) }
  const tex = gl.createTexture()!, frame = gl.createFramebuffer()
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
  smoothTexture(gl, gl.TEXTURE_2D)
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
  const made = { tex, frame, w, h }
  targets.set(name, made)
  return made
}
/** Hands a picture over. Its first row becomes the lowest, which is how the card counts. */
function input({ gl, inputs }: Card, name: string, source: Source): WebGLTexture {
  let tex = inputs.get(name)
  if (!tex) { tex = gl.createTexture()!; inputs.set(name, tex) }
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource)
  smoothTexture(gl, gl.TEXTURE_2D)
  return tex
}
type Value = number | readonly number[] | { tex: WebGLTexture; cube?: boolean }
function run(now: Card, name: Shader, to: Target | null, w: number, h: number, values: Record<string, Value>) {
  const { gl } = now, made = program(now, name)
  gl.useProgram(made)
  gl.bindFramebuffer(gl.FRAMEBUFFER, to?.frame ?? null)
  gl.viewport(0, 0, w, h)
  let unit = 0
  for (const [key, value] of Object.entries(values)) {
    const at = gl.getUniformLocation(made, key)
    if (typeof value === 'number') gl.uniform1f(at, value)
    else if ('tex' in value) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(value.cube ? gl.TEXTURE_3D : gl.TEXTURE_2D, value.tex); gl.uniform1i(at, unit++) }
    else if (value.length === 2) gl.uniform2f(at, value[0], value[1]); else gl.uniform4f(at, value[0], value[1], value[2], value[3])
  }
  gl.activeTexture(gl.TEXTURE0)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  return to
}

/** Color tables stay while they are in use; a slider that is dragged makes many, and the oldest go. */
const KEPT = 12
const names = new WeakMap<Grade, string>()
const keyOf = (grade: Grade) => { let key = names.get(grade); if (key === undefined) { const { clean: _c, sharpen: _s, light: _l, ...color } = grade; key = JSON.stringify(color); names.set(grade, key) } return key }
/** While a slider moves, its grade is worked out in fewer steps, so that the picture keeps up with the hand. */
const ROUGH = 17
let moving = ''
export const hurry = (grade: Grade | undefined) => { moving = grade ? keyOf(grade) : '' }
const isRough = (grade: Grade) => moving !== '' && keyOf(grade) === moving
const named = (grade: Grade) => isRough(grade) ? keyOf(grade) + ' rough' : keyOf(grade), stepsOf = (grade: Grade) => isRough(grade) ? ROUGH : TABLE
function table({ gl, tables }: Card, grade: Grade): WebGLTexture {
  const full = tables.get(keyOf(grade)), key = full ? keyOf(grade) : named(grade), old = full ?? tables.get(key)
  if (old) { tables.delete(key); tables.set(key, old); return old }
  const steps = stepsOf(grade)
  const tex = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_3D, tex)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, steps, steps, steps, 0, gl.RGBA, gl.FLOAT, colorTable(grade, steps))
  smoothTexture(gl, gl.TEXTURE_3D)
  tables.set(key, tex)
  for (const [name, gone] of tables) { if (tables.size <= KEPT) break; gl.deleteTexture(gone); tables.delete(name) }
  return tex
}

const spare = new Map<string, HTMLCanvasElement>()
/** What the card drew, on a canvas of its own, so that the next picture does not change it. */
function keep(name: string, from: CanvasImageSource | undefined, w: number, h: number) {
  const canvas = spare.get(name) ?? document.createElement('canvas')
  spare.set(name, canvas)
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
  const c = canvas.getContext('2d', { willReadFrequently: !from })!
  c.globalCompositeOperation = 'copy'
  if (from) c.drawImage(from, 0, 0)
  c.globalCompositeOperation = 'source-over'
  return { canvas, c }
}
function finish(now: Card, from: { tex: WebGLTexture }, name: string, w: number, h: number, solid = 0, chroma?: Chroma) {
  if (now.canvas.width !== w || now.canvas.height !== h) { now.canvas.width = w; now.canvas.height = h }
  const [r,g,b] = hexToRgb(chroma?.color ?? '#000000')
  const sum = r+g+b, inner = (chroma?.tolerance ?? 0)*.0045
  run(now, 'out', null, w, h, { a: from, solid,
    key: [sum<24?1/3:r/sum, sum<24?1/3:g/sum, inner, chroma ? inner+chroma.softness*.0035+.005 : 0] })
  return keep(name, now.canvas, w, h).canvas
}
function blurred(now: Card, from: Target, name: string, s: number): Target {
  const half = target(now, name + '-h', from.w, from.h), full = target(now, name, from.w, from.h)
  run(now, 'blur', half, from.w, from.h, { a: from, dir: [1, 0], s })
  return run(now, 'blur', full, from.w, from.h, { a: half, dir: [0, 1], s })!
}

/** Graded photos, which stay the same from frame to frame, the newest last. */
const stills: { image: HTMLImageElement; w: number; h: number; grade: Grade; canvas: HTMLCanvasElement }[] = []
const STILLS = 6
/**
 * A picture with its grade, `w` by `h`. `name` keeps the answers of two grades in one frame apart,
 * such as the person and the room behind them.
 */
export function gradePicture(source: Source, w: number, h: number, grade: Grade, name = 'picture', chroma?: Chroma): HTMLCanvasElement {
  if (chroma || !('naturalWidth' in source) || isRough(grade)) return gradeFrame(source, w, h, grade, name, chroma)
  const at = stills.findIndex(still => still.image === source && still.w === w && still.h === h && still.grade === grade)
  if (at >= 0) { const [still] = stills.splice(at, 1); stills.push(still); return still.canvas }
  const made = gradeFrame(source, w, h, grade, name), canvas = stills.length >= STILLS ? stills.shift()!.canvas : document.createElement('canvas')
  canvas.width = w; canvas.height = h
  canvas.getContext('2d')!.drawImage(made, 0, 0)
  stills.push({ image: source, w, h, grade, canvas })
  return canvas
}
function gradeFrame(source: Source, w: number, h: number, grade: Grade, name: string, chroma?: Chroma): HTMLCanvasElement {
  const now = start(), size = Math.min(w, h) / 1080
  if (!now) {
    const canvas = byHand(source, w, h, grade, name)
    if (chroma) {
      const ctx = canvas.getContext('2d')!
      const pixels = ctx.getImageData(0,0,w,h)
      keyPixels(pixels.data,hexToRgb(chroma.color),chroma.tolerance,chroma.softness)
      ctx.putImageData(pixels,0,0)
    }
    return canvas
  }
  let at = target(now, 'first', w, h)
  const colored = hasColor(grade), light = grade.light
  run(now, 'color', at, w, h, {
    a: { tex: input(now, 'picture', source) }, ...(colored ? { t: { tex: table(now, grade), cube: true } } : { t: { tex: table(now, {}), cube: true } }), steps: now.tables.has(keyOf(grade)) ? TABLE : stepsOf(grade), on: colored ? 1 : 0,
    light: light ? [light.x / 100, 1 - light.y / 100, light.size / 100, 0] : [0, 0, 1, 0], dim: light ? [light.inside / 100, light.outside / 100] : [-1, -1], shape: [w / Math.min(w, h), h / Math.min(w, h)],
  })
  if (grade.clean) at = run(now, 'clean', target(now, 'clean', w, h), w, h, { a: at, much: 0.007 * grade.clean / 20 + 0.0005, gap: Math.max(1, size), near: Math.min(1, size) })!
  if (grade.sharpen) {
    const soft = blurred(now, at, 'soft', Math.max(0.6, 2 * size))
    at = run(now, 'sharp', target(now, 'sharp', w, h), w, h, { a: at, b: soft, much: grade.sharpen / 100 })!
  }
  return finish(now, at, name, w, h, 1, chroma)
}

/** Only the person of a picture, on nothing. `repair`, 0 to 1, takes the old background out of hair and edges. */
export function cutOut(picture: HTMLCanvasElement | Source, outline: HTMLCanvasElement, w: number, h: number, repair: number): HTMLCanvasElement {
  const now = start()
  if (!now) {
    const { canvas, c } = keep('person', undefined, w, h)
    c.clearRect(0, 0, w, h)
    c.drawImage(picture, 0, 0, w, h)
    c.globalCompositeOperation = 'destination-in'
    c.drawImage(outline, 0, 0, w, h)
    c.globalCompositeOperation = 'source-over'
    return canvas
  }
  const full = target(now, 'first', w, h), hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1), size = Math.min(w, h) / 1080
  run(now, 'copy', full, w, h, { a: { tex: input(now, 'picture', picture) } })
  const raw = run(now, 'alpha', target(now, 'alpha-raw', w, h), w, h, { a: { tex: input(now, 'outline', outline) } })!
  // The outline is smaller than the picture, and its steps would show along a shoulder.
  const alpha = blurred(now, raw, 'alpha', Math.max(0.4, 0.8 * size))
  const core = run(now, 'core', target(now, 'core', hw, hh), hw, hh, { a: full, b: alpha, off: [1.6 * size / hw, 1.6 * size / hh] })!
  const wide = blurred(now, core, 'wide', Math.max(0.8, 3.5 * size)), near = blurred(now, core, 'near', Math.max(0.5, 1.5 * size))
  const cut = run(now, 'cut', target(now, 'cut', w, h), w, h, { a: full, b: alpha, wide, near, repair, on: 1 })!
  return finish(now, cut, 'person', w, h)
}

/** The colors of four-byte pixels looked up in a table, with what lies between its steps worked out. */
export function applyTable(pixels: Uint8ClampedArray, colors: Float32Array, steps = TABLE) {
  const most = steps - 1, at = (r: number, g: number, b: number) => (r + g * steps + b * steps * steps) * 4
  for (let p = 0; p < pixels.length; p += 4) {
    const x = pixels[p] / 255 * most, y = pixels[p + 1] / 255 * most, z = pixels[p + 2] / 255 * most
    const r = Math.min(most - 1, x | 0), g = Math.min(most - 1, y | 0), b = Math.min(most - 1, z | 0), [u, v, s] = [x - r, y - g, z - b]
    for (let c = 0; c < 3; c++) {
      const line = (gg: number, bb: number) => colors[at(r, gg, bb) + c] * (1 - u) + colors[at(r + 1, gg, bb) + c] * u
      pixels[p + c] = 255 * ((line(g, b) * (1 - v) + line(g + 1, b) * v) * (1 - s) + (line(g, b + 1) * (1 - v) + line(g + 1, b + 1) * v) * s)
    }
  }
}
const tables = new Map<string, Float32Array>()
function byHand(source: Source, w: number, h: number, grade: Grade, name: string) {
  const { canvas, c } = keep(name, undefined, w, h)
  c.clearRect(0, 0, w, h)
  c.drawImage(source, 0, 0, w, h)
  if (!hasColor(grade)) return canvas
  try {
    const key = named(grade), steps = stepsOf(grade), colors = tables.get(key) ?? colorTable(grade, steps)
    if (tables.size > KEPT) tables.clear()
    tables.set(key, colors)
    const data = c.getImageData(0, 0, w, h)
    applyTable(data.data, colors, steps)
    c.putImageData(data, 0, 0)
  } catch { /* A picture the browser will not let us read is shown as it is. */ }
  return canvas
}
