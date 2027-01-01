import type { Destination, Session, Source } from '../src/recording/types'

// With `?record` in the address, the Record tab has a phone with its microphone, a camera and a screen.
const look = { exposure: 0, brightness: 0, contrast: 0, warmth: 0, saturation: 0, tint: 0, shadows: 0, highlights: 0, balance: [[0, 0], [0, 0], [0, 0]] }
const one = (id: string, kind: Source['kind'], label: string, more: Partial<Source> = {}) => ({
  id, kind, label, device: label, deviceId: id, status: 'live', failure: null, strained: false, mode: '1080p 30', controls: kind === 'camera' ? [
    { id: 'exposure', value: -5, min: -11, max: 1, step: 1, auto: true, canAuto: true, canManual: true },
    { id: 'focus', value: 40, min: 0, max: 250, step: 5, auto: false, canAuto: true, canManual: true },
  ] : [], look,
  cutout: { mode: 'off', backdrop: { kind: 'blur' }, model: '', edge: 0, softness: 0, key: [0, 1, 0], tolerance: .3 }, cutoutStatus: null, gain: 0, boost: 0, leveling: false, levelNote: null, muted: false, clean: false, cancel: false, heard: false, cursor: true,
  width: 1920, height: 1080, turn: 0, ...more,
}) as unknown as Source
const full = { x: 0, y: 0, w: 1, h: 1 }
const session = {
  sequence: 1, phase: 'setup', canceling: false, monitoring: false, monitorLevel: 0, master: 0, shield: false, marks: [], countdown: 0, encoderCheck: { Ok: 'Test' },
  sources: [one('p1', 'phone', 'Phone', { width: 1080, height: 1920 }), one('p1s', 'microphone', 'Phone microphone', { away: true, width: 0, height: 0 }), one('c1', 'camera', 'Desk camera'), one('m1', 'microphone', 'Desk mic', { width: 0, height: 0 })],
  scene: { revision: 1, tiles: [{ source: 'p1', rect: full, crop: full, zoom: 1, panX: .5, panY: .5, fit: false, mirror: false, circle: false, border: false }] },
  output: { resolution: 1080, portrait: false, fps: 30, quality: 'high', container: 'mp4', folder: 'C:/Videos', name: 'Take', separateTracks: false },
  progress: { frames: 0, seconds: 0, bytes: 0, late: 0, waiting: 0, rolled: 0, encoder: '', secondsLeft: null, paused: null, usage: { cpu: 18, memory: 1.4e9, total: 16e9, writing: 0, stages: [] } },
  saved: null, problem: null, unfinished: [], free: 1e11,
  live: { on: false, quality: 'full', destinations: [], seconds: 0, needed: 0, sending: 0, dropped: 0, encoder: null, problem: null },
} as unknown as Session

// `&cameras` adds two more, so there are several to switch between.
if (new URLSearchParams(location.search).has('cameras')) session.sources.push(one('c2', 'camera', 'Balcony camera'), one('c3', 'phone', 'Choir phone with a long name'))

// With `&rolling` a take keeps going until it is stopped.
const rolling = new URLSearchParams(location.search).has('rolling')
const next = (change: Partial<Session> = {}) => Object.assign(session, change, { sequence: session.sequence + 1 }) && structuredClone(session)
const set = (id: string, change: Partial<Source>) => next({ sources: session.sources.map(source => source.id === id ? { ...source, ...change } : source) })

let channel = { id: 'UCsmoke', title: 'Smoke channel', handle: '@smoke', avatar: null, live: false }
const place = (change: Partial<Destination>): Destination =>
  ({ id: '', name: '', masked: '', on: false, state: 'off', seconds: 0, retryIn: 0, message: null, kilobits: 0, dropped: 0, channel: null, details: null, watch: null, ...change })
/** The Live list, with `added` at its end when nothing is replaced. */
const live = (list: Destination[], before: Destination[] = session.live.destinations, on = session.live.on) =>
  next({ live: { ...session.live, on, destinations: [...before, ...list] } })

export const recording: Record<string, (args: any) => unknown> = {
  cutout_backdrops: () => [],
  recording_capabilities: () => ({ camera: true, microphone: true, screen: true, systemAudio: true, monitoring: true, phone: true, globalKeys: true, screenControls: true, chosenWindows: true, privacySettings: true }),
  recording_inputs: () => ({ inputs: [{ id: 'c1', name: 'Desk camera', kind: 'camera' }, { id: 'm1', name: 'Desk mic', kind: 'microphone' }], outputs: [], screenSupported: true }),
  recording_snapshot: () => next(),
  recording_show: () => next(),
  recording_preview: () => null,
  recording_scene: ({ scene }) => next({ scene }),
  recording_turn: ({ id, turn }) => set(id, { turn }),
  recording_look: ({ id, look }) => set(id, { look }),
  recording_mix: ({ id, gain, muted }) => set(id, { gain, muted }),
  // The rest only have to answer with the session.
  ...Object.fromEntries(['cancel_pairing', 'shield', 'focus', 'monitor', 'monitor_level', 'master', 'clean', 'cancel', 'boost', 'cutout', 'control', 'cursor', 'hear', 'level', 'rename', 'balance', 'remove', 'dismiss', 'live_quality', 'monitor_delay', 'mark'].map(name => [`recording_${name}`, () => next()])),
  // Pairing waits for good: no phone ever answers here.
  recording_pair_phone: () => {
    const room = 'abcdefgh234567ab'
    if (!session.sources.some(source => source.deviceId === room)) session.sources.push(one('pair', 'phone', 'New phone', { deviceId: room, status: 'opening', width: 0, height: 0 }))
    return { session: next(), room, url: `https://minividcut.zionstack.com/phone/#${room}.${'A'.repeat(43)}`, firewall: true }
  },
  recording_phone_code: () => '482915',
  recording_output: ({ output }) => next({ output }),
  // One channel that may upload, and may go live once that has been allowed.
  youtube_status: () => ({ configured: true, channels: [channel] }),
  youtube_connect: ({ live: asked }) => { channel = { ...channel, live: channel.live || asked }; return channel },
  recording_live_add_youtube:({ channels, details }) => live(channels.map((channel: string) => place({ id: channel, name: 'Smoke channel', masked: `Unlisted · ${details.title}`, on: true, channel, details }))),
  recording_live_details: ({ id, details }) => live(session.live.destinations.map(item => item.id === id ? { ...item, details, masked: `Unlisted · ${details.title}` } : item), []),
  recording_live_start: () => live(session.live.destinations.map(item => ({ ...item, state: 'live', seconds: 1, watch: 'https://youtu.be/smoke' })), [], true),
  recording_live_end: () => live(session.live.destinations.map(item => ({ ...item, state: 'off', watch: null })), [], false),
  // A take is over as soon as it starts, saved under the name it was given.
  recording_start: () => rolling ? next({ phase: 'recording' }) : next({ saved: { fps: 30, path: `C:/Videos/${session.output.name}.mp4`, name: `${session.output.name}.mp4`, duration: 5, bytes: 1e6, width: 1920, height: 1080, note: null, marks: [1, 3], trackSources: [] } }),
  recording_stop: () => next({ phase: 'setup' }),
  recording_cancel_take: () => next({ phase: 'setup' }),
}
