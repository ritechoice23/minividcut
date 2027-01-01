// Encodes the frames of an export on the graphics card. The encoded video goes to the desktop
// side, which puts it in the file beside the sound without encoding it again.

/** The fast way did not work here. The export starts again the slower way. */
export class FastExportError extends Error {}

export type EncoderPlan = { config: VideoEncoderConfig; /** The encoder writes the full range of levels, so the picture is brought to video levels first. */ full: boolean }
type Size = { width: number; height: number; fps: number }

/** The smallest H.264 level that carries this many pixels a second. */
export function h264Codec({ width, height, fps }: Size) {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16)
  const levels: [number, number, string][] = [[3600, 108000, '1f'], [8192, 245760, '28'], [8704, 522240, '2a'], [22080, 589824, '32'], [36864, 983040, '33'], [36864, 2073600, '34']]
  const level = levels.find(([frame, second]) => blocks <= frame && blocks * fps <= second)
  return level && 'avc1.6400' + level[2]
}

/** Bits a second for a size and smoothness: 12 Mbps for 1080p at 30, less than twice that at twice the frames. */
export const exportBitrate = ({ width, height, fps }: Size) =>
  Math.round(12e6 * Math.pow((width * height) / (1920 * 1080), 0.8) * Math.pow(fps / 30, 0.6))

/** What an encoder did to white and red, as brightness from 0 to 255. Undefined when it is not HD colour. */
export function encoderRange(white: number, red: number): 'full' | 'video' | undefined {
  const near = (value: number, wanted: number) => Math.abs(value - wanted) <= 6
  // Red is 54 of 255 in HD colour and 76 in the older one, so it tells the two apart.
  if (near(white, 253) && near(red, 54)) return 'full'
  if (near(white, 235) && near(red, 63)) return 'video'
  return undefined
}

/** Brings the picture from the full range of levels to the range video uses. */
export function toVideoLevels(ctx: CanvasRenderingContext2D, picture: HTMLCanvasElement) {
  const { width, height } = ctx.canvas
  // 219 of 255 parts picture over a grey gives 16 for black and 235 for white. Colour keeps 224 parts, hence the filter.
  ctx.globalAlpha = 1
  ctx.filter = 'none'
  ctx.fillStyle = '#717171'
  ctx.fillRect(0, 0, width, height)
  ctx.globalAlpha = 219 / 255
  ctx.filter = `saturate(${224 / 219})`
  ctx.drawImage(picture, 0, 0)
}

/** Enough pictures for an encoder that sends some out of order to do it now, and not in an export. */
const TRIAL = 8

/** Encodes and decodes a few test pictures, to know the encoder works, keeps their order and what it does to colour. */
async function tryEncoder(config: VideoEncoderConfig): Promise<EncoderPlan | undefined> {
  const canvas = document.createElement('canvas')
  canvas.width = config.width
  canvas.height = config.height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) return undefined
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#f00'
  ctx.fillRect(0, 0, canvas.width / 2, canvas.height)
  const chunks: EncodedVideoChunk[] = []
  let failed: unknown
  const fail = (error: unknown) => { failed ??= error }
  const encoder = new VideoEncoder({ output: chunk => { chunks.push(chunk) }, error: fail })
  let decoded: VideoFrame | undefined
  const decoder = new VideoDecoder({ output: frame => { decoded?.close(); decoded = frame }, error: fail })
  try {
    encoder.configure(config)
    for (let n = 0; n < TRIAL; n++) {
      const frame = new VideoFrame(canvas, { timestamp: Math.round((n * 1e6) / (config.framerate ?? 30)) })
      encoder.encode(frame, { keyFrame: n === 0 })
      frame.close()
    }
    await encoder.flush()
    // The desktop side numbers the frames as they come, so each has to come, and in order.
    if (chunks.length !== TRIAL || chunks.some((chunk, n) => n > 0 && chunk.timestamp <= chunks[n - 1].timestamp)) return undefined
    decoder.configure({ codec: config.codec })
    for (const chunk of chunks) decoder.decode(chunk)
    await decoder.flush()
    if (failed || !decoded || !decoded.format || !/^(NV12|I420)/.test(decoded.format)) return undefined
    const bytes = new Uint8Array(decoded.allocationSize())
    const [plane] = await decoded.copyTo(bytes)
    const level = (part: number) => bytes[plane.offset + plane.stride * (config.height >> 1) + Math.floor(config.width * part)]
    const range = encoderRange(level(0.75), level(0.25))
    return range && { config, full: range === 'full' }
  } finally {
    decoded?.close()
    if (encoder.state !== 'closed') encoder.close()
    if (decoder.state !== 'closed') decoder.close()
  }
}

