import { memo, useId, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Item } from '../edit-doc.ts'
import { kindsOf, LOOPS, PASSES, type Part, type Phase } from '../edit-moves.ts'
import { moveSample } from '../move-sample.ts'
import { SampleCanvas, stillPreferred } from '../StyleSample'

const Tile = memo(function Tile({ item, phase, kind, by, on, choose }: { item: Item; phase: Phase; kind: string; by?: Part; on: boolean; choose: (kind: string) => void }) {
  const [playing, play] = useState(false)
  // Only what the sample shows of the item counts, so that a change of place does not draw them all again.
  const key = JSON.stringify([item.kind, 'text' in item ? item.text : 'fill' in item ? [item.shape, item.width, item.height, item.fill, item.stroke, item.sides, item.corner] : '', item.props?.font, item.props?.weight, item.props?.italic, item.props?.title, item.props?.sticker, item.props?.parts])
  const sample = useMemo(() => moveSample(item, phase, kind, by), [key, phase, kind, by])
  const start = () => play(!stillPreferred()), stop = () => play(false)
  const hint = kind === 'None' ? 'No movement' : (phase === 'loop' ? LOOPS : PASSES)[kind].hint
  return <button type="button" className="style-card" aria-pressed={on} title={hint} aria-label={`${kind}. ${hint}`}
    onPointerEnter={start} onPointerLeave={stop} onFocus={start} onBlur={stop} onClick={() => choose(kind)}>
    <SampleCanvas sample={sample} playing={playing} onStop={stop} width={192} /><span aria-hidden="true">{kind}</span></button>
})

/** Chooses a move by how it looks on this item. A sample plays while the pointer or the focus is on it. */
export function MovePicker({ item, phase, label, value, by, onChange }: { item: Item; phase: Phase; label: string; value: string; by?: Part; onChange: (kind: string) => void }) {
  const id = useId()
  const [open, show] = useState(false)
  return <div className="move-picker" onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); show(false); event.currentTarget.querySelector('button')?.focus() }
  }}>
    <button type="button" className="move-now" aria-label={`${label}: ${value}`} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => show(!open)}>
      <span>{value}</span><ChevronDown size={14} aria-hidden="true" /></button>
    {open && <div id={id} className="move-grid" role="group" aria-label={label}>
      {['None', ...kindsOf(phase)].map(kind => <Tile key={kind} item={item} phase={phase} kind={kind} by={by} on={kind === value} choose={onChange} />)}
    </div>}
  </div>
}
