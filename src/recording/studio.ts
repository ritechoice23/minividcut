import { readCutout, type Cutout } from './cutoutModel.ts'
import { MIN_CLIP, type Clip } from '../clip.ts'
import type { Look, Output, Session, Source, SourceKind, Speaker } from './types'
import { isPicture, isScreen } from './types.ts'
import { PRESETS, type Preset } from './layout.ts'

export const NEUTRAL: Look = { exposure: 0, brightness: 0, contrast: 0, warmth: 0, saturation: 0, tint: 0, shadows: 0, highlights: 0, balance: [[0, 0], [0, 0], [0, 0]] }

/** Starting points. Each one replaces the whole correction. */
export const LOOKS: { id: string; label: string; look: Look }[] = [
  { id: 'natural', label: 'Natural', look: NEUTRAL },
  { id: 'warm', label: 'Warm', look: { ...NEUTRAL, warmth: 14, tint: 3, shadows: 8 } },
  { id: 'cool', label: 'Cool', look: { ...NEUTRAL, warmth: -14, contrast: 4 } },
  { id: 'vivid', label: 'Vivid', look: { ...NEUTRAL, contrast: 12, saturation: 14, highlights: 6 } },
  // Everyday phone-camera feels, described by what they do rather than by whose they are.
  { id: 'clear', label: 'Clear & bright', look: { ...NEUTRAL, exposure: .3, brightness: 4, contrast: 6, saturation: 8, warmth: -3, shadows: 16, highlights: -10 } },
  { id: 'pop', label: 'Vivid pop', look: { ...NEUTRAL, exposure: .2, contrast: 12, saturation: 22, warmth: -6, tint: -2, shadows: 10, highlights: -6 } },
  { id: 'depth', label: 'Rich depth', look: { ...NEUTRAL, contrast: 14, saturation: 8, warmth: 8, tint: 2, shadows: -6, highlights: -10 } },
  { id: 'soft', label: 'Soft', look: { ...NEUTRAL, contrast: -12, shadows: 18, highlights: -14, saturation: -4 } },
  { id: 'cinema', label: 'Cinema', look: { ...NEUTRAL, contrast: 10, saturation: -4, balance: [[.16, -.2], [0, 0], [-.2, .14]] } },
  { id: 'mono', label: 'Black & white', look: { ...NEUTRAL, contrast: 8, saturation: -50 } },
]

/** Video bits per second at 1080p30. Matches the encoder profiles on the native side. */
const MEGABITS = { standard: 6, high: 12, best: 20 } as const
export const QUALITY_LABEL = { standard: 'Standard', high: 'High', best: 'Best' } as const

export function megabits({ resolution, fps, quality }: Pick<Output, 'resolution' | 'fps' | 'quality'>) {
  return Math.floor(MEGABITS[quality] * ({ 720: .5, 1080: 1, 2160: 4, 4320: 12 }[resolution]) * (fps === 60 ? 1.5 : 1))
}

/** Decimal gigabytes for an hour of video with 192 kbps sound. */
export const hourlySize = (output: Pick<Output, 'resolution' | 'fps' | 'quality'>) => `${((megabits(output) + .192) * .45).toFixed(1)} GB / hr`

export function bytesLabel(bytes: number) {
  if (bytes >= 1e11) return `${Math.round(bytes / 1e9)} GB`
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 1 : 2)} GB`
  return `${Math.round(bytes / 1e6)} MB`
}

export function clockLabel(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds))
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60].map(part => String(part).padStart(2, '0')).join(':')
}

const signed = (value: number, digits = 0) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(digits)}`
export const exposureLabel = (value: number) => `${signed(value, 1)} EV`
export const adjustmentLabel = (value: number) => signed(Math.round(value))
export const levelLabel = (decibels: number) => decibels <= -60 ? '−∞ dB' : `${signed(Math.min(0, Math.round(decibels)))} dB`
export const gainLabel = (value: number) => value <= -60 ? '−∞ dB' : `${signed(Math.round(value))} dB`

/**
 * Faders run from silence up to `top` dB, with 0 dB three quarters along where hands expect it.
 * The master stops at +12 dB. An input goes to +24 dB, and a microphone that is still too quiet
 * can add a boost ahead of it.
 */
