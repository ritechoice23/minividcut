import { useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { Copy, Film, Folder, FolderOpen, Layers, Link2, LoaderCircle, Pencil, Scissors, Trash2, Video } from 'lucide-react'
import { relativeTime } from './projects'
import type { ProjectMeta } from './projects'
import { stamp } from './clip'
import type { LibraryMeta } from './library'
import type { EditMeta } from './edit-doc'
import { ContextMenu, type MenuItem, type MenuState } from './ContextMenu'
import { KIND_LABEL, kindsPresent, ofKind, workItems, type WorkItem, type WorkKind } from './home'

function isVideoLink(value: string) {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password
  } catch {
    return false
  }
}

const KIND_ICON = { short: Scissors, folder: Folder, edit: Layers } as const

/** One of the three ways to start. The shorts one opens a menu; the others go straight in. */
function StartAction({ icon, title, detail, disabled, note, expanded, rootRef, onClick, children }: {
  icon: ReactNode
  title: string
  detail: string
  disabled: boolean
  /** Why it cannot be used, when it cannot. */
  note?: string
  /** Set when the action opens a menu, so the button says so. */
  expanded?: boolean
  /** The whole action, so a click outside its menu can close it. */
  rootRef?: RefObject<HTMLLIElement | null>
  onClick: () => void
  children?: ReactNode
}) {
  return <li className="start-action" ref={rootRef}>
    <button type="button" className="start-action-button" disabled={disabled} onClick={onClick}
      aria-expanded={expanded} aria-haspopup={expanded === undefined ? undefined : 'menu'}>
      <span className="start-action-art" aria-hidden="true">{icon}</span>
      <strong>{title}</strong>
      <small>{note ?? detail}</small>
    </button>
    {children}
  </li>
}

function WorkCard({ item, disabled, onMenu, onOpen, onRename, onDuplicate, onDelete }: {
  item: WorkItem; disabled: boolean
  onMenu: (menu: MenuState) => void
  onOpen: () => void
  /** Only shorts projects can be renamed and duplicated from here. */
  onRename?: (name: string) => void
  onDuplicate?: () => void
  onDelete?: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const canceled = useRef(false)
  const commit = () => {
    if (!canceled.current) onRename?.(draft)
    canceled.current = false
    setEditing(false)
  }
  const Icon = KIND_ICON[item.kind]
  const rename = () => { setDraft(item.name); setEditing(true) }
  const items: MenuItem[] = [
    { label: 'Open', icon: <FolderOpen size={14} />, disabled, run: onOpen },
    ...(onRename ? [{ label: 'Rename', icon: <Pencil size={14} />, run: rename }] : []),
    ...(onDuplicate ? [{ label: 'Duplicate', icon: <Copy size={14} />, disabled, run: onDuplicate }] : []),
    ...(onDelete ? ['separator' as const, { label: 'Delete…', icon: <Trash2 size={14} />, danger: true, disabled, run: onDelete }] : []),
  ]
  return <li className={`project-card kind-${item.kind}`} onContextMenu={event => {
    if (editing) return
    event.preventDefault()
    event.stopPropagation()
    onMenu({ x: event.clientX, y: event.clientY, title: item.name, items })
  }}>
    {editing
      ? <div className="project-card-body">
        <span className="project-card-art" aria-hidden="true"><Icon size={22} /></span>
        <input className="project-rename" autoFocus aria-label="Project name" value={draft} maxLength={80}
          onFocus={event => event.currentTarget.select()} onChange={event => setDraft(event.target.value)} onBlur={commit}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); commit() }
            if (event.key === 'Escape') { event.preventDefault(); canceled.current = true; setEditing(false) }
          }} />
      </div>
      : <button type="button" className="project-card-body" disabled={disabled} onClick={onOpen}>
        <span className="project-card-art" aria-hidden="true">
          <Icon size={22} />{item.duration > 0 && <small>{stamp(item.duration)}</small>}
        </span>
        <span className="project-card-text">
          <strong>{item.name}</strong>
          <small title={item.source}>{item.source}</small>
          <small>{item.count} · {relativeTime(item.updatedAt, Date.now())}</small>
        </span>
        <span className={`work-tag tag-${item.kind}`}>{KIND_LABEL[item.kind]}</span>
      </button>}
    {!editing && (onRename || onDuplicate || onDelete) && <span className="project-card-tools">
      {onRename && <button type="button" title="Rename" aria-label={`Rename ${item.name}`}
        onClick={rename}><Pencil size={14} /></button>}
      {onDuplicate && <button type="button" title="Duplicate" aria-label={`Duplicate ${item.name}`} disabled={disabled} onClick={onDuplicate}><Copy size={14} /></button>}
      {onDelete && <button type="button" title="Delete" aria-label={`Delete ${item.name}`} disabled={disabled} onClick={onDelete}><Trash2 size={14} /></button>}
    </span>}
  </li>
}

/**
 * The first screen: pick one of the three things the app does, then everything
 * made that way, newest first and tagged with where it came from.
 */
