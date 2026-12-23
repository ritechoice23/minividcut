import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { filmQueue, spreadOrder, type Shot } from '../edit-film.ts'

// One queue for the whole session, so the pictures survive closing the timeline or changing edit.
const listeners = new Set<() => void>()
const film = filmQueue(
  (path, duration, times) => invoke<string[]>('thumbnails', { path, duration, times }),
  () => listeners.forEach(tell => tell()),
)

/** Keeps the pictures of every strip on screen coming, and draws again as they arrive. */
export function useFilm(strips: readonly (readonly Shot[])[]) {
  const [, again] = useState(0)
  useEffect(() => {
    const tell = () => again(count => count + 1)
    listeners.add(tell)
    return () => { listeners.delete(tell); if (!listeners.size) film.want([]) }
  }, [])
  const signature = strips.map(strip => strip.map(shot => shot.key).join('|')).join('||')
  useEffect(() => {
    // One picture for every clip first, then the rest of each.
    const orders = strips.map(strip => spreadOrder(strip.length).map(index => strip[index]))
    const longest = Math.max(0, ...orders.map(order => order.length))
    const shots: Shot[] = []
    for (let round = 0; round < longest; round++) for (const order of orders) if (order[round]) shots.push(order[round])
    // Wait for a zoom or a drag to settle before starting on its pictures.
    const timer = window.setTimeout(() => film.want(shots), 120)
    return () => window.clearTimeout(timer)
    // The signature stands for the strips.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])
  return film.picture
}
