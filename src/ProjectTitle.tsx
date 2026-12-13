import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Pencil } from 'lucide-react'

/** Back to the projects list, and the current project's name, which can be renamed in place. */
export function ProjectTitle({ name, disabled, renameSignal, onBack, onRename }: {
  name: string; disabled: boolean
  /** Changes when something else (the command palette) asks to rename. */
  renameSignal: number
  onBack: () => void; onRename: (name: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const canceled = useRef(false)
  const start = () => { setDraft(name); setEditing(true) }
  useEffect(() => { if (renameSignal) { setDraft(name); setEditing(true) } },
    // Only a new request starts a rename, not a changed name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [renameSignal])
  const commit = () => {
    if (!canceled.current) onRename(draft)
    canceled.current = false
    setEditing(false)
  }
  return <div className="project-title">
    <button type="button" className="project-back" disabled={disabled} title="All projects" onClick={onBack}>
      <ArrowLeft size={15} aria-hidden="true" /> Projects
    </button>
    <span className="project-sep" aria-hidden="true">/</span>
    {editing
      ? <input className="project-rename" autoFocus aria-label="Project name" value={draft} maxLength={80}
        onFocus={event => event.currentTarget.select()} onChange={event => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); commit() }
          if (event.key === 'Escape') { event.preventDefault(); canceled.current = true; setEditing(false) }
        }} />
      : <button type="button" className="project-name-button" title="Rename project" onClick={start}>
        <span>{name}</span><Pencil size={12} aria-hidden="true" />
      </button>}
  </div>
}
