// How loud a player is in the preview, and what its sound goes through on the way. A player on its own
// goes no louder than its file and plays as it was recorded. One that is turned up further, treated as
// a studio voice or played in an edit with a master goes through Web Audio, with the same stages as
// the export (edit_assets.rs and edit_master.rs), so what is heard here is what the file will have.

import type { Master } from './edit-master.ts'

type Strip = { into: AudioNode; gain: GainNode; level: number; studio?: { nodes: AudioNode[]; drive: GainNode; back: GainNode } }
type Desk = { context: BaseAudioContext; bus: GainNode; plain: DynamicsCompressorNode; volume: GainNode; master?: { of: string; gain: GainNode; nodes: AudioNode[] } }
let desk: (Desk & { context: AudioContext }) | undefined
/** Once a player is connected it stays connected, so it is remembered for as long as it exists. */
const strips = new WeakMap<HTMLMediaElement, Strip>()

const factor = (db: number) => 10 ** (db / 20)
/** The browser raises what it compresses. This is by how much, so that it can be taken back. */
const makeup = (threshold: number, knee: number, ratio: number) => -0.6 * (threshold + knee * (1 + 1 / ratio) / 2 - (threshold + knee) / ratio)
function compressor(context: BaseAudioContext, threshold: number, ratio: number, knee: number, attack: number, release: number): [DynamicsCompressorNode, GainNode] {
  // FFmpeg centers the knee on the threshold, and the browser begins it there.
  const begin = Math.max(-100, threshold - knee / 2)
  const made = new DynamicsCompressorNode(context, { threshold: begin, ratio, knee, attack, release })
  const level = new GainNode(context, { gain: factor(-makeup(begin, knee, ratio)) })
  made.connect(level)
  return [made, level]
}
/** FFmpeg's default width of a knee, and the one the master uses, in dB. */
const KNEE = 20 * Math.log10(2.82843), SOFT = 20 * Math.log10(6)
const chain = (...nodes: AudioNode[]) => { for (let at = 1; at < nodes.length; at++) nodes[at - 1].connect(nodes[at]); return nodes }
const filter = (context: BaseAudioContext, type: BiquadFilterType, frequency: number, more: Partial<BiquadFilterOptions> = {}) => new BiquadFilterNode(context, { type, frequency, ...(type === 'peaking' ? {} : { Q: -3.01 }), ...more })

/** The treatment of a studio voice: from `drive` to `back`. */
export function studioStages(context: BaseAudioContext) {
  const drive = new GainNode(context), back = new GainNode(context)
  const tone = chain(drive, filter(context, 'highpass', 70), filter(context, 'peaking', 170, { Q: 0.9, gain: 1.5 }), filter(context, 'peaking', 420, { Q: 1, gain: -2.5 }), filter(context, 'peaking', 3200, { Q: 0.9, gain: 1.5 }))
  // Sharp s sounds are held back. What lies below them passes a compressor that does nothing, so both arrive together.
  const [low, lowOut] = compressor(context, 0, 1, 0, 0.003, 0.05), [high, highOut] = compressor(context, -30, 2.5, 6, 0.002, 0.06)
  const under = chain(tone.at(-1)!, filter(context, 'lowpass', 6000), filter(context, 'lowpass', 6000), low), over = chain(tone.at(-1)!, filter(context, 'highpass', 6000), filter(context, 'highpass', 6000), high)
  const [even, evenOut] = compressor(context, -22, 2, KNEE, 0.01, 0.16), raise = new GainNode(context, { gain: factor(2) })
  lowOut.connect(even); highOut.connect(even)
  chain(evenOut, raise, back)
  return { drive, back, nodes: [...tone, ...under, ...over, lowOut, highOut, even, evenOut, raise, back] }
}

