import { recorder } from './client'
import type { Cutout } from './cutout'
import { boostsWith, controlsWith, listedWith, savedLooksWith, savedSettings, turnsWith, unheardWith } from './device-settings'
import { turnBy } from './layout'
import { listening as listeningOn, wouldEcho, type Listening, type Preferences } from './studio'
import type { Look, Session, Source, Speaker, Turn } from './types'

/**
 * Changes to one source that are also kept for its device, so the next time that camera or
 * microphone is added it comes back the way it was left. Each one is sent to the session too.
 */
export function useDeviceSettings({ session, setSession, run, patchSource, preferences, remember, outputs, listening, onTurn }: {
  session: Session | null; setSession: (change: (value: Session | null) => Session | null) => void
  run: (work: Promise<Session>) => Promise<Session | null>
  patchSource: (id: string, change: Partial<Source>) => void
  preferences: Preferences; remember: (change: Partial<Preferences>) => void
  outputs: Speaker[]; listening: Listening
  /** Called with how much further a picture was turned, so its chosen region can follow. */
  onTurn: (id: string, degrees: Turn) => void
}) {
  const before = session?.sources ?? []
  const deviceOf = (id: string) => before.find(source => source.id === id)?.deviceId

  return {
    /** Sends what was kept for a device that was just added. */
    restore: (added: Source) => {
      const { look, turn, cutout, gain, boost, clean, cancel, unheard } = savedSettings(added, preferences)
      if (look) void run(recorder.look(added.id, look))
      if (turn) void run(recorder.turn(added.id, turn))
      if (cutout) { patchSource(added.id, { cutout }); void run(recorder.cutout(added.id, cutout)) }
      if (gain) void run(recorder.mix(added.id, gain, false))
      if (boost) void run(recorder.boost(added.id, boost))
      if (clean) void run(recorder.clean(added.id, true))
      if (cancel) void run(recorder.cancel(added.id, true))
      if (unheard) void run(recorder.hear(added.id, false))
    },
    mix: (id: string, gain: number, muted: boolean) => {
      const deviceId = deviceOf(id)
      if (deviceId) remember({ gains: { ...preferences.gains, [deviceId]: gain } })
      patchSource(id, { gain, muted })
      void run(recorder.mix(id, gain, muted))
    },
    master: (gain: number) => { remember({ master: gain }); setSession(value => value && { ...value, master: gain }); void run(recorder.master(gain)) },
    // The headphones alone. The file keeps the levels the faders show.
    monitorLevel: (gain: number) => { remember({ monitorLevel: gain }); setSession(value => value && { ...value, monitorLevel: gain }); void run(recorder.monitorLevel(gain)) },
    clean: (id: string, on: boolean) => {
      const deviceId = deviceOf(id)
      if (deviceId) remember({ clean: listedWith(preferences.clean, deviceId, on) })
      void run(recorder.clean(id, on))
    },
    cancel: (id: string, on: boolean) => {
      const deviceId = deviceOf(id)
      if (deviceId) remember({ cancel: listedWith(preferences.cancel, deviceId, on) })
      void run(recorder.cancel(id, on))
    },
    boost: (id: string, boost: number) => {
      const deviceId = deviceOf(id)
      if (deviceId) remember({ boosts: boostsWith(preferences.boosts, deviceId, boost) })
      patchSource(id, { boost, leveling: false, levelNote: null })
      void run(recorder.boost(id, boost))
    },
    listenOn: (device: string) => {
      remember({ monitorDevice: device })
      // Moves over right away. Where that would echo, it stops until another output is chosen.
      if (session?.monitoring) void run(recorder.monitor(!wouldEcho(before, listeningOn(outputs, { ...preferences, monitorDevice: device })), device))
    },
    delay: (milliseconds: number) => {
      const id = listening.output?.id
      if (!id) return
      remember({ hearDelays: { ...preferences.hearDelays, [id]: milliseconds } })
    },
    hear: (ids: string[], on: boolean) => {
      const devices = before.filter(source => ids.includes(source.id)).map(source => source.deviceId)
      remember({ unheard: unheardWith(preferences.unheard, devices, on) })
      ids.forEach(id => void run(recorder.hear(id, on)))
    },
    look: (id: string, look: Look) => {
      const deviceId = deviceOf(id)
      if (deviceId) remember({ looks: { ...preferences.looks, [deviceId]: look } })
      patchSource(id, { look })
      void run(recorder.look(id, look))
    },
    turn: (id: string, turn: Turn) => {
      const source = before.find(item => item.id === id)
      if (source?.kind === 'camera') remember({ turns: turnsWith(preferences.turns, source.deviceId, turn) })
      onTurn(id, turnBy(turn, -(source?.turn ?? 0)))
      patchSource(id, { turn })
      void run(recorder.turn(id, turn))
    },
    cutout: (id: string, cutout: Cutout) => {
      const deviceId = deviceOf(id)
      if (deviceId) remember({ cutouts: { ...preferences.cutouts, [deviceId]: cutout } })
      patchSource(id, { cutout })
      void run(recorder.cutout(id, cutout))
    },
    control: (id: string, control: string, value: number | null) => {
      const source = before.find(item => item.id === id)
      if (source) patchSource(id, { controls: controlsWith(source.controls, control, value) })
      void run(recorder.control(id, control, value))
    },
    /** Balances the picture once and keeps the look the session chose. */
    auto: (id: string) => void (async () => {
      const look = (await run(recorder.balance(id)))?.sources.find(source => source.id === id)
      if (look) remember({ looks: { ...preferences.looks, [look.deviceId]: look.look } })
    })(),
    saveLook: (label: string, look: Look) => remember({ saved: savedLooksWith(preferences.saved, { id: `mine-${Date.now().toString(36)}`, label, look }) }),
    deleteLook: (id: string) => remember({ saved: preferences.saved.filter(item => item.id !== id) }),
  }
}
