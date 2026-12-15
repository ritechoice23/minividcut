import { useEffect, useMemo, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { LoaderCircle } from 'lucide-react'
import {
  appliedVideos, baseName, cleanLibraryName, formatBytes, longDuration, newLibraryId, planLibrary, plannedRenames,
  totalBytes, totalDuration,
} from './library'
import type { Library, RenamePair, ScanResult } from './library'

const message = (error: unknown) => typeof error === 'string' ? error : error instanceof Error ? error.message : 'Something went wrong.'
const PREVIEW_ROWS = 8

/**
 * Adding a folder, or checking an existing library for new videos. Nothing on
 * disk changes until the final button is pressed.
 */
export function LibraryWizard({ existing, onClose, onDone }: {
  /** Set when checking a library that already exists; its folder and mode are kept. */
  existing: Library | null
  onClose: () => void
  onDone: (library: Library, pairs: RenamePair[]) => Promise<void>
}) {
  const [folder, setFolder] = useState(existing?.root ?? '')
  const [scan, setScan] = useState<ScanResult | null>(null)
  const [mode, setMode] = useState<Library['mode']>(existing?.mode ?? 'renamed')
  const [name, setName] = useState(existing?.name ?? '')
  const [working, setWorking] = useState<'scanning' | 'applying' | null>(null)
  const [error, setError] = useState('')
  const pool = useRef<string[]>([])
  const dialogOpen = useRef(false)
  const started = useRef(false)

  const runScan = async (root: string) => {
    setWorking('scanning')
    setError('')
    setScan(null)
    try {
      setScan(await invoke<ScanResult>('library_scan', { root }))
    } catch (failure) {
      setError(message(failure))
    } finally {
      setWorking(null)
    }
  }

  // A new folder opens the folder picker straight away; checking an existing one rescans it.
  useEffect(() => {
    if (started.current) return
    started.current = true
    if (existing) void runScan(existing.root)
    else void chooseFolder()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && !working) onClose() }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [working, onClose])

  const chooseFolder = async () => {
    if (dialogOpen.current || working) return
    dialogOpen.current = true
    try {
      const picked = await open({ directory: true, title: 'Choose a folder of videos' })
      if (typeof picked === 'string') {
        setFolder(picked)
        setName(cleanLibraryName(baseName(picked)) || 'Folder')
        await runScan(picked)
      } else if (!folder) {
        onClose()
      }
    } catch (failure) {
      setError(message(failure))
      if (!folder) onClose()
    } finally {
      dialogOpen.current = false
    }
  }

  // IDs stay the same while the rename option is switched back and forth.
  const plan = useMemo(() => {
    if (!scan) return null
    let next = 0
    return planLibrary(existing?.videos ?? [], scan.videos, mode, () => (pool.current[next++] ??= crypto.randomUUID()))
  }, [scan, mode, existing])

  const renames = plan ? plannedRenames(plan) : []
  const fresh = plan?.fresh.length ?? 0
  const all = plan ? appliedVideos(plan) : []

  const apply = async () => {
    if (!plan || working) return
    setWorking('applying')
    setError('')
    try {
      const now = Date.now()
      const log: RenamePair[] = [...(existing?.renameLog ?? []), ...renames]
      await onDone({
        id: existing?.id ?? newLibraryId(),
        name: existing?.name ?? (cleanLibraryName(name) || 'Folder'),
        root: folder, mode, createdAt: existing?.createdAt ?? now, updatedAt: now,
        videos: all, renameLog: log,
      }, renames)
    } catch (failure) {
      setError(message(failure))
      setWorking(null)
    }
  }

  const rows = plan?.fresh.slice(0, PREVIEW_ROWS) ?? []
  const changed = existing && (all.length !== existing.videos.length || all.some((video, index) => {
    const previous = existing.videos[index]
    return video.uuid !== previous.uuid || video.modified !== previous.modified || video.bytes !== previous.bytes
  }))
  const canApply = Boolean(plan) && !working && (existing ? fresh > 0 || changed : all.length > 0)

  return <div className="library-scrim" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !working) onClose() }}>
    <div className="library-dialog" role="dialog" aria-modal="true" aria-labelledby="library-dialog-title">
      <>
        <header>
          <h2 id="library-dialog-title">{existing ? `Check “${existing.name}” for new videos` : 'New project from a folder'}</h2>
          <span>{baseName(folder)}</span>
        </header>
        {working === 'scanning' && <p className="library-status" role="status"><LoaderCircle size={15} className="spin" /> Reading your videos…</p>}
        {plan && scan && <div className="library-review">
          <div className="library-main">
            <dl className="library-stats">
              <div><dt>{all.length}</dt><dd>{all.length === 1 ? 'video' : 'videos'}</dd></div>
              <div><dt>{longDuration(totalDuration(all))}</dt><dd>total length</dd></div>
              <div><dt>{formatBytes(totalBytes(all))}</dt><dd>on disk</dd></div>
              <div><dt>{scan.skipped.length}</dt><dd>unreadable</dd></div>
            </dl>
            {existing && <p className="library-lede">{fresh === 0 ? 'No new files. Update to refresh the index if any files changed.' : `${fresh} new ${fresh === 1 ? 'video' : 'videos'} found.`}</p>}
            {fresh > 0 && <table className="library-table">
              <thead><tr><th>{mode === 'renamed' ? 'Original name' : 'File'}</th><th>Length</th>{mode === 'renamed' && <th>Becomes</th>}</tr></thead>
              <tbody>{rows.map(({ video, rename }) => <tr key={video.uuid}>
                <td>{video.originalName}</td><td className="mono">{longDuration(video.duration)}</td>
                {mode === 'renamed' && <td className="mono dim" title={rename?.to.split('/').pop()}>{rename?.to.split('/').pop()}</td>}
              </tr>)}</tbody>
              {fresh > rows.length && <tfoot><tr><td colSpan={3}>+ {fresh - rows.length} more</td></tr></tfoot>}
            </table>}
            {scan.skipped.length > 0 && <details className="library-skipped"><summary>{scan.skipped.length} {scan.skipped.length === 1 ? 'file' : 'files'} could not be read</summary>
              <ul>{scan.skipped.slice(0, 20).map(item => <li key={item.relPath}><span className="mono">{item.relPath}</span><small>{item.reason}</small></li>)}</ul></details>}
          </div>
          <aside className="library-side">
            {!existing && <label className="library-field"><span>Project name</span>
              <input value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder="Project name" /></label>}
            <fieldset disabled={Boolean(existing)}>
              <legend>Give every video an ID</legend>
              <label className={mode === 'renamed' ? 'library-option selected' : 'library-option'}>
                <input type="radio" name="library-mode" checked={mode === 'renamed'} onChange={() => setMode('renamed')} />
                <span><strong>Rename the files</strong><small>Adds the ID to each file name, like <span className="mono">Interview-3f2b…mp4</span>. Every rename is logged and can be undone.</small></span>
              </label>
              <label className={mode === 'indexed' ? 'library-option selected' : 'library-option'}>
                <input type="radio" name="library-mode" checked={mode === 'indexed'} onChange={() => setMode('indexed')} />
                <span><strong>Leave my files alone</strong><small>File names stay as they are. The IDs are kept by MiniVidCut only.</small></span>
              </label>
            </fieldset>
          </aside>
        </div>}
        {error && <p className="library-error" role="alert">{error}</p>}
        <footer>
          {!existing && <button type="button" className="button outline" disabled={Boolean(working)} onClick={() => void chooseFolder()}>Choose another folder</button>}
          <button type="button" className="button outline" disabled={working === 'applying'} onClick={onClose}>Cancel</button>
          <button type="button" className="button primary" disabled={!canApply} onClick={() => void apply()}>
            {working === 'applying' && <LoaderCircle size={15} className="spin" />}
            {existing ? (fresh ? 'Add new videos' : 'Update') : mode === 'renamed' ? `Rename and add ${all.length} ${all.length === 1 ? 'video' : 'videos'}` : `Add ${all.length} ${all.length === 1 ? 'video' : 'videos'}`}
          </button>
        </footer>
      </>
    </div>
  </div>
}
