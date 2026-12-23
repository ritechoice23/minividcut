/** Pictures and sound drawn on the Clips timeline, each fetched from the backend for the open video. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { VideoInfo } from '../clip-draft'

/** Filmstrip frames at the given times (comma-separated), kept for the last 240 times asked for. */
export function useFilmstrip(source: VideoInfo | null, tileTimes: string, paused: boolean) {
  const [frames, setFrames] = useState<Record<string, string>>({})
  const framesRef = useRef(frames)
  framesRef.current = frames
  const inFlight = useRef(new Set<string>())
  useEffect(() => {
    // While zoomed playback pans the viewport, defer thumbnail work until the
    // user pauses instead of launching an FFmpeg batch on every time tick.
    if (!source || !tileTimes || paused) return
    const times = tileTimes.split(',').map(Number)
      .filter(time => !(String(time) in framesRef.current) && !inFlight.current.has(String(time)))
    if (!times.length) return
    const keys = times.map(String)
    keys.forEach(key => inFlight.current.add(key))
    let active = true
    const timer = window.setTimeout(() => {
      void invoke<string[]>('thumbnails', { path: source.path, duration: source.duration, times })
        .then(images => {
          if (!active) return
          const next = { ...framesRef.current }
          times.forEach((time, index) => { next[time] = images[index] ?? '' })
          const existing = Object.keys(next)
          for (const key of existing.slice(0, Math.max(0, existing.length - 240))) delete next[key]
          framesRef.current = next
          setFrames(next)
        }).catch(() => {}).finally(() => {
          keys.forEach(key => inFlight.current.delete(key))
        })
    }, 140)
    return () => {
      active = false
      window.clearTimeout(timer)
      keys.forEach(key => inFlight.current.delete(key))
    }
  }, [source, tileTimes, paused])
  const clear = useCallback(() => {
    setFrames({})
    framesRef.current = {}
    inFlight.current.clear()
  }, [])
  return { frames, clear }
}

/** The loudness of the whole video, for the sound lane. Empty while loading and for silent videos. */
export function useSoundPeaks(path: string | undefined, duration: number) {
  const [peaks, setPeaks] = useState<number[]>([])
  useEffect(() => {
    setPeaks([])
    if (!path || !duration) return
    let active = true
    const count = Math.min(4000, Math.max(1600, Math.ceil(duration * 4)))
    void invoke<number[]>('audio_peaks', { path, duration, count })
      .then(values => { if (active) setPeaks(values) })
      .catch(() => {})
    return () => { active = false }
  }, [path, duration])
  return peaks
}

/** One picture for each clip start (comma-separated seconds), for the clip list and Find Clips. */
export function useClipPictures(source: VideoInfo | null, starts: string) {
  const [pictures, setPictures] = useState<Record<number, string>>({})
  const cache = useRef(new Map<number, string>())
  useEffect(() => {
    if (!source || !starts) return
    let cancelled = false
    const wanted = starts.split(',').map(Number)
    const kept = cache.current
    for (const start of kept.keys()) if (!wanted.includes(start)) kept.delete(start)
    const pending = wanted.filter(start => !kept.has(start))
    if (!pending.length) return
    void invoke<string[]>('clip_thumbnails', { path: source.path, starts: pending })
      .then(images => {
        if (cancelled) return
        pending.forEach((start, index) => kept.set(start, images[index] ?? ''))
        setPictures(Object.fromEntries(kept))
      }).catch(() => {})
    return () => { cancelled = true }
  }, [source, starts])
  const clear = useCallback(() => {
    cache.current.clear()
    setPictures({})
  }, [])
  return { pictures, clear }
}
