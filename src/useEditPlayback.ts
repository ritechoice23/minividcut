import { useMemo, useCallback, useEffect, useRef, useState } from 'react'
import { editDuration, timelineToSource, isTimed, type EditDocument } from './edit-doc.ts'
import { rateAt } from './edit-time.ts'
import { matchedTime } from './edit-director.ts'

import { compileMix, mixLevel, frameLayers } from './edit-render.ts'
import { mediaById } from './edit-doc.ts'
import { setLevelOf, setMasterOf } from './preview-level.ts'
import { useLiveMaster } from './useLiveMaster.ts'
import { catchUp, cues, leadOf, loopDrift, MAX_WAIT, nextTime } from './edit-clock.ts'
/** How far a player that stands still may be from the clock before it is moved. */
const DRIFT_STILL = 0.001
const TICK = 1000 / 30
/** The rest of the screen follows the clock less often than the picture does, so drawing it never holds the picture up. */
const SCREEN_TICK = 1000 / 20
/** Setting these to what they already are still costs time in the player. */
const setSpeedOf = (player: HTMLMediaElement, speed: number) => { if (Math.abs(player.playbackRate - speed) > 0.001) player.playbackRate = speed }

/**
 * Plays an edit with one clock and one player per occurrence. Each frame the players
 * that have something under the playhead are kept in time with it and told to play, and
 * the rest are paused. The next pieces already wait at their first frame, so a cut
 * only starts the player that was waiting.
 */
