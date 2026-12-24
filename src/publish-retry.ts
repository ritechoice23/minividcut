// Uploads that failed for a reason that passes by itself are sent again without being asked.
// Nothing is posted twice by that: before a file goes again, the app asks the service whether
// it arrived (src-tauri/src/youtube/once.rs). This file is the pure part.

import { overdueUnits } from './publish.ts'
import type { PublishBatch, RetryLater } from './publish'

/** How long to wait before the next try when the connection is gone, longer each time. */
const PAUSES = [15, 30, 60, 120, 300]
/** A daily limit lifts at an hour the service does not tell, so it is looked at now and then. */
const LIMIT_PAUSE = 60 * 60

export const retryPause = (reason: RetryLater, tries: number): number =>
  1000 * (reason === 'limit' ? LIMIT_PAUSE : PAUSES[Math.min(tries, PAUSES.length - 1)])

/** The uploads that failed for this reason. */
export const passingFailures = (batch: PublishBatch | null, reason: RetryLater): number[] =>
  (batch?.units ?? []).flatMap((unit, index) => unit.path && unit.state.status === 'failed' && unit.state.later === reason ? [index] : [])

/**
 * Whether a queue left over from last time goes on by itself. Only a publish time that went by
 * needs an answer, because the video would get a new one.
 */
export const resumesAlone = (batch: PublishBatch, now: number): boolean =>
  overdueUnits(batch, batch.units.map((_, index) => index), now).length === 0
