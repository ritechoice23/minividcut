// Turning an assistant's picks from many videos into one ranked list, and
// that list into clips for each video's project.
import type { Clip } from './clip'
import type { Moment } from './moments'

/** A moment the assistant picked, kept with a video until its project opens. */
export type Shot = { start: number; end: number; text: string; reason?: string; score?: number }
export type Found = { uuid: string; name: string; moments: readonly Moment[] }
export type Pick = { uuid: string; name: string; shot: Shot }
export type Spread = 'best' | 'even'

export const toShot = (moment: Moment): Shot => ({
  start: moment.start, end: moment.end, text: moment.text,
  ...(moment.reason ? { reason: moment.reason } : {}),
  ...(moment.score !== undefined ? { score: moment.score } : {}),
})

/** Shorter than this is not a usable clip. */
const MIN_SHOT = 0.5
const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && a.end > b.start
const byScore = (a: Moment, b: Moment) => (b.score ?? 0) - (a.score ?? 0) || a.start - b.start

/**
 * Chooses `total` shots from every video's picks. "best" takes the highest
 * scores wherever they are; "even" takes one from each video in turn so no
 * single video dominates. Shots never overlap within a video.
 */
export function chooseShots(found: readonly Found[], total: number, spread: Spread): Pick[] {
  const picks: Pick[] = []
  const free = (uuid: string, moment: Moment) => !picks.some(pick => pick.uuid === uuid && overlaps(pick.shot, moment))
  const add = (item: Found, moment: Moment) => { picks.push({ uuid: item.uuid, name: item.name, shot: toShot(moment) }) }
  if (spread === 'best') {
    const all = found.flatMap((item, order) => item.moments.map(moment => ({ item, moment, order })))
    all.sort((a, b) => byScore(a.moment, b.moment) || a.order - b.order)
    for (const { item, moment } of all) {
      if (picks.length >= total) break
      if (free(item.uuid, moment)) add(item, moment)
    }
    return picks
  }
  const queues = found.map(item => ({ item, queue: [...item.moments].sort(byScore) }))
  while (picks.length < total && queues.some(entry => entry.queue.length)) {
    for (const entry of queues) {
      if (picks.length >= total) break
      let moment = entry.queue.shift()
      while (moment && !free(entry.item.uuid, moment)) moment = entry.queue.shift()
      if (moment) add(entry.item, moment)
    }
  }
  return picks
}

/** Clips for a video's project, in video order, kept inside its length. */
export function shotsToClips(shots: readonly Shot[], firstId: number, duration: number): Clip[] {
  return shots
    .map(shot => ({ start: Math.max(0, shot.start), end: Math.min(duration, shot.end), reason: shot.reason }))
    .filter(shot => Number.isFinite(shot.start) && Number.isFinite(shot.end) && shot.end - shot.start >= MIN_SHOT)
    .sort((a, b) => a.start - b.start)
    .map((shot, index): Clip => ({
      id: firstId + index, start: shot.start, end: shot.end, ...(shot.reason ? { description: shot.reason } : {}),
    }))
}

/** Assistant requests a search will make, so the person sees the cost first. */
export const estimateRequests = (durations: readonly number[], windowSeconds: number) =>
  durations.reduce((total, seconds) => total + Math.max(1, Math.ceil(seconds / windowSeconds)), 0)
