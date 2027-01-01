// Reads the footage of an export in the order it plays. Asking a video element for every frame
// makes it look the place up again each time, which on long recordings takes most of the export.
// Here the file's packets go to the decoder once, one after the other.

import type { Input, InputVideoTrack, VideoSample } from 'mediabunny'

/** Two times closer than this are the same moment: file times are fractions, timeline times are not. */
export const SAME_MOMENT = 0.0005
/** How long one read may take before it is tried again. A busy computer or a sleeping disk can need many seconds. */
export const PATIENCE_MS = 30000

export type Frame = VideoFrame | HTMLCanvasElement

type Open = { input: Input; track: InputVideoTrack; upright: boolean; samples: (from: number, end?: number) => AsyncGenerator<VideoSample, void, unknown> }

async function openFile(url: string): Promise<Open | undefined> {
  // Loaded when an export starts, so opening the app does not wait for it.
  const { ALL_FORMATS, Input, UrlSource, VideoSampleSink } = await import('mediabunny')
  const input = new Input({ source: new UrlSource(url, { getRetryDelay: attempts => (attempts < 2 ? 0.2 : null) }), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    // A video element tone maps HDR and blends see-through footage its own way, so it keeps those.
    if (track && (await track.canDecode()) && !(await track.hasHighDynamicRange()) && !(await track.canBeTransparent())) {
      const shape = await track.getPixelAspectRatio()
      const upright = (await track.getRotation()) === 0 && !(await track.getFlip()) && shape.num === shape.den
      const sink = new VideoSampleSink(track)
      return { input, track, upright, samples: (from,end) => sink.samples(from,end) }
    }
  } catch { /* A file this cannot read is shown by a video element instead. */ }
  input.dispose()
  return undefined
}

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    work,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('The footage took too long to read.')), PATIENCE_MS) }),
  ]).finally(() => clearTimeout(timer))
}

/** Hands out the frame showing at a time, for times that only go forwards. */
export class FrameReader {
  private frames?: AsyncGenerator<VideoSample, void, unknown>
  private current?: VideoSample
  private next?: VideoSample
  private shown?: Frame
  private readonly file: Pick<Open, 'upright' | 'samples'>
  constructor(file: Pick<Open, 'upright' | 'samples'>) { this.file = file }

  /** The last frame that starts at or before `time`, or the first one when the footage starts later. */
  async at(time: number, end?:number): Promise<Frame> {
    if (!this.current || time + SAME_MOMENT < this.current.timestamp) {
      this.close()
      this.frames = this.file.samples(time + SAME_MOMENT, end)
      this.current = await this.pull()
      this.next = await this.pull()
    }
    while (this.next && this.next.timestamp <= time + SAME_MOMENT) {
      this.forget()
      this.current = this.next
      this.next = await this.pull()
    }
    if (!this.current) throw Error('There is no picture at that time.')
    return (this.shown ??= this.picture(this.current))
  }

  private backwards: { time:number; picture:Frame }[] = []

  // Decode a bounded group in display order. Hold at most six frames per reversed layer.
  async reverse(time: number, step: number): Promise<Frame> {
    if (Math.abs((this.backwards[0]?.time ?? Infinity) - time) > 1e-7) {
      this.clearReverse()
      for (let i=5; i>=0; i--) {
        const at = i ? time-i*step : Math.max(0, time)
        if (at < 0) continue
        const frame = await this.at(at)
        this.backwards.unshift({time:at, picture:'clone' in frame ? frame.clone() : frame})
      }
    }
    const next = this.backwards.shift()!
    if (this.shown && 'close' in this.shown) this.shown.close()
    this.shown = next.picture
    return next.picture
  }

  private clearReverse() {
    for (const {picture} of this.backwards) if ('close' in picture) picture.close()
    this.backwards = []
  }

  private async pull() {
    const step = await inTime(this.frames!.next())
    return step.done ? undefined : step.value
  }

  /** A frame as it is meant to be seen: a phone's sideways picture is turned upright. */
  private picture(sample: VideoSample): Frame {
    if (this.file.upright) return sample.toVideoFrame()
    const canvas = document.createElement('canvas')
    canvas.width = sample.displayWidth
    canvas.height = sample.displayHeight
    sample.draw(canvas.getContext('2d')!, 0, 0, canvas.width, canvas.height)
    return canvas
  }

  private forget() {
    if (this.shown && 'close' in this.shown) this.shown.close()
    this.shown = undefined
    this.current?.close()
    this.current = undefined
  }

  close() {
    this.clearReverse()
    this.forget()
    this.next?.close()
    this.next = undefined
    void this.frames?.return().catch(() => {})
    this.frames = undefined
  }
}

/** The files of one export. Each is opened once, however many pieces were cut from it. */
export class Footage {
  private readonly files = new Map<string, Promise<Open | undefined>>()
  private readonly stumbled = new Set<string>()

  /** A reader for a file, or undefined when it has to be shown by a video element. */
  async reader(url: string): Promise<FrameReader | undefined> {
    if (typeof VideoDecoder === 'undefined') return undefined
    let file = this.files.get(url)
    if (!file) this.files.set(url, file = inTime(openFile(url)).catch(() => undefined))
    const open = await file
    return open && new FrameReader(open)
  }

  /**
   * After a reader failed part way: the file is opened afresh the first time, since a slow moment passes.
   * The second time readers are not used for it any more. True when it is worth asking for a reader again.
   */
  distrust(url: string): boolean {
    void this.files.get(url)?.then(open => open?.input.dispose()).catch(() => {})
    if (this.stumbled.has(url)) { this.files.set(url, Promise.resolve(undefined)); return false }
    this.stumbled.add(url)
    this.files.delete(url)
    return true
  }

  close() {
    for (const file of this.files.values()) void file.then(open => open?.input.dispose()).catch(() => {})
    this.files.clear()
  }
}