/** How this computer encodes an export on its graphics card, or undefined when it should not. */
export async function planEncoder(size: Size): Promise<EncoderPlan | undefined> {
  const codec = h264Codec(size)
  // Linux keeps the other way: its web view encodes on the processor, which measured no faster and looks worse.
  if (!codec || typeof VideoEncoder === 'undefined' || !/Windows|Macintosh/.test(navigator.userAgent)) return undefined
  const config: VideoEncoderConfig = {
    codec, width: size.width, height: size.height, framerate: size.fps, bitrate: exportBitrate(size), bitrateMode: 'variable',
    hardwareAcceleration: 'prefer-hardware', latencyMode: 'quality', avc: { format: 'annexb' },
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    if (!(await VideoEncoder.isConfigSupported(config)).supported) return undefined
    return await Promise.race([tryEncoder(config), new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 8000) })])
  } catch { return undefined } finally { clearTimeout(timer) }
}

/** Frames waiting in the encoder. More would only hold memory. */
const WAITING = 6
/** Encoded bytes waiting for the desktop side. */
const UNSENT = 32 * 1024 * 1024
const STUCK_MS = 60000

export class FrameEncoder {
  private readonly encoder: VideoEncoder
  private readonly level?: CanvasRenderingContext2D
  private unsent: Uint8Array[] = []
  private bytes = 0
  private last = -1
  /** An export that goes on where it stopped can begin anywhere, and a stream has to begin with a whole picture. */
  private begun = false
  private sending?: Promise<void>
  private failure: unknown
  private readonly fps: number
  private readonly send: (bytes: Uint8Array, frames: number) => Promise<unknown>

  constructor(plan: EncoderPlan, fps: number, send: (bytes: Uint8Array, frames: number) => Promise<unknown>) {
    this.fps = fps
    this.send = send
    if (plan.full) {
      const canvas = document.createElement('canvas')
      canvas.width = plan.config.width
      canvas.height = plan.config.height
      this.level = canvas.getContext('2d', { alpha: false }) ?? undefined
      if (!this.level) throw new FastExportError('Canvas unavailable')
    }
    this.encoder = new VideoEncoder({
      output: chunk => {
        // The desktop side numbers the frames as they come, so they have to come in order.
        if (chunk.timestamp < this.last) this.failure ??= new FastExportError('The encoder changed the order of the frames.')
        this.last = chunk.timestamp
        const data = new Uint8Array(chunk.byteLength)
        chunk.copyTo(data)
        this.unsent.push(data)
        this.bytes += data.length
        this.sending ??= this.drain()
      },
      error: error => { this.failure ??= new FastExportError(String(error)) },
    })
    this.encoder.configure(plan.config)
  }

  /** Sends what is ready, in order. Frames that finish meanwhile go together in the next round. */
  private async drain() {
    try {
      while (this.unsent.length && !this.failure) {
        const batch = this.unsent
        this.unsent = []
        const joined = new Uint8Array(batch.reduce((total, part) => total + part.length, 0))
        let at = 0
        for (const part of batch) { joined.set(part, at); at += part.length }
        await this.send(joined, batch.length)
        this.bytes -= joined.length
      }
    } catch (error) { this.failure ??= error } finally { this.sending = undefined }
  }

  private async room() {
    const since = performance.now()
    while (!this.failure && (this.encoder.encodeQueueSize >= WAITING || this.bytes > UNSENT)) {
      if (this.bytes > UNSENT && this.sending) await this.sending
      else await new Promise<void>(resolve => {
        const timer = setTimeout(done, 100)
        const encoder = this.encoder
        function done() { clearTimeout(timer); encoder.removeEventListener('dequeue', done); resolve() }
        encoder.addEventListener('dequeue', done)
      })
      if (performance.now() - since > STUCK_MS) throw new FastExportError('The encoder stopped answering.')
    }
    if (this.failure) throw this.failure
  }

  async add(picture: HTMLCanvasElement, n: number) {
    await this.room()
    if (this.level) toVideoLevels(this.level, picture)
    const frame = new VideoFrame(this.level?.canvas ?? picture, { timestamp: Math.round((n * 1e6) / this.fps), duration: Math.round(1e6 / this.fps) })
    try { this.encoder.encode(frame, { keyFrame: !this.begun || n % (this.fps * 2) === 0 }); this.begun = true }
    catch (error) { throw this.failure ?? new FastExportError(String(error)) }
    finally { frame.close() }
  }

  async finish() {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([this.encoder.flush(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('The encoder stopped answering.')), STUCK_MS) })])
    } catch (error) { throw this.failure ?? new FastExportError(String(error)) } finally { clearTimeout(timer) }
    while (this.sending) await this.sending
    if (this.failure) throw this.failure
  }

  close() { if (this.encoder.state !== 'closed') this.encoder.close() }
}
