import { Film, Plus } from 'lucide-react'

/** What Edits shows while no edit is open: one is still loading, or it could not be read. */
export function EditEmpty({ onNew, onHome }: { onNew: () => void; onHome: () => void }) {
  return <div className="edit-empty">
    <Film size={30} aria-hidden="true" />
    <h2>Edits</h2>
    <div className="tab-empty-actions">
      <button type="button" className="button primary" onClick={onNew}><Plus size={15} aria-hidden="true" /> New edit</button>
      <button type="button" className="button outline" onClick={onHome}>Go home</button>
    </div>
  </div>
}