export function ProjectsHome({
  projects, folders, edits, busy, status, recording,
  onNew, onNewFolder, onOpenLink, onRecord, onNewEdit,
  onOpen, onOpenFolder, onOpenEdit, onRename, onDuplicate, onDelete, onDeleteEdit,
}: {
  projects: ProjectMeta[]
  /** Projects made from a whole folder of videos. */
  folders: LibraryMeta[]
  /** Timeline edits. */
  edits: EditMeta[]
  /** Starting or switching is paused while a video is opening or importing. */
  busy: boolean
  /** What is happening while a video opens, if anything. */
  status: string
  /** False where this computer has no camera, screen capture or phone to record from. */
  recording: boolean
  onNew: () => void
  onNewFolder: () => void
  onOpenLink: (url: string) => void
  onRecord: () => void
  onNewEdit: () => void
  onOpen: (id: string) => void
  onOpenFolder: (id: string) => void
  onOpenEdit: (id: string) => void
  onRename: (id: string, name: string) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  onDeleteEdit: (id: string) => void
}) {
  const [menu, setMenu] = useState(false)
  const [linking, setLinking] = useState(false)
  const [link, setLink] = useState('')
  const [filter, setFilter] = useState<WorkKind | 'all'>('all')
  const input = useRef<HTMLInputElement>(null)
  const menuRoot = useRef<HTMLLIElement>(null)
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

  const items = workItems(projects, folders, edits)
  const kinds = kindsPresent(items)
  const shown = ofKind(items, filter)

  const [cardMenu, showMenu] = useState<MenuState>(null)
  return <section className="projects-home" aria-label="Home">
    <ContextMenu menu={cardMenu} onClose={() => showMenu(null)} />
    <div className="projects-inner">
      <header className="projects-head">
        <h1>What are you making?</h1>
      </header>

      <ul className="start-actions">
        <StartAction icon={<Scissors size={20} />} title="Turn a long video into shorts"
          detail="Find the moments worth keeping and cut them out." disabled={busy} expanded={menu}
          rootRef={menuRoot} onClick={() => setMenu(open => !open)}>
          {menu && <div className="new-menu start-menu" role="menu" aria-label="Start from">
            <button type="button" role="menuitem" onClick={() => choose(onNew)}><FolderOpen size={17} /><span><strong>Video file</strong><small>Open one video from this computer</small></span></button>
            <button type="button" role="menuitem" onClick={() => choose(() => setLinking(true))}><Link2 size={17} /><span><strong>Video link</strong><small>Paste a link to a video</small></span></button>
            <button type="button" role="menuitem" onClick={() => choose(onNewFolder)}><Folder size={17} /><span><strong>Folder of videos</strong><small>Edit recordings and find clips across the folder</small></span></button>
          </div>}
        </StartAction>
        <StartAction icon={<Video size={20} />} title="Record a video"
          detail="Your cameras, screen and phone, recorded together." disabled={!recording}
          note={recording ? undefined : 'No camera, screen capture or phone is available on this computer.'}
          onClick={onRecord} />
        <StartAction icon={<Layers size={20} />} title="Edit a video"
          detail="Pick a file and work on it with tracks, text and captions." disabled={busy}
          onClick={onNewEdit} />
      </ul>

      {linking && <form className="projects-link" onSubmit={event => { event.preventDefault(); submit() }}>
        <input ref={input} type="url" placeholder="Paste a video link" aria-label="Paste a video link" value={link}
          onChange={event => setLink(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setLinking(false) }} />
        <button type="submit" className="button primary small" disabled={!isVideoLink(link)}>Open</button>
        {link.trim() && !isVideoLink(link) && <p role="status">Paste a valid HTTPS video link.</p>}
      </form>}
      {status && <p className="projects-status" role="status"><LoaderCircle size={14} className="spin" /> {status}</p>}

      {items.length === 0
        ? <div className="projects-empty">
          <div className="import-graphic" aria-hidden="true"><div /><div /><span><Film size={31} strokeWidth={1.5} /></span></div>
          <h2>Nothing here yet</h2>
          <p>What you start above shows up here.</p>
        </div>
        : <>
          <div className="projects-list-head">
            <h2>Your work</h2>
            {kinds.length > 1 && <div className="home-tabs" role="tablist" aria-label="Filter by kind">
              <button type="button" role="tab" aria-selected={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>All</button>
              {kinds.map(kind => <button key={kind} type="button" role="tab" aria-selected={filter === kind}
                className={filter === kind ? 'on' : ''} onClick={() => setFilter(kind)}>{KIND_LABEL[kind]}</button>)}
            </div>}
          </div>
          <ul className="project-grid">
            {shown.map(item => item.kind === 'short'
              ? <WorkCard key={`short-${item.id}`} item={item} disabled={busy} onMenu={showMenu} onOpen={() => onOpen(item.id)}
                onRename={name => onRename(item.id, name)} onDuplicate={() => onDuplicate(item.id)} onDelete={() => onDelete(item.id)} />
              : item.kind === 'folder'
                ? <WorkCard key={`folder-${item.id}`} item={item} disabled={busy} onMenu={showMenu} onOpen={() => onOpenFolder(item.id)} />
                : <WorkCard key={`edit-${item.id}`} item={item} disabled={busy} onMenu={showMenu} onOpen={() => onOpenEdit(item.id)} onDelete={() => onDeleteEdit(item.id)} />)}
          </ul>
        </>}
    </div>
  </section>
}
