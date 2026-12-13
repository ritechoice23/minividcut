import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { relativeTime } from './projects'
import type { ProjectMeta } from './projects'
import { stamp } from './clip'

export type ProjectMenuRequest = { rename?: boolean } | null

export function projectSummary(project: ProjectMeta, now = Date.now()) {
  const clips = `${project.clips} ${project.clips === 1 ? 'clip' : 'clips'}`
  return [project.sourceName, project.duration ? stamp(project.duration) : '', clips, relativeTime(project.updatedAt, now)]
    .filter(Boolean).join(' · ')
}

export function ProjectMenu({ projects, activeId, label, busy, request, onRequest, onOpen, onNew, onRename, onDuplicate, onDelete }: {
  projects: ProjectMeta[]
  activeId: string | null
  /** The name shown on the button: the current project, or a prompt when none is open. */
  label: string
  /** Switching is paused while an export or an import is running. */
  busy: boolean
  request: ProjectMenuRequest
  onRequest: (request: ProjectMenuRequest) => void
  onOpen: (id: string) => void
  onNew: () => void
  onRename: (id: string, name: string) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
}) {
  const open = request !== null
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) { setEditing(null); return }
    if (request?.rename && activeId) {
      const current = projects.find(project => project.id === activeId)
      if (current) { setEditing(current.id); setDraft(current.name) }
    }
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) onRequest(null)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
    // The menu reads the list only when it opens; later changes must not restart a rename.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, request?.rename])

  const close = () => { onRequest(null); trigger.current?.focus() }
  const canceled = useRef(false)
  const commit = () => {
    if (editing && !canceled.current) onRename(editing, draft)
    canceled.current = false
    setEditing(null)
  }

  return <div className="project-menu" ref={root} onKeyDown={event => {
    if (event.key === 'Escape' && open && !editing) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }}>
    <button type="button" className="project-trigger" ref={trigger} aria-haspopup="true" aria-expanded={open}
      title="Switch or manage projects" onClick={() => onRequest(open ? null : {})}>
      <span>{label}</span><ChevronDown size={13} aria-hidden="true" />
    </button>
    {open && <div className="project-panel" role="group" aria-label="Projects">
      <div className="project-panel-head">
        <strong>Projects</strong>
        <button type="button" className="project-new" disabled={busy} onClick={() => { onRequest(null); onNew() }}>
          <Plus size={14} aria-hidden="true" /> New project
        </button>
      </div>
      {projects.length === 0
        ? <p className="project-empty">Projects are saved automatically. Open a video to start your first one.</p>
        : <ul className="project-list">
          {projects.map(project => {
            const current = project.id === activeId
            return <li key={project.id} className={`project-row${current ? ' current' : ''}`}>
              {editing === project.id
                ? <input className="project-rename" autoFocus aria-label="Project name" value={draft} maxLength={80}
                  onFocus={event => event.currentTarget.select()}
                  onChange={event => setDraft(event.target.value)} onBlur={commit}
                  onKeyDown={event => {
                    if (event.key === 'Enter') { event.preventDefault(); commit() }
                    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); canceled.current = true; setEditing(null) }
                  }} />
                : <button type="button" className="project-open" disabled={busy && !current} aria-current={current ? 'true' : undefined}
                  onClick={() => { if (current) close(); else { onRequest(null); onOpen(project.id) } }}>
                  <span className="project-check" aria-hidden="true">{current && <Check size={14} />}</span>
                  <span className="project-text">
                    <span className="project-name">{project.name}</span>
                    <span className="project-meta">{projectSummary(project)}</span>
                  </span>
                </button>}
              {editing !== project.id && <span className="project-tools">
                <button type="button" title="Rename" aria-label={`Rename ${project.name}`}
                  onClick={() => { setEditing(project.id); setDraft(project.name) }}><Pencil size={13} /></button>
                <button type="button" title="Duplicate" aria-label={`Duplicate ${project.name}`} disabled={busy}
                  onClick={() => onDuplicate(project.id)}><Copy size={13} /></button>
                <button type="button" title="Delete" aria-label={`Delete ${project.name}`} disabled={busy && current}
                  onClick={() => onDelete(project.id)}><Trash2 size={13} /></button>
              </span>}
            </li>
          })}
        </ul>}
      <p className="project-hint">Edits save automatically. Your video files are never moved or deleted.</p>
    </div>}
  </div>
}
