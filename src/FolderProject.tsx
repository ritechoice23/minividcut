import { createPortal } from 'react-dom'
import type { CaptionCue } from './captions'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { LoaderCircle as LoaderIcon } from 'lucide-react'
import {
  afterUndo, cleanLibraryName, joinPath, metaOf, needsTranscript, parseLibrary, readLibraries, removeLibrary, undoPairs, upsertLibrary,
  withShots, withTranscript, withoutShots, writeLibraries,
} from './library'
import type { Library, LibraryVideo, RenamePair, TranscriptState } from './library'
import type { CaptionProgress } from './CaptionEditor'
import { LibraryGallery } from './LibraryGallery'
import { LibraryFinder } from './LibraryFinder'
import type { Pick } from './folder-shots'
import { LibraryWizard } from './LibraryWizard'

export type FolderTarget = { kind: 'new' } | { kind: 'open'; id: string }

/** What the video being listened to is doing, for the progress line. */
export type TranscribeJob = { total: number; done: number; uuid: string | null; stage: string; fraction: number; stopping: boolean }

function stageText(update: CaptionProgress) {
  if (update.stage === 'downloading') return `Downloading speech model ${Math.round(update.fraction * 100)}%`
  if (update.stage === 'loading') return 'Loading speech model…'
  if (update.stage === 'transcribing') return `Listening ${Math.round(update.fraction * 100)}%`
  return 'Preparing…'
}

const message = (error: unknown) => typeof error === 'string' ? error : error instanceof Error ? error.message : 'Something went wrong.'

