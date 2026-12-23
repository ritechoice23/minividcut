import { MAX_SAVED_LOOKS } from './studio.ts'
import type { Preferences } from './studio.ts'
import type { Control, Source, Turn } from './types'

/**
 * What was set for this device the last time it was used, to send again when it is added.
 * A value that is empty, zero or does not apply to this kind of source is left out.
 */
export function savedSettings(source: Pick<Source, 'kind' | 'deviceId'>, preferences: Preferences) {
  const { kind, deviceId } = source
  const microphone = kind === 'microphone'
  return {
    look: preferences.looks[deviceId] || null,
    // A phone is paired afresh each time and knows which way up it is, so it starts upright.
    turn: kind === 'camera' && preferences.turns[deviceId] || null,
    cutout: (kind === 'camera' || kind === 'phone') && preferences.cutouts[deviceId] || null,
    gain: preferences.gains[deviceId] || null,
    boost: microphone && preferences.boosts[deviceId] || null,
    clean: microphone && preferences.clean.includes(deviceId),
    cancel: microphone && preferences.cancel.includes(deviceId),
    unheard: microphone && preferences.unheard.includes(deviceId),
  }
}

/** A list of devices with one put in or taken out, as the last entry when it is put in. */
export const listedWith = (list: string[], deviceId: string, on: boolean) => [...list.filter(item => item !== deviceId), ...on ? [deviceId] : []]

/** Devices left out of the headphones after some are heard again or left out. */
export const unheardWith = (unheard: string[], devices: string[], heard: boolean) => [...unheard.filter(item => !devices.includes(item)), ...heard ? [] : devices]

/** Boosts by device. A device with no boost is left out. */
export const boostsWith = (boosts: Record<string, number>, deviceId: string, boost: number) =>
  Object.fromEntries(Object.entries({ ...boosts, [deviceId]: boost }).filter(([, value]) => value > 0))

/** Turns by device. A picture that is upright is left out. */
export const turnsWith = (turns: Preferences['turns'], deviceId: string, turn: Turn) =>
  Object.fromEntries(Object.entries({ ...turns, [deviceId]: turn }).filter(([, value]) => value)) as Preferences['turns']

/** Saved looks with one saved by name. A look with the same name, in any case, is replaced. */
export const savedLooksWith = (saved: Preferences['saved'], entry: Preferences['saved'][number]) =>
  [...saved.filter(item => item.label.toLowerCase() !== entry.label.toLowerCase()), entry].slice(-MAX_SAVED_LOOKS)

/** A camera's controls with one set by hand, or handed back to automatic when the value is null. */
export const controlsWith = (controls: Control[], control: string, value: number | null) =>
  controls.map(item => item.id === control ? { ...item, auto: value === null, value: value ?? item.value } : item)

/** The phone a source comes from, when it is one or is its microphone. Only pairing brings either back. */
export function phoneBehind(sources: Pick<Source, 'id' | 'kind' | 'deviceId'>[], id: string) {
  const source = sources.find(item => item.id === id)
  return source && sources.find(item => item.kind === 'phone' && (item === source || source.deviceId === `phone-mic:${item.deviceId}`))?.id
}
