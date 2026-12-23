// How the players of an edit are kept in time with each other. Moving a player to another place
// empties its picture for a moment, so while the edit plays that is the last resort: small
// differences are caught up with a slightly different speed, and the clock follows the footage.

import { isTimed, timelineToSource, type EditDocument, type Timed } from './edit-doc.ts'

/** Closer than this counts as together. */
const TOGETHER = 0.03
/** Further apart than this, only jumping helps. */
const APART = 0.35
/** Clips that start within this many seconds are opened and put at their first frame beforehand. */
export const CUE_SECONDS = 2
/** How long the clock waits for footage that is not ready before it goes on without it. */
export const MAX_WAIT = 1200

/** What to do with a player that is `drift` seconds ahead (or, below zero, behind) while the edit plays. */
export function catchUp(drift: number, speed: number): { jump: true } | { jump: false; speed: number } {
  if (Math.abs(drift) > APART * Math.max(1, speed)) return { jump: true }
  if (Math.abs(drift) < TOGETHER) return { jump: false, speed }
  return { jump: false, speed: speed * (1 - Math.max(-0.08, Math.min(0.08, drift * 0.4))) }
}

/** How far a looped sound is from where it should be, the short way round its end. */
export function loopDrift(current: number, target: number, length: number) {
  const drift = current - target
  return length > 0 && Math.abs(drift) > length / 2 ? drift - Math.sign(drift) * length : drift
}

/**
 * Where the edit is after `passed` seconds. With footage to follow, the clock leans towards what
 * that footage really shows, so a slow start is not made up for with a jump. It never goes back.
 */
export function nextTime(at: number, passed: number, lead?: { ready: boolean; drift: number; rate: number }) {
  if (!lead) return at + passed
  if (!lead.ready) return at
  if (Math.abs(lead.drift) > APART * Math.max(1, lead.rate)) return at + passed
  return Math.max(at, at + passed + lead.drift / lead.rate * 0.25)
}

/** Items that begin soon, with the place in their file to wait at. */
export const cues = (doc: EditDocument, at: number) => doc.items.flatMap(item =>
  isTimed(item) && item.start > at && item.start - at <= CUE_SECONDS ? [{ id: item.id, source: timelineToSource(item, item.start) }] : [])

/** The footage the clock follows: the first clip that plays forwards by itself. */
export const leadOf = (doc: EditDocument, at: number): Timed | undefined => {
  let found: Timed | undefined
  for (const item of doc.items) if (item.kind === 'clip' && at >= item.start && at < item.start + item.length && !item.props?.freeze && !item.props?.reverse) {
    // The clip that has been on longest, so a cutaway coming in does not take over.
    if (!found || item.start < found.start) found = item
  }
  return found
}