export function FolderProject({ target, busy, dock, activeId, results, search, onSearchDone, onCount, confirmLocal, onShowVideos, onPlay, onOpenVideo,
  withSpeech, onStop, onTranscript, onOpenAiSettings, onClose, onActiveShots, onBeforeRename }: {
  target: FolderTarget
  busy: boolean
  dock: HTMLDivElement | null
  activeId: string | null
  results: HTMLDivElement | null
  search: { request: string; limit: number; total: number } | null
  onSearchDone: () => void
  onCount: (count: number) => void
  confirmLocal: () => Promise<boolean>
  onShowVideos: () => void
  onPlay: () => void
  withSpeech: <T>(owner: string, run: () => Promise<T>) => Promise<T>
  onStop: () => void
  onTranscript: (id: string, cues: CaptionCue[]) => void
  onOpenVideo: (path: string, video: LibraryVideo, play: boolean) => Promise<boolean>
  onActiveShots: (video: LibraryVideo) => void
  onBeforeRename: () => Promise<void>
  onOpenAiSettings: () => void
  /** Called when the person leaves the folder, or cancels before it exists. */
  onClose: () => void
}) {
  const [current, setCurrent] = useState<Library | null>(null)
  useEffect(() => { onCount(current?.videos.length ?? 0) }, [current?.videos.length, onCount])
  const [wizard, setWizard] = useState<'new' | 'check' | null>(target.kind === 'new' ? 'new' : null)
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState('')
  const [job, setJob] = useState<TranscribeJob | null>(null)
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    if (!expanded) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !wizard) setExpanded(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [expanded, wizard])
  const [opening, setOpening] = useState(false)
  const initialized = useRef(false)
  const writes = useRef(Promise.resolve())
  const latest = useRef<Library | null>(null)
  const stopping = useRef(false)

  // Resolve each update against the last successful write, including fast cached transcripts.
  const save = useCallback((change: Library | ((previous: Library) => Library), pairs: RenamePair[] = []) => {
    const write = writes.current.then(async () => {
      const library = typeof change === 'function' ? change(latest.current!) : change
      const previous = readLibraries(localStorage)
      if (!writeLibraries(localStorage, upsertLibrary(previous, metaOf(library)))) {
        throw new Error('Could not save the project list. Free some storage and try again.')
      }
      try {
        await invoke('library_save', { id: library.id, json: JSON.stringify(library), root: library.root, pairs })
      } catch (error) {
        if (!message(error).includes('Recovery required')) writeLibraries(localStorage, previous)
        throw error
      }
      // Quick results (saved transcripts) can arrive before React re-renders, so don't wait for it.
      latest.current = library
      setCurrent(library)
    })
    writes.current = write.catch(() => {})
    return write
  }, [])

  useEffect(() => {
    if (target.kind !== 'open') return
    let canceled = false
    void invoke<string | null>('library_load', { id: target.id }).then(raw => {
      if (canceled) return
      const library = parseLibrary(raw)
      if (library) { latest.current = library; setCurrent(library) }
      else { setNotice('This folder’s saved index could not be found.') }
    }, error => { if (!canceled) setNotice(message(error)) })
    return () => { canceled = true }
  }, [target])

  const transcribeAll = async () => {
    const library = latest.current
    const queue = library ? needsTranscript(library.videos) : []
    if (!library || !queue.length || job) return
    stopping.current = false
    setNotice('')
    setJob({ total: queue.length, done: 0, uuid: queue[0].uuid, stage: 'Preparing…', fraction: 0, stopping: false })
    try {
      const model = await invoke<{ installed: boolean }>('caption_model')
      for (const video of queue) {
        if (stopping.current) break
        setJob(state => state && { ...state, uuid: video.uuid, stage: 'Preparing…', fraction: 0 })
        const progress = new Channel<CaptionProgress>()
        progress.onmessage = update => setJob(state => state?.uuid === video.uuid ? { ...state, stage: stageText(update), fraction: 'fraction' in update ? update.fraction : state.fraction } : state)
        let result: TranscriptState
        try {
          const cues = await withSpeech('folder', () => stopping.current ? Promise.resolve(null) : invoke<CaptionCue[]>('generate_captions', {
            request: { path: joinPath(library.root, video.relPath), range: { start: 0, end: video.duration }, duration: video.duration, allowDownload: !model.installed },
            progress,
          }))
          if (!cues) break
          result = cues.length ? 'done' : 'nospeech'
        } catch (error) {
          if (stopping.current) break
          const text = message(error)
          result = text === 'This video has no audio track to caption.' ? 'nospeech' : 'failed'
          if (result === 'failed') setNotice(`${video.originalName}: ${text}`)
        }
        await save(base => ({ ...base, videos: withTranscript(base.videos, video.uuid, result) }))
        setJob(state => state && { ...state, done: state.done + 1 })
      }
    } catch (error) {
      setNotice(message(error))
    } finally {
      setJob(null)
    }
  }

  const addShots = async (picks: Pick[]) => {
    if (busy || working || opening) throw new Error('Wait for the current video operation to finish.')
    if (picks.some(pick => !latest.current?.videos.some(video => video.uuid === pick.uuid))) {
      throw new Error('The folder changed. Search again to refresh the results.')
    }
    await save(base => {
      let videos = base.videos
      for (const pick of picks) videos = withShots(videos, pick.uuid, [pick.shot])
      return { ...base, videos }
    })
    const active = latest.current?.videos.find(video => video.uuid === activeId)
    if (active?.shots?.length) {
      onActiveShots(active)
      await clearShots(active.uuid)
    }
  }

  const clearShots = (id: string) => save(base => ({ ...base, videos: withoutShots(base.videos, id) }))

  const openVideo = async (video: LibraryVideo, play = true) => {
    const library = latest.current
    if (!library || opening) return
    setExpanded(false)
    if (activeId === video.uuid && dock) { onPlay(); return }
    setOpening(true)
    try {
      const opened = await onOpenVideo(joinPath(library.root, video.relPath), video, play)
      if (!opened) setNotice('Could not open this video. Check the file and try again.')
      else if (video.shots?.length) await clearShots(video.uuid)
    } catch (error) {
      setNotice(message(error))
    } finally {
      setOpening(false)
    }
  }

  useEffect(() => {
    if (!current || initialized.current) return
    initialized.current = true
    if (current.videos.length) void openVideo(current.videos[0], false)
    void transcribeAll()
  }, [current])

  const selected = current?.videos.find(video => video.uuid === activeId)
  const selectedPath = selected && current ? joinPath(current.root, selected.relPath) : ''
  useEffect(() => {
    if (!selected || selected.transcript !== 'done') return
    let canceled = false
    void invoke<CaptionCue[]>('folder_transcript', { path: selectedPath, duration: selected.duration })
      .then(cues => { if (!canceled) onTranscript(selected.uuid, cues) })
      .catch(error => {
        if (canceled) return
        setNotice(message(error))
        void save(base => ({ ...base, videos: withTranscript(base.videos, selected.uuid, 'failed') }))
          .catch(error => setNotice(message(error)))
      })
    return () => { canceled = true }
  }, [selected, selectedPath, onTranscript, save])

  const stopTranscribing = () => {
    stopping.current = true
    setJob(state => state && { ...state, stopping: true })
    onStop()
  }

  // Leaving the folder stops the listening.
  useEffect(() => () => {
    stopping.current = true
    onStop()
  }, [])

  const finishWizard = async (library: Library, pairs: RenamePair[]) => {
    await save(library, pairs)
    setWizard(null)
    if (current) void transcribeAll()
  }

  const undoRenames = async () => {
    if (!current || working) return
    if (!await confirm(`Put the original file names back for ${current.renameLog.length} ${current.renameLog.length === 1 ? 'video' : 'videos'}? The project will keep its IDs in its own index instead.`, {
      title: 'Undo renames', okLabel: 'Undo renames',
    })) return
    setWorking(true)
    try {
      await onBeforeRename()
      const videos = afterUndo(current.videos, current.renameLog).map(video => ({ ...video, transcript: undefined }))
      await save({ ...current, mode: 'indexed', videos, renameLog: [], updatedAt: Date.now() }, undoPairs(current.renameLog))
      const restored = videos.find(video => video.uuid === activeId)
      if (restored) await onOpenVideo(joinPath(current.root, restored.relPath), restored, false)
      void transcribeAll()
      setNotice('Original file names restored.')
    } catch (error) {
      setNotice(message(error))
    } finally {
      setWorking(false)
    }
  }

  const removeCurrent = async () => {
    if (!current || working) return
    if (!await confirm(`Remove “${current.name}” from MiniVidCut? Your videos and their names are not touched.`, {
      title: 'Remove project', kind: 'warning', okLabel: 'Remove',
    })) return
    setWorking(true)
    try {
      await writes.current
      await invoke('library_delete', { id: current.id })
      writeLibraries(localStorage, removeLibrary(readLibraries(localStorage), current.id))
      onClose()
    } catch (error) {
      setNotice(message(error))
      setWorking(false)
    }
  }

  const rename = async (value: string) => {
    const name = cleanLibraryName(value)
    if (name) await save(base => ({ ...base, name, updatedAt: Date.now() }))
  }

  const removeVideo = async (video: LibraryVideo) => {
    if (!await confirm(`Remove “${video.originalName}” from this project? The file stays on disk.`, { title: 'Remove video', okLabel: 'Remove' })) return
    await save(base => ({ ...base, videos: base.videos.filter(item => item.uuid !== video.uuid), updatedAt: Date.now() }))
  }

  const gallery = current && <LibraryGallery library={current} busy={busy || working || opening} notice={notice} job={job}
    activeId={activeId} filter={filter} onFilter={setFilter} expanded={expanded} onExpand={dock ? () => setExpanded(!expanded) : undefined}
    onTranscribe={() => void transcribeAll()} onStopTranscribe={stopTranscribing}
    onBack={onClose} onOpenVideo={video => void openVideo(video)}
    onRename={name => void rename(name).catch(error => setNotice(message(error)))}
    onRemoveVideo={video => void removeVideo(video).catch(error => setNotice(message(error)))}
    onCheckNew={() => setWizard('check')} onUndo={() => void undoRenames()} onRemove={() => void removeCurrent()} />

  return <>
    {current && dock ? createPortal(<>
      <div id="videos-panel" hidden={expanded} className="folder-browser">{!expanded && gallery}</div>
    </>, dock) : current ? <div className="projects-home">{gallery}</div>
      : <section className="projects-home" aria-label="Folder project">
        <div className="projects-inner">
          {notice
            ? <><p className="projects-status" role="status">{notice}</p><button type="button" className="button outline" onClick={onClose}>Back to projects</button></>
            : target.kind === 'open' && <p className="projects-status" role="status"><LoaderIcon size={14} className="spin" /> Opening folder…</p>}
        </div>
      </section>}
    {current && results && createPortal(
      <LibraryFinder library={current} transcribing={Boolean(job)} searchRequest={search}
        confirmLocal={confirmLocal} onSearchDone={onSearchDone} onClose={onShowVideos} onAdd={addShots} onOpenAiSettings={onOpenAiSettings} />, results)}
    {expanded && dock && <div className="library-scrim"><div className="library-dialog expanded-videos">{gallery}</div></div>}
    {wizard && <LibraryWizard existing={wizard === 'check' ? current : null}
      onClose={() => { setWizard(null); if (!current) onClose() }} onDone={finishWizard} />}
  </>
}
