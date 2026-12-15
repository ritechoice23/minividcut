import { useEffect, useMemo, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowLeft, AudioLines, Film, FolderSearch, LoaderCircle, Search, Sparkles, Square, Trash2, Undo2 } from 'lucide-react'
import { joinPath, longDuration, needsTranscript, totalBytes, totalDuration, formatBytes, transcribedCount, waitingShots } from './library'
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
export function LibraryGallery({ library, busy, notice, job, onTranscribe, onStopTranscribe, onFind, onBack, onOpenVideo, onCheckNew, onUndo, onRemove }: {
  library: Library
  busy: boolean
  notice?: string
  job: TranscribeJob | null
  onTranscribe: () => void
  onStopTranscribe: () => void
  onBack: () => void
  onOpenVideo: (video: LibraryVideo) => void
  onFind: () => void
  onCheckNew: () => void
  onUndo: () => void
  onRemove: () => void
}) {
  const [filter, setFilter] = useState('')
  const videos = useMemo(() => {
    const term = filter.trim().toLowerCase()
    return term ? library.videos.filter(video => video.originalName.toLowerCase().includes(term)) : library.videos
  }, [library.videos, filter])

  const waiting = needsTranscript(library.videos)
  const listened = transcribedCount(library.videos)
  const percent = job ? Math.round(((job.done + job.fraction) / Math.max(1, job.total)) * 100) : 0
  const chip = (video: LibraryVideo) => {
    if (job?.uuid === video.uuid) return <span className="library-chip active"><LoaderCircle size={11} className="spin" /> {job.stage}</span>
    if (video.transcript === 'done') return <span className="library-chip ok">Transcribed</span>
    if (video.transcript === 'nospeech') return <span className="library-chip warn">No speech</span>
    if (video.transcript === 'failed') return <span className="library-chip bad">Failed. Will retry</span>
    return job ? <span className="library-chip">Queued</span> : null
  }

  return <section className="projects-home" aria-label={library.name}>
    <div className="projects-inner">
      <header className="projects-head">
        <div>
          <button type="button" className="link-button library-back" onClick={onBack}><ArrowLeft size={14} /> Projects</button>
          <h1>{library.name}</h1>
          <p>{listened} of {library.videos.length} transcribed · {longDuration(totalDuration(library.videos))} · {formatBytes(totalBytes(library.videos))}</p>
          <p className="library-path mono" title={library.root}>{library.root}</p>
        </div>
        <div className="projects-actions">
          {job
            ? <button type="button" className="button outline" disabled={job.stopping} onClick={onStopTranscribe}><Square size={14} /> {job.stopping ? 'Stopping…' : 'Stop transcribing'}</button>
            : <button type="button" className="button primary" disabled={busy || waiting.length === 0} onClick={onTranscribe}><AudioLines size={15} /> {waiting.length === 0 ? 'All transcribed' : `Transcribe ${waiting.length} ${waiting.length === 1 ? 'video' : 'videos'}`}</button>}
          <button type="button" className="button outline" disabled={busy || listened === 0} onClick={onFind}><Sparkles size={15} /> Find shots</button>
          <button type="button" className="button outline" disabled={busy} onClick={onCheckNew}><FolderSearch size={15} /> Check for new videos</button>
          {library.renameLog.length > 0 && <button type="button" className="button outline" disabled={busy} onClick={onUndo}><Undo2 size={15} /> Undo renames</button>}
          <button type="button" className="button outline" disabled={busy} onClick={onRemove}><Trash2 size={15} /> Remove</button>
        </div>
      </header>
      {notice && <p className="projects-status" role="status">{notice}</p>}
      {job && <div className="library-progress" role="status">
        <strong>Transcribing</strong>
        <div className="library-bar"><i style={{ width: `${percent}%` }} /></div>
        <span className="mono">{Math.min(job.done + 1, job.total)} of {job.total}</span>
      </div>}
      <label className="library-filter"><Search size={14} aria-hidden="true" />
        <input value={filter} onChange={event => setFilter(event.target.value)} placeholder="Filter videos" aria-label="Filter videos" /></label>
      {videos.length === 0
        ? <p className="library-empty">{library.videos.length ? 'No video matches that.' : 'This library has no videos yet.'}</p>
        : <ul className="library-grid">{videos.map(video => <li key={video.uuid} className="library-card">
          <button type="button" disabled={busy} onClick={() => onOpenVideo(video)} title={`Open ${video.originalName}`}>
            <Thumbnail root={library.root} video={video} />
            <span className="library-card-text">
              <strong>{video.originalName}</strong>
              <small className="mono">{video.uuid.slice(0, 8)} · {video.width}×{video.height}</small>
              {chip(video)}
              {video.shots?.length ? <span className="library-chip shots">{video.shots.length} {video.shots.length === 1 ? 'shot' : 'shots'} ready</span> : null}
            </span>
          </button>
        </li>)}</ul>}
      <p className="projects-foot">Removing this project, or undoing renames, never deletes your videos.</p>
    </div>
  </section>
}
