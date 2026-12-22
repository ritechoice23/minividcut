import { useEffect, useRef } from 'react'
import { Mic, MicOff } from 'lucide-react'
import { onLevels } from './client'
import { levelLabel, meterFill } from './studio'
import type { Source } from './types'

/** Below this the mix is taken to be silent, so the readout says so instead of showing a hiss. */
const SILENT = -60

/** Whether anything that makes sound is switched on, so the readout can say "off" and mean it. */
export const soundIsOn = (sources: Source[]) =>
  sources.some(source => (source.kind === 'microphone' || source.kind === 'system') && !source.muted && source.status !== 'lost' && !source.failure)

/**
 * The whole mix as a small meter in the footer, so sound can be seen working from any tab.
 * It writes straight to the page, like the mixer's meters, so levels never re-render the studio.
 */
export function AudioSignal({ sources }: { sources: Source[] }) {
  const on = soundIsOn(sources)
  const bar = useRef<HTMLDivElement>(null)
  const text = useRef<HTMLElement>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let held = 0
    let heldAt = 0
    const fill = (level: number) => {
      const meter = bar.current
      if (!meter) return
      const now = performance.now()
      const place = meterFill(level)
      if (place >= held) { held = place; heldAt = now } else if (now - heldAt > 800) held = Math.max(place, held - 1.2)
      meter.style.setProperty('--p', `${place}%`)
      meter.style.setProperty('--k', `${held}%`)
      meter.dataset.hot = held > 97 ? '1' : ''
    }
    const say = (label: string, live: boolean) => {
      if (text.current) text.current.textContent = label
      if (root.current) root.current.dataset.live = live ? '1' : ''
    }
    fill(-99)
    say(on ? 'Silent' : 'Off', false)
    if (!on) return
    let level = -99
    let peak = -99
    let written = 0
    const stop = onLevels(({ peaks }) => {
      if (!('mix' in peaks)) return
      level = Math.max(peaks.mix, level - 2)
      peak = Math.max(peak, peaks.mix)
      fill(level)
      if (performance.now() - written < 350) return
      written = performance.now()
      say(peak <= SILENT ? 'Silent' : levelLabel(peak), peak > SILENT)
      peak = -99
    })
    return () => { void stop.then(off => off()) }
  }, [on])
  return <div ref={root} className="rec-signal" role="status" aria-label={on ? 'Sound level of the recording' : 'No sound is switched on'}
    title={on ? 'The level of everything being recorded. If it moves, sound is working.' : 'No microphone or system audio is on, so this recording will have no sound.'}>
    {on ? <Mic size={14} aria-hidden="true" /> : <MicOff size={14} aria-hidden="true" />}
    <div className="rec-meter" ref={bar} aria-hidden="true"><div /><span /></div>
    <span className="rec-cost"><b ref={text} /><small>sound</small></span>
  </div>
}
