// The strip of pictures along a clip on the timeline: which moments it shows, and the queue that
// reads them. A long video cut into many clips asks for hundreds, so what is on screen now always
// comes first, every picture is shown as soon as it is there, and zooming reuses what is known.

/** Roughly how wide one picture is drawn, in pixels. */
export const TILE_WIDTH = 72
/** The backend reads four pictures at a time, so asking for four shows them the soonest. */
export const BATCH = 4
const MOST_TILES = 60
const KEPT = 1200
const TRIES = 3

export type Strip = {
  path: string; duration: number
  /** Where the visible part starts and ends in the file, in seconds. */
  from: number; to: number
  /** How wide the visible part is, in pixels. */
  width: number
  reverse?: boolean
}
export type Shot = { key: string; path: string; duration: number; time: number }

export const shotKey = (path: string, time: number) => `${path}@${time}`

/** The spacing moments are rounded to: halves, wholes, twos, fours… so one zoom level's pictures serve the next. */
export function filmStep(secondsPerTile: number) {
  return 2 ** Math.max(-3, Math.floor(Math.log2(Math.max(1e-6, secondsPerTile))) - 1)
}

/** The moments shown along the visible part of a clip, left to right. */
export function stripShots(strip: Strip): Shot[] {
  const span = strip.to - strip.from
  if (!(strip.width > 0) || span < 0) return []
  const count = Math.max(1, Math.min(MOST_TILES, Math.round(strip.width / TILE_WIDTH)))
  const step = filmStep(span / count)
  const last = Math.max(0, strip.duration - 0.1)
  return Array.from({ length: count }, (_, index) => {
    const part = (index + 0.5) / count
    const wanted = strip.reverse ? strip.to - span * part : strip.from + span * part
    const rounded = Math.round(wanted / step) * step
    // A rounded moment may fall outside a short clip, where another scene is showing.
    const inside = rounded < strip.from || rounded > strip.to ? Math.round(wanted * 8) / 8 : rounded
    const time = Math.round(Math.min(last, Math.max(0, inside)) * 1000) / 1000
    return { key: shotKey(strip.path, time), path: strip.path, duration: strip.duration, time }
  })
}

/** Ends and middle first, then the gaps between, so a strip fills evenly instead of from the left. */
export function spreadOrder(count: number): number[] {
  const order: number[] = []
  const seen = new Set<number>()
  for (let parts = 1; order.length < count; parts *= 2) {
    for (let at = 0; at < parts; at++) {
      const index = Math.min(count - 1, Math.floor(((at + 0.5) / parts) * count))
      if (!seen.has(index)) { seen.add(index); order.push(index) }
    }
    if (parts > count * 4) for (let index = 0; index < count; index++) if (!seen.has(index)) { seen.add(index); order.push(index) }
  }
  return order
}

export type ReadShots = (path: string, duration: number, times: number[]) => Promise<string[]>

/** Reads pictures for the timeline a few at a time and remembers them for the whole session. */
export function filmQueue(read: ReadShots, changed: () => void) {
  const pictures = new Map<string, string>()
  const byPath = new Map<string, number[]>()
  const failed = new Map<string, number>()
  let wanted: Shot[] = []
  let busy = false

  const keep = (shot: Shot, picture: string) => {
    pictures.set(shot.key, picture)
    byPath.set(shot.path, [...(byPath.get(shot.path) ?? []), shot.time])
    if (pictures.size <= KEPT) return
    const visible = new Set(wanted.map(entry => entry.key))
    for (const key of pictures.keys()) {
      if (pictures.size <= KEPT) break
      if (visible.has(key)) continue
      pictures.delete(key)
      const at = key.lastIndexOf('@')
      const path = key.slice(0, at)
      byPath.set(path, (byPath.get(path) ?? []).filter(time => time !== Number(key.slice(at + 1))))
    }
  }

  const pump = async () => {
    if (busy) return
    busy = true
    try {
      for (;;) {
        const missing = wanted.filter(shot => !pictures.has(shot.key) && (failed.get(shot.key) ?? 0) < TRIES)
        if (!missing.length) return
        const batch = missing.filter(shot => shot.path === missing[0].path).slice(0, BATCH)
        let images: string[] = []
        try { images = await read(batch[0].path, batch[0].duration, batch.map(shot => shot.time)) } catch { /* counted below */ }
        batch.forEach((shot, index) => {
          if (images[index]) keep(shot, images[index])
          else failed.set(shot.key, (failed.get(shot.key) ?? 0) + 1)
        })
        changed()
      }
    } finally { busy = false }
  }

  return {
    /** Replaces what is wanted; anything asked for before and no longer on screen is dropped. */
    want(shots: readonly Shot[]) {
      wanted = [...new Map(shots.map(shot => [shot.key, shot])).values()]
      void pump()
    },
    /** The picture for a moment, or until it arrives the closest one already read within `reach` seconds. */
    picture(shot: Shot, reach = 0): string | undefined {
      const exact = pictures.get(shot.key)
      if (exact || !reach) return exact
      let best: number | undefined
      for (const time of byPath.get(shot.path) ?? []) {
        const far = Math.abs(time - shot.time)
        if (far <= reach && (best === undefined || far < Math.abs(best - shot.time))) best = time
      }
      return best === undefined ? undefined : pictures.get(shotKey(shot.path, best))
    },
  }
}