const UNITY = .75
export const FADER_TOP = 12
export const INPUT_TOP = 24
/** What a microphone's boost button steps through, in decibels. */
export const BOOSTS = [0, 10, 20] as const
export const faderGain = (place: number, top = FADER_TOP) => place >= UNITY ? (place - UNITY) / (1 - UNITY) * top : -60 * (1 - place / UNITY) ** 1.6
export const faderPlace = (gain: number, top = FADER_TOP) => gain >= 0 ? Math.min(1, UNITY + gain / top * (1 - UNITY)) : UNITY * (1 - (Math.min(60, -gain) / 60) ** (1 / 1.6))
/** The next boost after this one, wrapping back to none. */
export const nextBoost = (boost: number) => BOOSTS[(BOOSTS.findIndex(step => step === boost) + 1) % BOOSTS.length]
/** What an input's level adds up to: the fader and the boost. */
export const totalGain = (source: { gain: number; boost?: number }) => source.gain + (source.boost ?? 0)
/** How far the meter fills. The scale ends at −45 dB, so speech uses most of it. */
export const meterFill = (decibels: number) => Math.min(100, Math.max(0, 100 + decibels * 2.2))

/** The last two folders, which is enough to recognise the place. */
export function folderLabel(folder: string) {
  return folder.split(/[\\/]/).filter(Boolean).slice(-2).join(' / ') || 'Choose a folder'
}

/** The first camera is the host's and the second the guest's. Anything after that is numbered. */
export function nextLabel(kind: 'camera' | 'microphone', sources: Pick<Source, 'kind' | 'label'>[]) {
  const what = kind === 'camera' ? 'camera' : 'mic'
  const used = new Set(sources.filter(source => source.kind === kind).map(source => source.label))
  const names = [`Host ${what}`, `Guest ${what}`, ...Array.from({ length: 8 }, (_, index) => `${what === 'mic' ? 'Mic' : 'Camera'} ${index + 3}`)]
  return names.find(name => !used.has(name)) ?? names[names.length - 1]
}

const KIND_LABEL: Record<SourceKind, string> = { camera: 'Camera', phone: 'Phone camera', window: 'Window', display: 'Display', microphone: 'Microphone', system: 'System audio' }

export function sourceDetail(source: Source) {
  if (source.failure) return source.failure.message
  if (source.minimized) return 'Minimized, showing its last picture until you restore it'
  if (source.status === 'lost') return 'No picture from this device'
  if (source.status === 'stalled') return 'Waiting for a picture…'
  if (source.status === 'opening') return 'Starting…'
  if (source.kind === 'phone') return source.mode || 'Phone camera'
  return isScreen(source.kind) ? KIND_LABEL[source.kind] : source.device
}

export type Health = { tone: 'good' | 'warn' | 'bad'; text: string }

/** The one thing worth saying about the session, most urgent first. */
export function health(session: Session, shown: string[]): Health {
  const { phase, progress, sources } = session
  if (phase === 'preparing') return { tone: 'good', text: 'Getting ready…' }
  if (phase === 'countdown') return { tone: 'good', text: 'Recording starts soon' }
  if (phase === 'finalizing') return { tone: 'good', text: 'Saving your recording…' }
  const broken = sources.find(source => (shown.includes(source.id) || !isPicture(source.kind)) && (source.status === 'lost' || source.failure))
  if (phase === 'paused' && progress.paused) return { tone: 'warn', text: progress.paused }
  if (broken) return { tone: 'bad', text: `${broken.label} is disconnected` }
  if (phase === 'setup' && session.encoderCheck && 'Err' in session.encoderCheck) return { tone: 'bad', text: 'Lower resolution or frame rate' }
  if (phase === 'setup') return { tone: 'good', text: shown.length ? 'Ready to record' : 'Add a camera or share a screen' }
  if (progress.secondsLeft !== null && progress.secondsLeft < 300) return { tone: 'warn', text: `Disk almost full · ${clockLabel(progress.secondsLeft)} left` }
  if (progress.rolled > 0) return { tone: 'warn', text: 'The encoder restarted · recording continues, joined when you stop' }
  // The encoder is behind but the recording carries on: what it has not reached is encoded after Stop.
  const fps = session.output?.fps ?? 30
  if (progress.waiting > fps * 2) return { tone: 'warn', text: `Encoding is catching up · ${clockLabel(progress.waiting / fps)} queued` }
  // A few late frames right after the start are normal, a steady share is not.
  if (progress.frames > 300 && progress.late / progress.frames > .02) return { tone: 'warn', text: 'This computer is falling behind' }
  return { tone: 'good', text: phase === 'paused' ? 'Paused' : 'Saving locally' }
}

/** Where a colour wheel points, in words. */
export function balanceLabel([x, y]: Look['balance'][number]) {
  const amount = Math.round(Math.hypot(x, y) * 100)
  if (!amount) return 'Neutral'
  const names = ['Blue', 'Magenta', 'Red', 'Yellow', 'Green', 'Cyan']
  const turn = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360
  // Where each colour sits on the wheel.
  const at = [355, 50, 103, 175, 230, 283]
  const away = (angle: number) => Math.min(Math.abs(turn - angle), 360 - Math.abs(turn - angle))
  return `${names[at.indexOf([...at].sort((a, b) => away(a) - away(b))[0])]} ${amount}%`
}

