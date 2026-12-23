// Shown while a clip is copied out to Edits, with a way to cancel.
import { clipActions } from './action-registry'
import { useExportState } from './export-store'

export function EditHandoffDialog() {
  const handoff = useExportState(state => state.handoff)
  const { cancelHandoff } = clipActions
  if (!handoff) return null
  return (
    <dialog role="dialog" className="shortcut-dialog edit-handoff" aria-label="Opening in Edits"
      ref={node => { if (node && !node.open) node.showModal() }}
      onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); cancelHandoff() }}>
      <h2 className="display-title">Opening in Edits</h2>
      <p>Saving a separate copy of “{handoff.name}”</p>
      <progress aria-label="Preparing short" max={100} value={handoff.percent} />
      <button className="button outline small" disabled={handoff.stopping || handoff.percent === undefined}
        onClick={cancelHandoff}>{handoff.stopping ? 'Canceling…' : 'Cancel'}</button>
    </dialog>
  )
}
