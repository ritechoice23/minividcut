// Moving the Clips playhead. The joined-clip player is a React hook, so the screen registers its
// handle here each render; these functions read it when they run.
import { playbackClock } from '../editor-store.ts'
import type { useSequenceCompositor } from '../sequence-compositor.tsx'
import { timelineWindow, zoomTimeline } from '../timeline.ts'
import { timelineScaleNow } from './derived.ts'
import { ignoreTimeUpdateUntil, selectDuration, session, videoElement } from './session-store.ts'
import { setTimelineStart, timelinePanned, ui } from './ui-store.ts'

export type SequenceHandle = ReturnType<typeof useSequenceCompositor>

/** The joined-clip player as the screen last drew it. */
export const sequenceHandle: { current: SequenceHandle | null } = { current: null }

/** A time update queued before a seek can arrive after it with the old time; this long ignores it. */
const SEEK_SETTLE_MS = 120
const EDGE = 0.000001

/** The joined-clip player as the screen last drew it. Call it when something happens, not while drawing. */
export function sequenceNow(): SequenceHandle {
  const sequence = sequenceHandle.current
  if (!sequence) throw new Error('The clip preview player is not ready yet.')
  return sequence
}

export function stopSequence() {
  sequenceHandle.current?.stop()
}

/** Keeps the playhead on screen. While playing, the view moves on just before the playhead reaches the right edge. */
export function followPlayhead(sourceTime: number, playingNow: boolean) {
  const scale = timelineScaleNow()
  const value = scale.toView(sourceTime)
  if (timelinePanned.current || !Number.isFinite(value)) return
  const zoom = ui.getState().timelineZoom
  setTimelineStart(start => {
    const visible = timelineWindow(scale.duration, zoom, start)
    const right = visible.end - (playingNow ? visible.span * 0.08 : 0)
    if (value >= visible.start - EDGE && value <= right + EDGE) return start
    return zoomTimeline(scale.duration, zoom, value)
  })
}

export function setPlaybackTime(value: number) {
  playbackClock.set(value)
  const player = videoElement.current
  followPlayhead(value, Boolean(player && !player.paused))
}

/** Moves the playhead to a source time. The joined preview stays and moves with it unless `keepSequence` is false. */
export function seek(position: number, keepSequence = true) {
  const state = session.getState()
  if (!state.source) return
  const next = Math.min(selectDuration(state), Math.max(0, position))
  const player = videoElement.current
  ignoreTimeUpdateUntil.current = performance.now() + SEEK_SETTLE_MS
  if (player && player.readyState > 0) player.currentTime = Math.min(next, player.duration)
  const sequence = sequenceHandle.current
  if (keepSequence && sequence?.path) {
    // Keep the composite alive and move it, so the next Play doesn't start again from zero.
    sequence.player.current.pause()
    sequence.player.current.seekSource(next)
  } else {
    stopSequence()
  }
  setPlaybackTime(next)
}
