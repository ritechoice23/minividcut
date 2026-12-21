import { useMemo, useCallback, useEffect, useRef, useState } from 'react'
import { editDuration, timelineToSource, isTimed, type EditDocument } from './edit-doc.ts'
import { matchedTime } from './edit-director.ts'

/** How far a player may drift from the clock before it is moved, while playing and while still. */
import { compileMix, mixLevel, frameLayers } from './edit-render.ts'
const DRIFT_PLAYING = 0.08
const DRIFT_STILL = 0.001
const TICK = 1000 / 30

/**
 * Plays an edit with a clock of its own and one player per occurrence. Each frame the
 * players that have something under the playhead are lined up with it and told to
 * play, and the rest are paused, so footage and sounds on different tracks play
 * together and a cut is just the player jumping to where the next piece starts.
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
  const players = useRef(new Map<string, HTMLMediaElement>())
  const frame = useRef(0)

  /** Each player registers itself under its item's id when it is shown, and unregisters when it goes. */
  const register = useCallback((id: string, element: HTMLMediaElement | null) => {
    if (element) players.current.set(id, element)
    else players.current.delete(id)
  }, [])

  const align = useCallback((at: number, running: boolean) => {
    const current = docRef.current
    const wanted = new Map<string, number>()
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
          wanted.set(item.id, loop ? local % loop.duration : local)
          if (item.props?.freeze || item.props?.reverse) still.add(item.id)
          const player=players.current.get(item.id)
          if(player){
            const sound=mixRef.current.get(item.id)
            player.volume=sound&&!still.has(item.id)?volume*mixLevel(sound,at):0
            player.playbackRate=speed*(item.props?.rate??1)
          }
        }
      }
    }
    for (const [id, player] of players.current) {
      const target = wanted.get(id)
      if (target === undefined) { if (!player.paused) player.pause(); continue }
      if (still.has(id)) {
        if (!player.paused) player.pause()
        if (Math.abs(player.currentTime - target) > DRIFT_STILL) player.currentTime = target
        continue
      }
      if (Math.abs(player.currentTime - target) > (running ? DRIFT_PLAYING : DRIFT_STILL)) player.currentTime = target
      if (running && player.paused) void player.play().catch(() => {})
      else if (!running && !player.paused) player.pause()
    }
  }, [speed,volume])

  const moveTo = useCallback((at: number) => {
    timeRef.current = at
    setTime(at)
    align(at, false)
  }, [align])

  const seek = useCallback((at: number) => {
    const current = docRef.current
    if (!current) return
    moveTo(Math.max(0, Math.min(editDuration(current), at)))
  }, [moveTo])

  const pause = useCallback(() => {
    setPlaying(false)
    for (const player of players.current.values()) if (!player.paused) player.pause()
  }, [])

  const play = useCallback(() => {
    const current = docRef.current
    if (!current || editDuration(current) <= 0) return
    if (timeRef.current >= editDuration(current) - 0.05) timeRef.current = 0
    setPlaying(true)
  }, [])

  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let shown = last
    const step = (now: number) => {
      const current = docRef.current
      if (!current) { setPlaying(false); return }
      const total = editDuration(current)
      const at = Math.min(total, timeRef.current + speed*(now - last) / 1000)
      last = now
      timeRef.current = at
      align(at, true)
      if (at >= total) {
        setTime(total)
        pause()
        return
      }
      if (now - shown >= TICK) { shown = now; setTime(at) }
      frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame.current)
  }, [playing, align, pause, speed])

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

  return { players, volume, setVolume, speed, setSpeed, time, playing, seek, play, pause, register, align, toggle: () => (playing ? pause() : play()) }
}
