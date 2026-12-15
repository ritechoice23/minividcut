import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { clipAt, editDuration, timelineToSource, videoClips, type EditDocument } from './edit-doc.ts'

/**
 * Plays an edit with one video element: the video is moved to wherever the clip
 * under the playhead begins, and the timeline clock follows the video. A cut that
 * jumps in the original is a seek; a cut that does not jump plays straight on.
 */
export function useEditPlayback(doc: EditDocument | null, video: RefObject<HTMLVideoElement | null>) {
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const docRef = useRef(doc)
  docRef.current = doc
  const timeRef = useRef(0)
  const frame = useRef(0)

  const moveTo = useCallback((t: number) => {
    timeRef.current = t
    setTime(t)
    const current = docRef.current
    const player = video.current
    const source = current ? timelineToSource(current, t) : null
    if (player && source !== null && Number.isFinite(source) && Math.abs(player.currentTime - source) > 0.02) player.currentTime = source
  }, [video])

  const seek = useCallback((t: number) => {
    const current = docRef.current
    if (!current) return
    moveTo(Math.max(0, Math.min(editDuration(current), t)))
  }, [moveTo])

  const pause = useCallback(() => {
    video.current?.pause()
    setPlaying(false)
  }, [video])

  const play = useCallback(() => {
    const current = docRef.current
    const player = video.current
    if (!current || !player) return
    if (timeRef.current >= editDuration(current) - 0.05) moveTo(0)
    void player.play().then(() => setPlaying(true), () => setPlaying(false))
  }, [video, moveTo])

  useEffect(() => {
    if (!playing) return
    const step = () => {
      const current = docRef.current
      const player = video.current
      if (!current || !player) return
      const clip = clipAt(current, timeRef.current)
      if (!clip) { pause(); return }
      const now = player.currentTime
      if (now >= clip.sourceStart + clip.length - 0.02 || player.ended) {
        const next = videoClips(current).find(item => item.id !== clip.id && item.start >= clip.start + clip.length - 1e-6)
        if (!next) {
          const total = editDuration(current)
          timeRef.current = total
          setTime(total)
          pause()
          return
        }
        player.currentTime = next.sourceStart
        timeRef.current = next.start
        setTime(next.start)
      } else if (now >= clip.sourceStart - 0.1) {
        const t = clip.start + (now - clip.sourceStart)
        timeRef.current = t
        setTime(t)
      } else {
        player.currentTime = clip.sourceStart
      }
      frame.current = requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame.current)
  }, [playing, video, pause])

  // After an edit, the picture must show what is now under the playhead.
  const items = doc?.items
  useEffect(() => {
    const current = docRef.current
    if (!current) return
    const total = editDuration(current)
    if (timeRef.current > total) { moveTo(total); return }
    if (!playing) moveTo(timeRef.current)
    // Only a change to the edit re-seeks; playing and seeking handle themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  // Starting a different edit starts from the beginning.
  const id = doc?.id
  useEffect(() => { video.current?.pause(); setPlaying(false); moveTo(0) }, [id, video, moveTo])

  return { time, playing, seek, play, pause, toggle: () => (playing ? pause() : play()) }
}
