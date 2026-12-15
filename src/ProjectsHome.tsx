import { useEffect, useRef, useState } from 'react'
import { Clapperboard, Cloud, Copy, Film, Folder, FolderOpen, Link2, LoaderCircle, Pencil, Plus, Trash2 } from 'lucide-react'
import { relativeTime } from './projects'
import type { ProjectMeta } from './projects'
import { stamp } from './clip'
import { longDuration } from './library'
import type { LibraryMeta } from './library'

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

/** A folder of videos, listed beside the projects. Opening it shows its videos. */
function FolderCard({ folder, disabled, onOpen }: { folder: LibraryMeta; disabled: boolean; onOpen: () => void }) {
  return <li className="project-card">
    <button type="button" className="project-card-body" disabled={disabled} onClick={onOpen}>
      <span className="project-card-art" aria-hidden="true"><Folder size={22} /><small>{folder.videos}</small></span>
      <span className="project-card-text">
        <strong>{folder.name}</strong>
        <small title={folder.root}>{folder.root}</small>
        <small>{folder.videos} {folder.videos === 1 ? 'video' : 'videos'} · {longDuration(folder.duration)} · Edited {relativeTime(folder.updatedAt, Date.now())}</small>
      </span>
    </button>
  </li>
}

/** The first screen: every project, with a way to start another. */
export function ProjectsHome({ projects, folders, busy, status, onNew, onNewFolder, onOpenFolder, onOpenLink, onOpen, onRename, onDuplicate, onDelete }: {
  projects: ProjectMeta[]
  /** Projects made from a whole folder of videos. */
  folders: LibraryMeta[]
  /** Starting or switching is paused while a video is opening or importing. */
  busy: boolean
  /** What is happening while a video opens, if anything. */
  status: string
  onNew: () => void
  onNewFolder: () => void
  onOpenFolder: (id: string) => void
  onOpenLink: (url: string) => void
  onOpen: (id: string) => void
  onRename: (id: string, name: string) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
}) {
  const [menu, setMenu] = useState(false)
  const [linking, setLinking] = useState(false)
  const [link, setLink] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const menuRoot = useRef<HTMLDivElement>(null)
  useEffect(() => { if (linking) input.current?.focus() }, [linking])
  useEffect(() => {
    if (!menu) return
    const close = (event: PointerEvent) => { if (event.target instanceof Node && !menuRoot.current?.contains(event.target)) setMenu(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(false) }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape) }
  }, [menu])

  const submit = () => {
    if (!isVideoLink(link)) return
    onOpenLink(link.trim())
    setLink('')
    setLinking(false)
  }
  const choose = (action: () => void) => { setMenu(false); action() }
  const empty = projects.length === 0 && folders.length === 0

  return <section className="projects-home" aria-label="Projects">
    <div className="projects-inner">
      <header className="projects-head">
        <div>
          <h1>Projects</h1>
          <p>{empty ? 'Each video you edit becomes a project that saves itself.' : 'Pick up where you left off, or start something new.'}</p>
        </div>
        <div className="projects-actions new-project" ref={menuRoot}>
          <button type="button" className="button primary" disabled={busy} onClick={() => setMenu(open => !open)} aria-expanded={menu} aria-haspopup="menu">
            {busy ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />} New project
          </button>
          {menu && <div className="new-menu" role="menu" aria-label="Start from">
            <button type="button" role="menuitem" onClick={() => choose(onNew)}><FolderOpen size={17} /><span><strong>Video file</strong><small>Open one video from this computer</small></span></button>
            <button type="button" role="menuitem" onClick={() => choose(() => setLinking(true))}><Link2 size={17} /><span><strong>Video link</strong><small>Paste a link to a video</small></span></button>
            <button type="button" role="menuitem" onClick={() => choose(onNewFolder)}><Folder size={17} /><span><strong>Folder of videos</strong><small>Every video in a folder, with AI shots across all of them</small></span></button>
            <button type="button" role="menuitem" aria-disabled="true" className="soon"><Cloud size={17} /><span><strong>Google Drive <em>Coming next</em></strong><small>Sign in and pick a Drive folder</small></span></button>
          </div>}
        </div>
      </header>
      {linking && <form className="projects-link" onSubmit={event => { event.preventDefault(); submit() }}>
        <input ref={input} type="url" placeholder="Paste a video link" aria-label="Paste a video link" value={link}
          onChange={event => setLink(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setLinking(false) }} />
        <button type="submit" className="button primary small" disabled={!isVideoLink(link)}>Open</button>
        {link.trim() && !isVideoLink(link) && <p role="status">Paste a valid HTTPS video link.</p>}
      </form>}
      {status && <p className="projects-status" role="status"><LoaderCircle size={14} className="spin" /> {status}</p>}
      {empty
        ? <div className="projects-empty">
          <div className="import-graphic" aria-hidden="true"><div /><div /><span><Clapperboard size={31} strokeWidth={1.5} /></span></div>
          <h2>Drop a long video here</h2>
          <p>Then describe the clips you want, or mark them by hand.</p>
          <button type="button" className="button outline" disabled={busy} onClick={onNew}><FolderOpen size={16} /> Browse files</button>
          <span>MP4, MOV, MKV, WebM and more</span>
        </div>
        : <ul className="project-grid">
          {folders.map(folder => <FolderCard key={folder.id} folder={folder} disabled={busy} onOpen={() => onOpenFolder(folder.id)} />)}
          {projects.map(project => <ProjectCard key={project.id} project={project} disabled={busy}
            onOpen={() => onOpen(project.id)} onRename={name => onRename(project.id, name)}
            onDuplicate={() => onDuplicate(project.id)} onDelete={() => onDelete(project.id)} />)}
        </ul>}
      {!empty && <p className="projects-foot">Edits save automatically. Deleting a project never touches your video files or exported clips.</p>}
    </div>
  </section>
}
