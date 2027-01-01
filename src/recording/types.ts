import type { Cutout, CutoutStatus } from './cutout'
/** What the native recording session reports. It owns this state, the window only shows it. */
export type Phase = 'setup' | 'preparing' | 'countdown' | 'recording' | 'paused' | 'finalizing'
export type SourceKind = 'camera' | 'phone' | 'window' | 'display' | 'microphone' | 'system'
export type SourceStatus = 'opening' | 'live' | 'stalled' | 'lost' | 'released'

/** A picture turns by a quarter at a time. */
export type Turn = 0 | 90 | 180 | 270

export type Rect = { x: number; y: number; w: number; h: number }

/** One picture in the frame, listed from the back to the front. Positions run from 0 to 1. */
export type Tile = {
  source: string; rect: Rect
  /** The only part of the source that is drawn. Zoom and pan work inside it. */
  crop: Rect; zoom: number; panX: number; panY: number
  fit: boolean; mirror: boolean; circle: boolean; border: boolean
}

export type Look = {
  exposure: number; brightness: number; contrast: number; warmth: number; saturation: number
  tint: number; shadows: number; highlights: number
  /** Colour added to the shadows, midtones and highlights: blue to the right, red upwards. */
  balance: [Point, Point, Point]
}
export type Point = [number, number]

/** A setting the camera itself offers. */
export type Control = {
  id: 'exposure' | 'whiteBalance' | 'focus'
  min: number; max: number; step: number; value: number; auto: boolean; canAuto: boolean; canManual: boolean
}

export type Source = {
  id: string; kind: SourceKind; label: string; device: string; deviceId: string
  status: SourceStatus
  failure: { reason: 'denied' | 'busy' | 'lost' | 'failed'; message: string } | null
  /** A phone that says it is working hard. */
  strained: boolean
  /** A phone's microphone that is muted on the phone itself. */
  away?: boolean
  /** Degrees the picture is turned clockwise by hand. */
  turn?: Turn
  mode: string; controls: Control[]; look: Look; cutout: Cutout; cutoutStatus: CutoutStatus | null; gain: number
  /** Added ahead of the fader: 0, 10 or 20 dB. Microphones only. */
  boost: number
  /** Listening to this microphone for a few seconds to set its level. */
  leveling: boolean
  /** What the last automatic level did, until the level is changed by hand. */
  levelNote: string | null
  muted: boolean; clean: boolean; cancel: boolean; heard: boolean; cursor: boolean
  /** A window chosen in Windows mode that is minimized, holding its last picture. */
  minimized?: boolean
  /** Pixels it delivers, or zero before the first picture. */
  width: number; height: number
}

export type Container = 'mp4' | 'mkv'
export type Quality = 'standard' | 'high' | 'best'
export type Output = {
  resolution: 720 | 1080 | 2160 | 4320; portrait: boolean; fps: 30 | 60; quality: Quality; container: Container; folder: string; name: string
  /** Keep every sound on its own track beside the mix, with the played sound. */
  separateTracks: boolean
}

export type Saved = { fps: number; path: string; name: string; duration: number; bytes: number; width: number; height: number; note: string | null; marks: number[]; trackSources: [string, string][] }
export type Unfinished = { id: string; name: string; started: number; seconds: number; bytes: number }

/** How long one part of a frame takes, in milliseconds, over the last five seconds. */
export type StageView = { name: string; mean: number; worst: number; rate: number }

/** What a recording is costing this computer. Zero where Windows would not say. */
export type Usage = { cpu: number; memory: number; total: number; writing: number; stages: StageView[] }

export type Session = {
  sequence: number
  phase: Phase
  /** The take being closed is thrown away, not saved. */
  canceling: boolean
  sources: Source[]
  scene: { revision: number; tiles: Tile[] }
  output: Output
  monitoring: boolean
  /** Headphone level in decibels. The recording never changes with it. */
  monitorLevel: number
  master: number
  /** Keeps this window out of every screen capture. */
  shield: boolean
  /** Seconds marked in the running take. */
  marks: number[]
  countdown: number
  encoderCheck: { Ok: string } | { Err: string } | null
  progress: {
    frames: number; seconds: number; bytes: number; late: number; waiting: number; rolled: number; encoder: string; secondsLeft: number | null; paused: string | null
    usage: Usage
  }
  saved: Saved | null
  problem: string | null
  unfinished: Unfinished[]
  free: number | null
  /** The live stream and where it goes. It runs beside a take or without one. */
  live: LiveState
}

export type LiveQuality = 'full' | 'light'
export type LinkState = 'off' | 'connecting' | 'live' | 'retrying' | 'failed'
/** One place to stream to. The key of a pasted link itself never reaches the window: `masked` only hints at it. */
export type Destination = {
  id: string; name: string; masked: string; on: boolean; state: LinkState
  seconds: number; retryIn: number; message: string | null; kilobits: number; dropped: number
  /** Set when it goes live on a connected YouTube channel instead of a pasted link. */
  channel: string | null; details: LiveDetails | null
  /** Where to watch it, while it is being sent to. */
  watch: string | null
}
export type LivePrivacy = 'public' | 'unlisted' | 'private'
/** What viewers see of a stream on a connected channel. */
export type LiveDetails = { title: string; description: string; privacy: LivePrivacy; madeForKids: boolean }
export type LiveState = {
  on: boolean; quality: LiveQuality; destinations: Destination[]; seconds: number
  /** Kilobits a second the destinations that are on will need, and what is leaving now. */
  needed: number; sending: number; dropped: number; encoder: string | null; problem: string | null
}

export type Input = { id: string; name: string; kind: 'camera' | 'microphone' }
/** Somewhere to listen. `default` is the one Windows plays on now. */
export type Speaker = { id: string; name: string; wireless: boolean; default: boolean }

export const isPicture = (kind: SourceKind) => kind === 'camera' || kind === 'phone' || kind === 'window' || kind === 'display'
export const isScreen = (kind: SourceKind) => kind === 'window' || kind === 'display'
