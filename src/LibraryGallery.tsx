import { Choice } from './ui/controls'
import { useEffect, useMemo, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Ellipsis, Film, LoaderCircle, Maximize2, Minimize2, Search, Square, X } from 'lucide-react'
import { joinPath, longDuration, needsTranscript, transcribedCount, matchesVideo } from './library'
import type { Library, LibraryVideo } from './library'
import type { TranscribeJob } from './FolderProject'

// Thumbnails are made once per video and kept while the app is open.
const thumbnails = new Map<string, string>()

function Thumbnail({ root, video }: { root: string; video: LibraryVideo }) {
  const [image, setImage] = useState(thumbnails.get(video.uuid) ?? '')
  const holder = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (image || !holder.current) return
    let canceled = false
    const watcher = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      watcher.disconnect()
      void invoke<string[]>('clip_thumbnails', { path: joinPath(root, video.relPath), starts: [Math.min(video.duration * 0.12, Math.max(0, video.duration - 0.1))] })
        .then(([frame]) => { if (frame && !canceled) { thumbnails.set(video.uuid, frame); setImage(frame) } }, () => {})
    }, { rootMargin: '200px' })
    watcher.observe(holder.current)
    return () => { canceled = true; watcher.disconnect() }
  }, [image, root, video])
  return <span className="library-thumb" ref={holder}>
    {image ? <img src={image} alt="" /> : <Film size={22} aria-hidden="true" />}
    <small>{longDuration(video.duration)}</small>
  </span>
}

/** Every video in a library. Opening one loads it in the editor like any other video. */
export function LibraryGallery({ library, busy, notice, job, onTranscribe, onStopTranscribe, activeId, filter, onFilter, expanded, onExpand, onRename, onRemoveVideo, onBack, onOpenVideo, onCheckNew, onUndo, onRemove }: {
  library: Library
  busy: boolean
  notice?: string
  job: TranscribeJob | null
  onTranscribe: () => void
  onStopTranscribe: () => void
  onBack: () => void
  onOpenVideo: (video: LibraryVideo) => void
  activeId: string | null
  expanded: boolean
  filter: string
  onFilter: (filter: string) => void
  onExpand?: () => void
  onRename: (name: string) => void
  onRemoveVideo: (video: LibraryVideo) => void
  onCheckNew: () => void
  onUndo: () => void
  onRemove: () => void
}) {
  const [editing, setEditing] = useState(false)
  const videos = useMemo(() => {
    const term = filter.trim().toLowerCase()
    return term ? library.videos.filter(video => matchesVideo(video, term)) : library.videos
  }, [library.videos, filter])

  const waiting = needsTranscript(library.videos)
  const listened = transcribedCount(library.videos)
  const locked = busy || Boolean(job)
  const chip = (video: LibraryVideo) => {
    if (job?.uuid === video.uuid) return <span className="library-chip active"><LoaderCircle size={11} className="spin" /> {job.stage}</span>
    if (video.transcript === 'done') return <span className="library-chip ok">100%</span>
    if (video.transcript === 'nospeech') return <span className="library-chip warn">No speech</span>
    if (video.transcript === 'failed') return <span className="library-chip bad">Retry needed</span>
    return job ? <span className="library-chip">Queued · 0%</span> : null
  }

  return <section className="video-browser" aria-label={library.name}>
      <header className="video-heading">
        {editing ? <form onSubmit={event => {
          event.preventDefault()
          onRename(String(new FormData(event.currentTarget).get('name')))
          setEditing(false)
        }}>
          <input name="name" aria-label="Folder project name" defaultValue={library.name} maxLength={80} autoFocus required
            onKeyDown={event => { if (event.key === 'Escape') setEditing(false) }} />
          <button className="link-button">Save</button>
        </form> : expanded || !onExpand ? <strong title={library.root}>{library.name}</strong> :
          <Choice inline label={`Current video in ${library.name}`} title={library.name} value={activeId ?? ''} disabled={busy}
            options={[...(library.videos.some(video => video.uuid === activeId) ? [] : [{ value: '', label: 'Choose video' }]),
              ...library.videos.map(video => ({ value: video.uuid, label: `${video.originalName} · ${video.uuid.slice(0, 8)}` }))]}
            onChange={value => {
              const selected = library.videos.find(video => video.uuid === value)
              if (selected) onOpenVideo(selected)
            }} />}
        <details onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false }}>
          <summary aria-label="Folder actions"><Ellipsis size={18} /></summary>
          <div onClick={event => { if (event.target instanceof HTMLButtonElement) event.currentTarget.closest('details')!.open = false }}>
            <button disabled={locked} onClick={onCheckNew}>Check for new videos</button>
            <button disabled={busy} onClick={() => setEditing(true)}>Rename project</button>
            {library.renameLog.length > 0 && <button disabled={locked} onClick={onUndo}>Undo file renames</button>}
            <button disabled={locked} onClick={onRemove}>Remove project</button>
            <button disabled={busy} onClick={onBack}>All projects</button>
          </div>
        </details>
      </header>
      {notice && <p role="status" className="library-error">{notice}</p>}
      <label className="library-filter"><Search size={14} aria-hidden="true" />
        <input value={filter} onChange={event => onFilter(event.target.value)} placeholder="Filter videos" aria-label="Filter videos" /></label>
      {videos.length === 0
        ? <p className="library-empty">{library.videos.length ? 'No video matches that.' : 'This library has no videos yet.'}</p>
        : <ul className="library-grid">{videos.map(video => <li key={video.uuid} className="library-card" data-active={video.uuid === activeId}>
          <button type="button" disabled={busy} onClick={() => onOpenVideo(video)} aria-current={video.uuid === activeId} title={video.relPath}>
            <Thumbnail root={library.root} video={video} />
            <span className="library-card-text">
              <strong>{video.originalName}</strong>
              <small className="mono">{video.uuid.slice(0, 8)}</small>
              {chip(video)}
              {video.shots?.length ? <span className="library-chip shots">{video.shots.length} {video.shots.length === 1 ? 'clip' : 'clips'} ready</span> : null}
            </span>
          </button>
          {video.uuid !== activeId && <button className="remove-video" aria-label={`Remove ${video.originalName} from project`} title="Remove from project" disabled={locked} onClick={() => onRemoveVideo(video)}><X size={13} /></button>}
        </li>)}</ul>}
      <footer className="video-footer">
        <div>
          <span title={library.videos.find(video => video.uuid === job?.uuid)?.originalName}>
            {listened}/{library.videos.length} {job ? `· ${job.stage}` : 'processed'}
          </span>
          {job ? <button className="link-button" disabled={job.stopping} onClick={onStopTranscribe}>
            <Square size={11} /> {job.stopping ? 'Stopping…' : 'Stop'}
          </button> : waiting.length > 0 && <button className="link-button" disabled={busy} onClick={onTranscribe}>Resume</button>}
        </div>
        {onExpand && <button className="button outline small" onClick={onExpand}>
          {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />} {expanded ? 'Back to editor' : 'View all videos'}
        </button>}
      </footer>
  </section>
}