/** The treatment of the whole mix, from `into` to the limiter's end. */
export function masterStages(context: BaseAudioContext, master: Master) {
  const into = filter(context, 'highpass', 30), gain = new GainNode(context), split = new GainNode(context, { channelCount: 2, channelCountMode: 'explicit' })
  const nodes: AudioNode[] = [into, gain, split]
  if (master.even > 0) { const [made, level] = compressor(context, -22, 1 + master.even / 100 * 2, SOFT, 0.025, 0.22); chain(into, made); level.connect(split); nodes.push(made, level) } else into.connect(split)
  const sum = new GainNode(context)
  const high = chain(split, filter(context, 'highpass', 120), filter(context, 'highpass', 120), sum)
  const middle = new GainNode(context, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
  const low = chain(split, filter(context, 'lowpass', 120), filter(context, 'lowpass', 120), middle, sum)
  nodes.push(...high, ...low)
  if (master.small > 0) {
    const curve = Float32Array.from({ length: 2049 }, (_, at) => Math.tanh(factor(12) * (at / 1024 - 1)))
    nodes.push(...chain(middle, new WaveShaperNode(context, { curve, oversample: '2x' }), filter(context, 'highpass', 170), filter(context, 'lowpass', 700), new GainNode(context, { gain: master.small / 100 * 0.5 }), sum))
  }
  const [limit, out] = compressor(context, -3.5, 20, 3, 0.002, 0.07)
  chain(sum, gain, limit)
  nodes.push(limit, out)
  return { into, gain, out, nodes }
}

function start() {
  if (desk) return desk
  const context = new AudioContext()
  const bus = new GainNode(context), volume = new GainNode(context)
  const plain = new DynamicsCompressorNode(context, { threshold: -1, knee: 0, ratio: 20, attack: 0.001, release: 0.05 })
  chain(bus, plain, volume, context.destination)
  return desk = { context, bus, plain, volume }
}
function connect(player: HTMLMediaElement): Strip | undefined {
  try {
    const { context, bus } = start()
    const gain = new GainNode(context), source = context.createMediaElementSource(player)
    source.connect(gain).connect(bus)
    const strip: Strip = { into: source, gain, level: 1 }
    strips.set(player, strip)
    return strip
  } catch { return undefined }
}

/** What the sound of the whole edit goes through, and how far it is turned up at the end, in dB. */
export function setMasterOf(master: Master | undefined, gain: number, volume: number) {
  if (!desk && !master) return
  try {
    const now = start(), of = master ? `${master.even} ${master.small}` : ''
    if ((now.master?.of ?? '') !== of) {
      now.bus.disconnect()
      for (const node of now.master?.nodes ?? []) node.disconnect()
      now.master = undefined
      if (master) {
        const made = masterStages(now.context, master)
        now.bus.connect(made.into)
        made.out.connect(now.volume)
        now.master = { of, gain: made.gain, nodes: made.nodes }
      } else now.bus.connect(now.plain)
    }
    now.master?.gain.gain.setTargetAtTime(factor(gain), now.context.currentTime, 0.02)
    now.volume.gain.setTargetAtTime(master ? volume : 1, now.context.currentTime, 0.01)
  } catch { /* The edit plays without its master. */ }
}

/** Setting a level to what it already is still costs time in the player. `treat` sends it through the desk in any case, and `studio` is the loudness of its voice. */
export function setLevelOf(player: HTMLMediaElement, level: number, treat = false, studio?: number) {
  const strip = strips.get(player) ?? (level > 1.001 || treat || studio !== undefined ? connect(player) : undefined)
  if (!strip) {
    const volume = Math.min(1, Math.max(0, level))
    if (Math.abs(player.volume - volume) > 0.001) player.volume = volume
    return
  }
  const { context } = desk!
  if (context.state === 'suspended') void context.resume().catch(() => {})
  if (player.volume !== 1) player.volume = 1
  if ((studio === undefined) !== !strip.studio) {
    strip.into.disconnect()
    for (const node of strip.studio?.nodes ?? []) node.disconnect()
    strip.studio = studio === undefined ? undefined : studioStages(context)
    if (strip.studio) { strip.into.connect(strip.studio.drive); strip.studio.back.connect(strip.gain) } else strip.into.connect(strip.gain)
  }
  if (strip.studio && studio !== undefined) { const drive = Math.max(-30, Math.min(30, STUDIO_IN - studio)); strip.studio.drive.gain.value = factor(drive); strip.studio.back.gain.value = factor(-drive) }
  if (Math.abs(strip.level - level) > 0.001) {
    strip.level = level
    strip.gain.gain.setTargetAtTime(level, context.currentTime, 0.005)
  }
}
/** The loudness a voice has as it goes into the studio treatment, as in the export. */
export const STUDIO_IN = -17
