import type { Cutout } from './cutout'
import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { Input, LiveDetails, LiveQuality, Look, Output, Session, Speaker, Tile, Turn } from './types'

export type Pairing = { session: Session; room: string; url: string; firewall: boolean | null }

const call = (command: string, args?: Record<string, unknown>) => invoke<Session>(`recording_${command}`, args)

/** Everything the Record tab may ask the native session to do. Each call returns the new state. */
export const recorder = {
  inputs: () => invoke<{ inputs: Input[]; outputs: Speaker[]; screenSupported: boolean }>('recording_inputs'),
  snapshot: () => call('snapshot'),
  add: (device: string, label: string) => call('add', { device, label }),
  pairPhone: (replace?: string) => invoke<Pairing>('recording_pair_phone', { replace: replace ?? null }),
  phoneCode: (room: string) => invoke<string>('recording_phone_code', { room }),
  cancelPairing: (room: string) => call('cancel_pairing', { room }),
  pickScreen: (replace?: string, single = false) => call('pick_screen', { replace: replace ?? null, single }),
  remove: (id: string) => call('remove', { id }),
  reconnect: (id: string, device?: string) => call('reconnect', { id, device: device ?? null }),
  rename: (id: string, label: string) => call('rename', { id, label }),
  scene: (revision: number, tiles: Tile[]) => call('scene', { scene: { revision, tiles } }),
  look: (id: string, look: Look) => call('look', { id, look }),
  /** Turns a picture clockwise by hand, in the preview and in the file. */
  turn: (id: string, turn: Turn) => call('turn', { id, turn }),
  cutout: (id: string, cutout: Cutout) => call('cutout', { id, cutout }),
  mix: (id: string, gain: number, muted: boolean) => call('mix', { id, gain, muted }),
  master: (gain: number) => call('master', { gain }),
  monitorLevel: (gain: number) => call('monitor_level', { gain }),
  monitorDelay: (milliseconds: number) => call('monitor_delay', { milliseconds }),
  clean: (id: string, on: boolean) => call('clean', { id, on }),
  cancel: (id: string, on: boolean) => call('cancel', { id, on }),
  boost: (id: string, boost: number) => call('boost', { id, boost }),
  /** Listens to a microphone for a few seconds and sets its level, or stops listening. */
  level: (id: string, on: boolean) => call('level', { id, on }),
  shield: (on: boolean) => call('shield', { on }),
  /** Previews one whole source for the crop tool. The file never changes. */
  focus: (id: string | null) => call('focus', { id }),
  balance: (id: string) => call('balance', { id }),
  mark: (undo = false) => call('mark', { undo }),
  control: (id: string, control: string, value: number | null) => call('control', { id, control, value }),
  cursor: (id: string, shown: boolean) => call('cursor', { id, shown }),
  /** Without a device it plays on the Windows default. */
  monitor: (on: boolean, device?: string) => call('monitor', { on, device: device || null }),
  hear: (id: string, on: boolean) => call('hear', { id, on }),
  output: (output: Output) => call('output', { output }),
  show: (visible: boolean) => call('show', { visible }),
  start: (countdown: number, silent: boolean, minimize: boolean, continueFrom?: string) => call('start', { countdown, silent, minimize, continueFrom: continueFrom ?? null }),
  pause: (paused: boolean) => call('pause', { paused }),
  stop: () => call('stop'),
  /** Ends the take without saving it. `cancel` above is about echo. */
  cancelTake: () => call('cancel_take'),
  dismiss: () => call('dismiss'),
  recover: (id: string) => call('recover', { id }),
  discard: (id: string) => call('discard', { id }),
  reveal: () => invoke<void>('recording_reveal'),
  privacy: (camera: boolean) => invoke<void>('recording_privacy', { camera }),
  /** Streaming. A pasted link is handed over once and kept in the system keyring. */
  liveAdd: (link: string) => call('live_add', { link }),
  /** Goes live on connected YouTube channels, with no link to copy. */
  liveAddYouTube: (channels: string[], details: LiveDetails) => call('live_add_youtube', { channels, details }),
  liveDetails: (id: string, details: LiveDetails) => call('live_details', { id, details }),
  liveRemove: (id: string) => call('live_remove', { id }),
  liveRename: (id: string, name: string) => call('live_rename', { id, name }),
  liveToggle: (id: string, on: boolean) => call('live_toggle', { id, on }),
  liveQuality: (quality: LiveQuality) => call('live_quality', { quality }),
  liveStart: () => call('live_start'),
  liveEnd: () => call('live_end'),
}

export const onSession = (run: (session: Session) => void) => listen<Session>('recording-state', event => run(event.payload))
export type Meters = { peaks: Record<string, number>; echo: Record<string, number> }
export const onLevels = (run: (meters: Meters) => void) => listen<Meters>('recording-levels', event => run(event.payload))
export const onCloseRequest = (run: () => void) => listen('recording-close', run)

type Painter = (picture: ImageBitmap) => void
/** Canvases waiting for pictures: '' is the preview, 'whole' the source being cropped and the rest are source ids. */
const painters = new Map<string, Set<Painter>>()

export function paint(id: string, painter: Painter) {
  const group = painters.get(id) ?? new Set()
  painters.set(id, group.add(painter))
  return () => { group.delete(painter) }
}

/** Starts the small pictures. One preview is on its way at a time, so a busy window only skips frames. */
export function connectPreview() {
  const channel = new Channel<ArrayBuffer>()
  channel.onmessage = async data => {
    const bytes = new Uint8Array(data)
    const id = new TextDecoder().decode(bytes.subarray(1, 1 + bytes[0]))
    try {
      const picture = await createImageBitmap(new Blob([bytes.subarray(1 + bytes[0])], { type: 'image/jpeg' }))
      painters.get(id)?.forEach(painter => painter(picture))
      picture.close()
    } catch { /* A damaged preview picture is replaced by the next one. */ }
    if (!id || id === 'whole') void invoke('recording_preview_shown').catch(() => {})
  }
  return invoke<void>('recording_preview', { channel })
}

/** Sends only the newest of a burst of changes, one at a time, so dragging never queues up. */
export function latest<T extends unknown[]>(send: (...args: T) => Promise<unknown>) {
  let waiting: T | null = null
  let running = false
  return async (...args: T) => {
    waiting = args
    if (running) return
    running = true
    try {
      while (waiting) {
        const next: T = waiting
        waiting = null
        await send(...next)
      }
    } finally {
      running = false
    }
  }
}
