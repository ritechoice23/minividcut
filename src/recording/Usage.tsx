import { useState } from 'react'
import { Activity } from 'lucide-react'
import { bytesLabel } from './studio'
import type { Output, Usage as Figures } from './types'

/** A thin bar, filled to `share` of its width, that turns warm as it fills. */
function Meter({ share }: { share: number }) {
  const full = Math.max(0, Math.min(1, share))
  return <span className={`rec-load${full > .9 ? ' hot' : full > .7 ? ' warm' : ''}`} aria-hidden="true"><i style={{ width: `${full * 100}%` }} /></span>
}

/**
 * What the recording is costing, in the corner where the activity already is. It stays to
 * two figures until it is asked for more, so it informs without becoming a dashboard.
 */
export function UsageReadout({ usage, output, late, waiting, encoder }: {
  usage: Figures; output: Output; late: number; waiting: number; encoder: string
}) {
  const [open, setOpen] = useState(false)
  // Nothing has been measured yet, so there is nothing honest to show.
  if (!usage.total) return null
  const share = usage.memory / usage.total
  // One frame's worth of time. Anything slower than this cannot keep up on its own.
  const budget = 1000 / Math.max(1, output.fps)
  return <div className="rec-usage">
    <button type="button" className="rec-usage-open" aria-expanded={open} aria-label="What this recording is costing"
      title="What this recording is costing this computer" onClick={() => setOpen(!open)}>
      <Activity size={14} aria-hidden="true" />
      <span className="rec-cost"><b>{Math.round(usage.cpu)}%</b><small>CPU</small><Meter share={usage.cpu / 100} /></span>
      <span className="rec-cost"><b>{bytesLabel(usage.memory)}</b><small>RAM</small><Meter share={share} /></span>
      {usage.writing > 0 && <span className="rec-cost disk"><b>{bytesLabel(usage.writing)}/s</b><small>disk</small></span>}
    </button>
    {open && <div className="rec-usage-panel">
      <p className="rec-usage-head">Where a frame goes<i />{budget.toFixed(1)} ms each, at {output.fps} fps</p>
      {usage.stages.length === 0
        ? <p className="rec-hint">Nothing is being composed yet.</p>
        : <table className="rec-stages"><tbody>{usage.stages.map(stage => <tr key={stage.name}>
          <th scope="row">{stage.name}</th>
          <td><Meter share={stage.mean / budget} /></td>
          <td>{stage.mean.toFixed(1)} ms</td>
          <td title={`The slowest one in the last five seconds, at about ${Math.round(stage.rate)} a second`}
            className={stage.worst > budget ? 'over' : undefined}>{stage.worst.toFixed(1)} worst</td>
        </tr>)}</tbody></table>}
      <p className="rec-hint">
        {late > 0 ? `${late} frame${late === 1 ? '' : 's'} arrived late. ` : 'No frame has been late. '}
        {waiting > 0 ? `${waiting} waiting to be written. ` : ''}
        {`Using ${Math.round(usage.cpu)}% of the processor. `}
        {usage.writing > 0 && `Writing ${bytesLabel(usage.writing)} a second. `}
        {usage.memory > 0 && `Holding ${bytesLabel(usage.memory)} of ${bytesLabel(usage.total)}. `}
        {encoder && `Encoding with ${encoder}.`}
      </p>
    </div>}
  </div>
}