/** A moment is marked just after it happened, so each clip reaches back and ends soon after. */
export function momentClips(marks: number[], duration: number): Clip[] {
  return marks.map((at, index) => ({ id: index + 1, start: Math.max(0, at - 25), end: Math.min(duration, at + 5), title: `Moment ${index + 1}` }))
    .filter(clip => clip.end - clip.start >= MIN_CLIP)
}

/**
 * Where the delay slider's usual range ends. **Not a limit.** Headphones differ far more
 * than we can guess, so a larger number is kept, dragged and remembered like any other.
 */
export const USUAL_DELAY = 600
/** Past this the preview visibly lags, so the panel says what it is doing. */
export const LONG_DELAY = 1000
/** What Bluetooth headphones usually add. Windows does not report the real figure. */
const WIRELESS_DELAY = 200
/** Where monitoring plays and how late that output is. An unplugged choice falls back to the default. */
export function listening(outputs: Speaker[], { monitorDevice, monitorDelays, matchPreview }: Pick<Preferences, 'monitorDevice' | 'monitorDelays'> & Partial<Pick<Preferences, 'matchPreview'>>) {
  const chosen = outputs.find(output => output.id === monitorDevice)
  const output = chosen ?? outputs.find(output => output.default)
  const own = output && monitorDelays[output.id]
  return { device: chosen?.id ?? '', output, wireless: Boolean(output?.wireless), automatic: own === undefined, delay: own ?? (output?.wireless ? WIRELESS_DELAY : 0), match: matchPreview !== false }
}
export type Listening = ReturnType<typeof listening>

/**
 * How long the preview waits so that picture and headphones match. The preview is drawn from
 * the newest pictures, recording or not, so the whole of the headphones' delay is waited.
 */
export const previewHold = ({ delay, match }: Pick<Listening, 'delay' | 'match'>) => match ? Math.max(0, delay) : 0

/** System audio is recorded from the default output, so listening there would record it twice. */
export const wouldEcho = (sources: Pick<Source, 'kind' | 'muted'>[], { device, output }: Pick<Listening, 'device' | 'output'>) =>
  sources.some(source => source.kind === 'system' && !source.muted) && (!device || Boolean(output?.default))

/** Remembered between visits. Never which devices were on, window titles or pictures. */
export type Preferences = {
  version: 1
  name: string; folder: string; portrait: boolean; resolution: Output['resolution']; fps: 30 | 60
  quality: Output['quality']; container: Output['container']; separateTracks: boolean; countdown: number
  presets: { landscape: Preset; portrait: Preset }
  /** Picture corrections and levels by device. */
  looks: Record<string, Look>
  /** Background removal by device. */
  cutouts: Record<string, Cutout>
  /** Looks someone saved by name, next to the built-in ones. */
  saved: SavedLook[]
  gains: Record<string, number>
  /** The boost added to a microphone, by device. Left out when there is none. */
  boosts: Record<string, number>
  /** Microphones that are cleaned up. */
  clean: string[]
  /** Microphones that have the sound of the speakers taken back off them. */
  cancel: string[]
  /** Microphones left out of the headphones. */
  unheard: string[]
  /** Where to listen, or empty for the Windows default, and the delay set by hand for each output. */
  monitorDevice: string
  /** Headphone level in decibels, kept apart from the recording's own master. */
  monitorLevel: number
  monitorDelays: Record<string, number>
  /** Hold the preview back to match the headphones. Off shows every picture the moment it arrives. */
  matchPreview: boolean
  master: number
  /** Keep this window out of screen recordings, and out of the way while a display is recorded. */
  shield: boolean
  minimize: boolean
}

export const DEFAULTS: Preferences = {
  version: 1, name: 'Recording', folder: '', portrait: false, resolution: 1080, fps: 30, quality: 'high', container: 'mp4', separateTracks: false, countdown: 3,
  presets: { landscape: 'side', portrait: 'stacked' }, looks: {}, cutouts: {}, saved: [], gains: {}, boosts: {}, clean: [], cancel: [], unheard: [], monitorDevice: '', monitorDelays: {}, monitorLevel: 0, matchPreview: true, master: 0, shield: true, minimize: true,
}

const pick = <T>(value: unknown, allowed: readonly T[], fallback: T) => allowed.includes(value as T) ? value as T : fallback
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const names = (value: unknown): string[] => Array.isArray(value) ? value.filter(id => typeof id === 'string').slice(-30) : []
const within = (value: unknown, low: number, high: number) => typeof value === 'number' && value >= low && value <= high

