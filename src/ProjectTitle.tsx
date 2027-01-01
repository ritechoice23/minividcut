import { useEffect, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'

/** The current project's or edit's name, which can be renamed in place. It sits in the top bar on every tab. */
export function ProjectTitle({ name, disabled, renameSignal, onRename }: {
  name: string; disabled: boolean
  /** Changes when something else (the command palette) asks to rename. */
  renameSignal: number
  onRename: (name: string) => void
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
    {editing
      ? <input className="project-rename" autoFocus aria-label="Name" value={draft} maxLength={80}
        onFocus={event => event.currentTarget.select()} onChange={event => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); commit() }
          if (event.key === 'Escape') { event.preventDefault(); canceled.current = true; setEditing(false) }
        }} />
      : <button type="button" className="project-name-button" title={`Rename ${name}`} disabled={disabled} onClick={start}>
        <span>{name}</span><Pencil size={12} aria-hidden="true" />
      </button>}
  </div>
}
