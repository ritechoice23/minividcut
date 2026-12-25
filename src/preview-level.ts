// How loud a player is in the preview. A player on its own goes no louder than its file, so one that
// is turned up further is sent through an amplifier, with a limiter after it as in the export.

type Boost = { gain: GainNode; level: number }
let context: AudioContext | undefined
let limiter: DynamicsCompressorNode | undefined
/** Once a player is connected it stays connected, so it is remembered for as long as it exists. */
const boosted = new WeakMap<HTMLMediaElement, Boost>()

function connect(player: HTMLMediaElement): Boost | undefined {
  try {
    if (!context) {
      context = new AudioContext()
      limiter = new DynamicsCompressorNode(context, { threshold: -1, knee: 0, ratio: 20, attack: 0.001, release: 0.05 })
      limiter.connect(context.destination)
    }
    const gain = new GainNode(context, { gain: 1 })
    context.createMediaElementSource(player).connect(gain).connect(limiter!)
    const boost = { gain, level: 1 }
    boosted.set(player, boost)
    return boost
  } catch { return undefined }
}

/** Setting a level to what it already is still costs time in the player. */
export function setLevelOf(player: HTMLMediaElement, level: number) {
  const boost = boosted.get(player) ?? (level > 1.001 ? connect(player) : undefined)
  if (!boost) {
    const volume = Math.min(1, Math.max(0, level))
    if (Math.abs(player.volume - volume) > 0.001) player.volume = volume
    return
  }
  if (context?.state === 'suspended') void context.resume().catch(() => {})
  if (player.volume !== 1) player.volume = 1
  if (Math.abs(boost.level - level) > 0.001) {
    boost.level = level
    boost.gain.gain.setTargetAtTime(level, context!.currentTime, 0.005)
  }
}
