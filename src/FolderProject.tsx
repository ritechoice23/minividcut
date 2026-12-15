import { useCallback, useEffect, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { LoaderCircle as LoaderIcon } from 'lucide-react'
import {
  afterUndo, joinPath, metaOf, needsTranscript, parseLibrary, readLibraries, removeLibrary, undoPairs, upsertLibrary,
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

/**
 * A project made from a whole folder of videos: choosing the folder, then the
 * gallery of its videos. It covers the screen until `onClose` is called.
 */
export function FolderProject({ target, busy, onOpenVideo, onOpenAiSettings, onClose }: {
  target: FolderTarget
  busy: boolean
  /** Resolves true once the video is open, so waiting shots are handed over exactly once. */
  onOpenVideo: (path: string, folderId: string, video: LibraryVideo) => Promise<boolean>
  onOpenAiSettings: () => void
  /** Called when the person leaves the folder, or cancels before it exists. */
  onClose: () => void
}) {
  const [current, setCurrent] = useState<Library | null>(null)
  const [wizard, setWizard] = useState<'new' | 'check' | null>(target.kind === 'new' ? 'new' : null)
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState('')
  const [job, setJob] = useState<TranscribeJob | null>(null)
  const [finding, setFinding] = useState(false)
  const latest = useRef<Library | null>(null)
  const stopping = useRef(false)
  useEffect(() => { latest.current = current }, [current])

  const save = useCallback(async (library: Library, pairs: RenamePair[] = []) => {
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
  }, [])

  useEffect(() => {
    if (target.kind !== 'open') return
    let canceled = false
    void invoke<string | null>('library_load', { id: target.id }).then(raw => {
      if (canceled) return
      const library = parseLibrary(raw)
      if (library) setCurrent(library)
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
        progress.onmessage = update => setJob(state => state && { ...state, stage: stageText(update), fraction: 'fraction' in update ? update.fraction : state.fraction })
        let result: TranscriptState
        try {
          const cues = await invoke<unknown[]>('generate_captions', {
            request: { path: joinPath(library.root, video.relPath), range: { start: 0, end: video.duration }, duration: video.duration, allowDownload: !model.installed },
            progress,
          })
          result = cues.length ? 'done' : 'nospeech'
        } catch (error) {
          if (stopping.current) break
          const text = message(error)
          result = text === 'This video has no audio track to caption.' ? 'nospeech' : 'failed'
          if (result === 'failed') setNotice(`${video.originalName}: ${text}`)
        }
        const base = latest.current ?? library
        await save({ ...base, videos: withTranscript(base.videos, video.uuid, result) })
        setJob(state => state && { ...state, done: state.done + 1 })
      }
    } catch (error) {
      setNotice(message(error))
    } finally {
      setJob(null)
    }
  }

  const addShots = async (picks: Pick[]) => {
    let base = latest.current
    if (!base) return
    for (const pick of picks) base = { ...base, videos: withShots(base.videos, pick.uuid, [pick.shot]) }
    await save(base)
  }

  const openVideo = async (video: LibraryVideo) => {
    const library = latest.current
    if (!library) return
    const opened = await onOpenVideo(joinPath(library.root, video.relPath), library.id, video)
    if (!opened || !video.shots?.length) return
    const base = latest.current ?? library
    await save({ ...base, videos: withoutShots(base.videos, video.uuid) }).catch(() => {})
  }

  const stopTranscribing = () => {
    stopping.current = true
    setJob(state => state && { ...state, stopping: true })
    void invoke('cancel_captions').catch(() => {})
  }

  // Leaving the folder stops the listening.
  useEffect(() => () => {
    if (!stopping.current) { stopping.current = true; void invoke('cancel_captions').catch(() => {}) }
  }, [])

  const finishWizard = async (library: Library, pairs: RenamePair[]) => {
    await save(library, pairs)
    setWizard(null)
  }

  const undoRenames = async () => {
    if (!current || working) return
    if (!await confirm(`Put the original file names back for ${current.renameLog.length} ${current.renameLog.length === 1 ? 'video' : 'videos'}? The project will keep its IDs in its own index instead.`, {
      title: 'Undo renames', okLabel: 'Undo renames',
    })) return
    setWorking(true)
    try {
      await save({ ...current, mode: 'indexed', videos: afterUndo(current.videos, current.renameLog), renameLog: [], updatedAt: Date.now() }, undoPairs(current.renameLog))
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
      await invoke('library_delete', { id: current.id })
      writeLibraries(localStorage, removeLibrary(readLibraries(localStorage), current.id))
      onClose()
    } catch (error) {
      setNotice(message(error))
      setWorking(false)
    }
  }

  return <>
    {current
      ? <LibraryGallery library={current} busy={busy || working || Boolean(job)} notice={notice} job={job}
        onTranscribe={() => void transcribeAll()} onStopTranscribe={stopTranscribing}
        onBack={onClose} onOpenVideo={video => void openVideo(video).catch(error => setNotice(message(error)))} onFind={() => setFinding(true)}
        onCheckNew={() => setWizard('check')} onUndo={() => void undoRenames()} onRemove={() => void removeCurrent()} />
      : <section className="projects-home" aria-label="Folder project">
        <div className="projects-inner">
          {notice
            ? <><p className="projects-status" role="status">{notice}</p><button type="button" className="button outline" onClick={onClose}>Back to projects</button></>
            : target.kind === 'open' && <p className="projects-status" role="status"><LoaderIcon size={14} className="spin" /> Opening folder…</p>}
        </div>
      </section>}
    {finding && current && <LibraryFinder library={current} onClose={() => setFinding(false)} onAdd={addShots} onOpenAiSettings={onOpenAiSettings} />}
    {wizard && <LibraryWizard existing={wizard === 'check' ? current : null}
      onClose={() => { setWizard(null); if (!current) onClose() }} onDone={finishWizard} />}
  </>
}