/** A correction is kept only when every part of it is in range. */
function validLook(look: Look) {
  const { exposure, balance, ...rest } = look
  const points = Array.isArray(balance) && balance.length === 3 &&
    balance.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) && Math.hypot(point[0], point[1]) <= 1)
  return points && within(exposure, -2, 2) && Object.values(rest).every(value => within(value, -50, 50))
}

/** Reads saved preferences. Anything damaged falls back to its default. */
export function readPreferences(text: string | null): Preferences {
  let data: Record<string, unknown> = {}
  try { data = record(JSON.parse(text ?? '')) } catch { /* Start from the defaults. */ }
  if (data.version !== 1) return DEFAULTS
  const presets = record(data.presets)
  const ids = PRESETS.map(preset => preset.id)
  // Corrections saved before a setting existed leave it neutral.
  const looks = Object.entries(record(data.looks)).map(([id, value]) => [id, { ...NEUTRAL, ...record(value) }] as const).filter(([, look]) => validLook(look as Look))
  const saved: SavedLook[] = []
  for (const item of Array.isArray(data.saved) ? data.saved : []) {
    const { id, label, look } = record(item)
    const whole = { ...NEUTRAL, ...record(look) } as Look
    if (typeof id !== 'string' || typeof label !== 'string' || !label.trim() || !validLook(whole) || saved.some(old => old.id === id)) continue
    saved.push({ id: id.slice(0, 40), label: label.trim().slice(0, 40), look: whole })
  }
  return {
    version: 1,
    name: typeof data.name === 'string' && data.name.trim() ? data.name.slice(0, 80) : DEFAULTS.name,
    folder: typeof data.folder === 'string' ? data.folder : '',
    portrait: data.portrait === true,
    resolution: pick(data.resolution, [720, 1080, 2160, 4320] as const, 1080),
    fps: pick(data.fps, [30, 60] as const, 30),
    quality: pick(data.quality, ['standard', 'high', 'best'] as const, 'high'),
    container: pick(data.container, ['mp4', 'mkv'] as const, 'mp4'),
    separateTracks: data.separateTracks === true,
    countdown: pick(data.countdown, [0, 3, 5], 3),
    presets: { landscape: pick(presets.landscape, ids, 'side'), portrait: pick(presets.portrait, ids, 'stacked') },
    looks: Object.fromEntries(looks.slice(-30)) as Record<string, Look>,
    cutouts: Object.fromEntries(Object.entries(record(data.cutouts)).flatMap(([id, value]) => { const cutout = readCutout(value); return cutout ? [[id, cutout] as const] : [] }).slice(-30)),
    saved: saved.slice(-MAX_SAVED_LOOKS),
    gains: Object.fromEntries(Object.entries(record(data.gains)).filter(([, value]) => within(value, -60, INPUT_TOP)).slice(-30)) as Record<string, number>,
    boosts: Object.fromEntries(Object.entries(record(data.boosts)).filter(([, value]) => value === 10 || value === 20).slice(-30)) as Record<string, number>,
    clean: names(data.clean),
    cancel: names(data.cancel),
    unheard: names(data.unheard),
    monitorDevice: typeof data.monitorDevice === 'string' ? data.monitorDevice : '',
    monitorLevel: within(data.monitorLevel, -40, 12) ? data.monitorLevel as number : 0,
    // Any delay that was set is kept. Dropping a large one would silently undo the
    // correction someone made by ear for headphones we have never seen.
    monitorDelays: Object.fromEntries(Object.entries(record(data.monitorDelays))
      .filter(([, value]) => typeof value === 'number' && Number.isFinite(value) && value >= 0).slice(-30)) as Record<string, number>,
    matchPreview: data.matchPreview !== false,
    master: within(data.master, -60, 12) ? data.master as number : 0,
    shield: data.shield !== false,
    minimize: data.minimize !== false,
  }
}

/** A look someone tuned and kept, to use again on any camera. */
export type SavedLook = { id: string; label: string; look: Look }
export const MAX_SAVED_LOOKS = 24

export const sameLook = (a: Look, b: Look) => (Object.keys(NEUTRAL) as (keyof Look)[]).every(key => String(a[key]) === String(b[key]))

/** Less than this much video waiting is too little to base a percentage on. */
const MEANINGFUL_SECONDS = 1

/**
 * What the "Finishing your recording" card can honestly say. Until the encoder has had at least a
 * second of video to work through, a percentage and a time left would only be noise (a short
 * recording would read 0% and 00:00 still to encode), so the estimate stays unknown.
 */
export function finishingEstimate(peak: number, waiting: number, fps: number): { known: false } | { known: true; percent: number; left: number } {
  if (!(fps > 0) || peak < fps * MEANINGFUL_SECONDS) return { known: false }
  const done = Math.max(0, Math.min(1, 1 - waiting / peak))
  return { known: true, percent: Math.min(99, Math.floor(done * 100)), left: waiting / fps }
}