export function useEditPlayback(doc: EditDocument | null) {
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const docRef = useRef(doc)
  docRef.current = doc
  const timeRef = useRef(0)
  const mix = useMemo(()=>new Map(doc?compileMix(doc).map(s=>[s.id,s]):[]),[doc])
  const mixRef=useRef(mix)
  mixRef.current=mix
  const [volume,setVolume]=useState(1)
  const [speed,setSpeed]=useState(1)
  const live=useLiveMaster(doc), master=doc?.master
  useEffect(()=>{setMasterOf(master,live.gain,volume)},[master,live.gain,volume])
  const players = useRef(new Map<string, HTMLMediaElement>())
  const frame = useRef(0)
  /** What draws the picture. It is told the time directly, without waiting for the screen. */
  const painters = useRef(new Set<(at: number) => void>())
  const onFrame = useCallback((paint: (at: number) => void) => {
    painters.current.add(paint)
    return () => { painters.current.delete(paint) }
  }, [])

  /** Each player registers itself under its item's id when it is shown, and unregisters when it goes. */
  const register = useCallback((id: string, element: HTMLMediaElement | null) => {
    if (element) players.current.set(id, element)
    else players.current.delete(id)
  }, [])

  const align = useCallback((at: number, running: boolean) => {
    const current = docRef.current
    const wanted = new Map<string, { at: number; speed: number; loop: number }>()
    /** Items that cannot play on their own: a held frame, or footage shown backwards. They are only ever seeked. */
    const still = new Set<string>()
    if (current) {
      if(!running){
        for(const {item} of frameLayers(current,at)){
          if(item.kind==='clip'&&at>=item.start+item.length){
            const player=players.current.get(item.id)
            const last=timelineToSource(item,item.start+item.length-.001)
            if(player&&Math.abs(player.currentTime-last)>.001)player.currentTime=last
          }
        }
      }
      for (const item of current.items) {
        if (isTimed(item) && at >= item.start && at < item.start + item.length) {
          const local = timelineToSource(item, at)
          const loop = item.kind === 'audio' && item.loop && current.media.find(m => m.id === item.media)
          const rate = speed * rateAt(item.props, at - item.start)
          wanted.set(item.id, { at: loop ? local % loop.duration : local, speed: rate, loop: loop ? loop.duration : 0 })
          if (item.props?.freeze || item.props?.reverse) still.add(item.id)
          const player=players.current.get(item.id)
          if(player){
            const sound=mixRef.current.get(item.id)
            const path=item.props?.studio?mediaById(current,item.media)?.path:undefined
            // With a master the volume of the preview comes after it, or it would change what the master does.
            setLevelOf(player,sound&&!still.has(item.id)?(current.master?1:volume)*mixLevel(sound,at):0,!!current.master,path===undefined?undefined:live.voices.get(path))
          }
        }
      }
    }
    const waiting = new Map(running && current ? cues(current, at).map(cue => [cue.id, cue.source]) : [])
    for (const [id, player] of players.current) {
      const want = wanted.get(id)
      if (!want) {
        if (!player.paused) player.pause()
        const start = waiting.get(id)
        if (start !== undefined && !player.seeking && Math.abs(player.currentTime - start) > DRIFT_STILL) player.currentTime = start
        continue
      }
      const target = want.at
      if (still.has(id)) {
        if (!player.paused) player.pause()
        // While it plays, the next place waits until the last one has arrived, or nothing would ever be shown.
        if (!(running && player.seeking) && Math.abs(player.currentTime - target) > DRIFT_STILL) player.currentTime = target
        continue
      }
      if (running) {
        const fix = catchUp(loopDrift(player.currentTime, target, want.loop), want.speed)
        if (!fix.jump) setSpeedOf(player, fix.speed)
        else { setSpeedOf(player, want.speed); if (!player.seeking) player.currentTime = target }
      } else {
        setSpeedOf(player, want.speed)
        if (Math.abs(player.currentTime - target) > DRIFT_STILL) player.currentTime = target
      }
      if (running && player.paused) void player.play().catch(() => {})
      else if (!running && !player.paused) player.pause()
    }
  }, [speed,volume,live.voices])

  const moveTo = useCallback((at: number) => {
    timeRef.current = at
    setTime(at)
    align(at, false)
  }, [align])

  /** A part being shown once: where it ends, and where the playhead goes afterwards. */
  const part = useRef<{ to: number; back: number } | null>(null)

  const seek = useCallback((at: number) => {
    const current = docRef.current
    if (!current) return
    part.current = null
    moveTo(Math.max(0, Math.min(editDuration(current), at)))
  }, [moveTo])

  const pause = useCallback(() => {
    part.current = null
    setPlaying(false)
    setTime(timeRef.current)
    for (const player of players.current.values()) if (!player.paused) player.pause()
  }, [])

  const play = useCallback(() => {
    const current = docRef.current
    if (!current || editDuration(current) <= 0) return
    if (timeRef.current >= editDuration(current) - 0.05) timeRef.current = 0
    setPlaying(true)
  }, [])

  const playPart = useCallback((from: number, to: number) => {
    // What the person is playing goes on.
    if (playing && !part.current) return
    const back = part.current?.back ?? timeRef.current
    moveTo(from)
    part.current = { to, back }
    setPlaying(true)
  }, [moveTo, playing])

  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let shown = last
    let painted = last
    let waited = 0
    /** The clip the clock follows, and whether its picture is really moving. */
    const follow = (current: EditDocument, at: number) => {
      const item = leadOf(current, at)
      const player = item && players.current.get(item.id)
      if (!item || !player || player.error || player.ended) return undefined
      const target = timelineToSource(item, at)
      return { ready: player.readyState >= 3 && !player.seeking && !player.paused, drift: player.currentTime - target, rate: speed * rateAt(item.props, at - item.start) }
    }
    const step = (now: number) => {
      const current = docRef.current
      if (!current) { setPlaying(false); return }
      const total = editDuration(current)
      let lead = follow(current, timeRef.current)
      const passed = now - last
      waited = lead && !lead.ready ? waited + passed : 0
      if (waited > MAX_WAIT) lead = undefined
      // After a pause of the whole app the edit goes on from where it was.
      const at = Math.min(total, nextTime(timeRef.current, speed * Math.min(passed, 250) / 1000, lead))
      last = now
      timeRef.current = at
      align(at, true)
      const shownPart = part.current
      if (shownPart && at >= Math.min(total, shownPart.to)) {
        pause()
        moveTo(Math.min(total, shownPart.back))
        return
      }
      if (at >= total) {
        setTime(total)
        pause()
        return
      }
      if (now - painted >= TICK - 2) { painted = now; for (const paint of painters.current) paint(at) }
      if (now - shown >= SCREEN_TICK) { shown = now; setTime(at) }
      frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame.current)
  }, [playing, align, pause, moveTo, speed])

  // After an edit the picture must show what is now under the playhead. While paused,
  // the playhead follows its source moment into the new document (Phase 0 of the unified
  // workspace plan) instead of keeping a raw timestamp that may now point elsewhere.
  const items = doc?.items
  const previousDoc = useRef(doc)
  useEffect(() => {
    const current = docRef.current
    const prior = previousDoc.current
    previousDoc.current = current
    if (!current) return
    const total = editDuration(current)
    if (playing) return
    if (prior && prior !== current && prior.id === current.id) {
      const mapped = matchedTime(prior, current, timeRef.current)
      const at = Math.min(total, Math.max(0, mapped))
      if (Math.abs(at - timeRef.current) > 0.001) moveTo(at)
      else align(timeRef.current, false)
    } else if (timeRef.current > total) moveTo(total)
    else align(timeRef.current, false)
    // Only a change to the edit re-aligns; playing and seeking handle themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, mix, volume, speed])

  // Starting a different edit starts from the beginning.
  const id = doc?.id
  const previous=useRef(id)
  useEffect(() => {
    if(previous.current===id)return
    previous.current=id
    pause(); moveTo(0)
  }, [id, pause, moveTo])

  return { players, volume, setVolume, speed, setSpeed, time, playing, seek, play, playPart, pause, register, align, onFrame, toggle: () => (playing ? pause() : play()) }
}
