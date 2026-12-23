import { Film } from 'lucide-react'
import { EditBrief } from '../EditBrief'
import type { Brief } from '../edit-brief'

type Start = {
  /** True when the AI editor is on, so the brief can ask it for a first pass. */
  assistant: boolean
  adding: boolean
  onStart: (brief: Brief | null) => void
  onSkip: () => void
}

/** "New edit": what the person has in mind, then the files to edit. */
export function NewEditDialog({ assistant, adding, onStart, onSkip, onClose }: Start & { onClose: () => void }) {
  return <div className="edit-brief-backdrop" role="dialog" aria-modal="true" aria-label="Start a new edit" onKeyDown={e=>{if(e.key==='Escape')onClose()}}>
    <div className="edit-brief-dialog">
      <h2>New edit</h2>
      <p className="edit-hint">Tell the editor what you have in mind, then choose your videos. You can skip any of it.</p>
      <EditBrief assistant={assistant} adding={adding} onStart={brief=>{onClose();onStart(brief)}} onSkip={()=>{onClose();onSkip()}} />
      <button type="button" className="text-button" onClick={onClose}>Cancel</button>
    </div>
  </div>
}

/** What Edits shows with no edit open. */
export function EditEmpty({ assistant, adding, onStart, onSkip, onHome }: Start & { onHome: () => void }) {
  return <div className="edit-empty">
    <Film size={30} aria-hidden="true" />
    <h2>Edits</h2>
    <p>Cut, caption and polish videos on a timeline with tracks, with the AI doing the first pass. You stay in control of every change.</p>
    <EditBrief assistant={assistant} adding={adding} onStart={onStart} onSkip={onSkip} />
    <div className="tab-empty-actions">
      <button type="button" className="button outline" onClick={onHome}>Go home</button>
    </div>
  </div>
}
