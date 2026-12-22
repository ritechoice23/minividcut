/**
 * The parts of the timeline that redraw on every playback tick. They subscribe to
 * the clock themselves, so the rest of the editor does not redraw with them.
 */
import type { PointerEvent as ReactPointerEvent } from 'react'
import { stamp } from '../clip'
import { selectTimelineTime, useEditor, usePlaybackTime } from '../editor-store'

export function ClockDisplay({ duration, toView }: { duration: number; toView: (time: number) => number }) {
  const time = usePlaybackTime()
  const sequenceTime = useEditor(state => state.sequenceTime)
  const sequenceDuration = useEditor(state => state.sequenceDuration)
  const sequenceActive = useEditor(state => state.sequenceActive)
  return <span className="clock"><strong>{stamp(sequenceActive ? sequenceTime : toView(time), true)}</strong><span>/ {stamp(sequenceActive ? sequenceDuration : duration)}</span></span>
}

export function TimelinePlayhead({ pct, inView, onDrag, onMove }: {
  pct: (value: number) => number; inView: (value: number) => boolean
  onDrag: (event: ReactPointerEvent) => void; onMove: (event: ReactPointerEvent) => void
}) {
  // Follow the composited preview in source time so the playhead tracks the
  // picture instead of freezing at the last scrub position.
  const time = useEditor(selectTimelineTime)
  if (!inView(time)) return null
  return <div className="playhead" style={{ left: `${pct(time)}%` }}>
    <span className="playhead-grip" title="Drag to seek" aria-hidden="true"
      onPointerDown={onDrag} onPointerMove={onMove} />
  </div>
}

export function AccessibleScrubber({ duration, seek, toView }: { duration: number; seek: (time: number) => void; toView: (time: number) => number }) {
  const time = toView(useEditor(selectTimelineTime))
  return <input className="accessible-scrubber" aria-label="Playhead time" type="range"
    min={0} max={duration} step="any" value={time} onChange={event => seek(Number(event.target.value))} />
}
