import { useEffect, useRef, useState } from 'react'
import { Clapperboard, Copy, Film, FolderOpen, Link2, LoaderCircle, Pencil, Plus, Trash2 } from 'lucide-react'
import { relativeTime } from './projects'
import type { ProjectMeta } from './projects'
import { stamp } from './clip'

function isVideoLink(value: string) {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password
  } catch {
    return false
  }
}

function ProjectCard({ project, disabled, onOpen, onRename, onDuplicate, onDelete }: {
  project: ProjectMeta; disabled: boolean
  onOpen: () => void; onRename: (name: string) => void; onDuplicate: () => void; onDelete: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const canceled = useRef(false)
  const commit = () => {
    if (!canceled.current) onRename(draft)
    canceled.current = false
    setEditing(false)
  }
  const clips = `${project.clips} ${project.clips === 1 ? 'clip' : 'clips'}`
  return <li className="project-card">
    {editing
      ? <div className="project-card-body">
        <span className="project-card-art" aria-hidden="true"><Film size={22} /></span>
        <input className="project-rename" autoFocus aria-label="Project name" value={draft} maxLength={80}
          onFocus={event => event.currentTarget.select()} onChange={event => setDraft(event.target.value)} onBlur={commit}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); commit() }
            if (event.key === 'Escape') { event.preventDefault(); canceled.current = true; setEditing(false) }
          }} />
      </div>
      : <button type="button" className="project-card-body" disabled={disabled} onClick={onOpen}>
        <span className="project-card-art" aria-hidden="true">
          <Film size={22} />{project.duration > 0 && <small>{stamp(project.duration)}</small>}
        </span>
        <span className="project-card-text">
          <strong>{project.name}</strong>
          <small>{project.sourceName}</small>
          <small>{clips} · Edited {relativeTime(project.updatedAt, Date.now())}</small>
        </span>
      </button>}
    {!editing && <span className="project-card-tools">
      <button type="button" title="Rename" aria-label={`Rename ${project.name}`}
        onClick={() => { setDraft(project.name); setEditing(true) }}><Pencil size={14} /></button>
      <button type="button" title="Duplicate" aria-label={`Duplicate ${project.name}`} disabled={disabled} onClick={onDuplicate}><Copy size={14} /></button>
      <button type="button" title="Delete" aria-label={`Delete ${project.name}`} disabled={disabled} onClick={onDelete}><Trash2 size={14} /></button>
    </span>}
  </li>
}

/** The first screen: every project, with a way to start another. */
export function ProjectsHome({ projects, busy, status, onNew, onOpenLink, onOpen, onRename, onDuplicate, onDelete }: {
  projects: ProjectMeta[]
  /** Starting or switching is paused while a video is opening or importing. */
  busy: boolean
  /** What is happening while a video opens, if anything. */
  status: string
  onNew: () => void
  onOpenLink: (url: string) => void
  onOpen: (id: string) => void
  onRename: (id: string, name: string) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
}) {
  const [linking, setLinking] = useState(false)
  const [link, setLink] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (linking) input.current?.focus() }, [linking])

  const submit = () => {
    if (!isVideoLink(link)) return
    onOpenLink(link.trim())
    setLink('')
    setLinking(false)
  }

  return <section className="projects-home" aria-label="Projects">
    <div className="projects-inner">
      <header className="projects-head">
        <div>
          <h1>Projects</h1>
          <p>{projects.length ? 'Pick up where you left off, or start something new.' : 'Each video you edit becomes a project that saves itself.'}</p>
        </div>
        <div className="projects-actions">
          <button type="button" className="button outline" disabled={busy} onClick={() => setLinking(open => !open)} aria-expanded={linking}>
            <Link2 size={15} /> Import link
          </button>
          <button type="button" className="button primary" disabled={busy} onClick={onNew}>
            {busy ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />} New project
          </button>
        </div>
      </header>
      {linking && <form className="projects-link" onSubmit={event => { event.preventDefault(); submit() }}>
        <input ref={input} type="url" placeholder="Paste a video link" aria-label="Paste a video link" value={link}
          onChange={event => setLink(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setLinking(false) }} />
        <button type="submit" className="button primary small" disabled={!isVideoLink(link)}>Open</button>
        {link.trim() && !isVideoLink(link) && <p role="status">Paste a valid HTTPS video link.</p>}
      </form>}
      {status && <p className="projects-status" role="status"><LoaderCircle size={14} className="spin" /> {status}</p>}
      {projects.length === 0
        ? <div className="projects-empty">
          <div className="import-graphic" aria-hidden="true"><div /><div /><span><Clapperboard size={31} strokeWidth={1.5} /></span></div>
          <h2>Drop a long video here</h2>
          <p>Then describe the clips you want, or mark them by hand.</p>
          <button type="button" className="button outline" disabled={busy} onClick={onNew}><FolderOpen size={16} /> Browse files</button>
          <span>MP4, MOV, MKV, WebM and more</span>
        </div>
        : <ul className="project-grid">
          {projects.map(project => <ProjectCard key={project.id} project={project} disabled={busy}
            onOpen={() => onOpen(project.id)} onRename={name => onRename(project.id, name)}
            onDuplicate={() => onDuplicate(project.id)} onDelete={() => onDelete(project.id)} />)}
        </ul>}
      {projects.length > 0 && <p className="projects-foot">Edits save automatically. Deleting a project never touches your video files or exported clips.</p>}
    </div>
  </section>
}
