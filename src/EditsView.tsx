import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { ArrowDownToLine, Film, Pause, Play, Plus, Redo2, Scissors, Trash2, Type, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { EditAssistant, type AssistSelection } from './EditAssistant'
import { EditLibrary, type WordSelection } from './EditLibrary'
import { EditTimeline, timelineTotal, type TimelineView } from './EditTimeline'
import { ProjectTitle } from './ProjectTitle'
import {
  addMedia, addText, addTrack, DEFAULT_TRANSITION, deleteItem, EDITS_KEY, EFFECTS, editDuration, editFileId, findItem, isClip, isText, isVisual, MAX_TRANSITION,
  mediaById, metaOf, MIN_TRANSITION, moveItem, newEdit, parseEdit, parseEditList, placeMedia, removeEditMeta, removeMedia, removeTrack, rippleDelete,
  serializeEdit, setEditName, setFormat, setMediaPreview, setMediaTranscript, setTransition, splitAt, timelineToSource, toggleEffect, topVisualAt, trackCaptions,
  trackHasWords, trackWords, TRANSITIONS, updateText, upsertEditMeta,
  type EditDocument, type EditMeta, type EffectKind, type MediaKind, type TransitionKind,
} from './edit-doc.ts'
import { editStorage } from './edit-storage.ts'
import { previewLook } from './edit-preview.ts'
import { mediaUrl } from './edit-url.ts'
import { useEditPlayback } from './useEditPlayback'
import { isTextEditing } from './playback-shortcut.ts'
import { nameFromVideo, uniqueName } from './projects.ts'
import { selectionRange } from './transcript-edit.ts'
import { zoomTimeline, MAX_TIMELINE_ZOOM } from './timeline.ts'
import type { CaptionCue } from './captions'
import type { Preferences } from './preferences'

/** A video open in Clips that Edits can bring in, with the words already heard there. */
export type FromClips = { path: string; name: string; duration: number; width: number; height: number; previewPath: string; transcript: CaptionCue[] }

/**
 * Something the home screen asked for. `token` rises each time so the same
 * request can be made twice; nothing happens until it changes.
 */
export type EditAsk = { kind: 'new' } | { kind: 'open'; id: string } | { kind: 'delete'; id: string }
export type EditRequest = EditAsk & { token: number }
type MediaInfo = { kind: MediaKind; path: string; name: string; duration: number; width: number; height: number }

const EDIT_KEY = (id: string) => `minividcut.edit.${id}`
const MAX_HISTORY = 100
const ZOOM_STEP = 1.6
const VIDEO_TYPES = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mts', 'm2ts', 'wmv', 'mpg', 'mpeg', 'ts', '3gp']
const SOUND_TYPES = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus']
const PICTURE_TYPES = ['png', 'jpg', 'jpeg', 'webp']

const store = editStorage({
  async write(id, json) {
    if (isTauri()) await invoke('project_save', { id: editFileId(id), json })
    else localStorage.setItem(EDIT_KEY(id), json)
  },
  async read(id: string) {
    const raw = isTauri() ? await invoke<string | null>('project_load', { id: editFileId(id) }) : localStorage.getItem(EDIT_KEY(id))
    return raw
  },
  async remove(id: string) {
    if (isTauri()) await invoke('project_delete', { id: editFileId(id) })
    else localStorage.removeItem(EDIT_KEY(id))
  },
})

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
const message = (error: unknown) => typeof error === 'string' ? error : error instanceof Error ? error.message : 'Something went wrong.'

export function EditsView({ hidden, titleHost, fromClips, preferences, request, onList, onPreferences, onOpenAiSettings, onTranscribe, onCancelTranscribe, onOpenProjects }: {
  hidden: boolean
  /** Where the top bar shows the title of the open edit. */
  titleHost: HTMLElement | null
  fromClips: FromClips | null
  preferences: Preferences
  /** What the home screen asked for: start an edit, open one, or delete one. */
  request: EditRequest | null
  /** Keeps the home screen's list of edits in step with this one. */
  onList: (list: EditMeta[]) => void
  onPreferences: (preferences: Preferences) => void
  onOpenAiSettings: () => void
  /** Listens to a file and returns what is said in it, or null if the person declined to download the speech model. */
  onTranscribe: (file: { path: string; duration: number }, onProgress: (fraction: number) => void, job: { canceled: boolean }) => Promise<CaptionCue[] | null>
  onCancelTranscribe: () => void
  onOpenProjects: () => void
}) {
  const [list, setList] = useState<EditMeta[]>(() => parseEditList(localStorage.getItem(EDITS_KEY)))
  const [doc, setDoc] = useState<EditDocument | null>(null)
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [wordSelection, setWordSelection] = useState<(WordSelection & { track: string }) | null>(null)
  const [view, setView] = useState<TimelineView>({ zoom: 1, start: 0 })
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [peaks, setPeaks] = useState<Record<string, number[]>>({})
  const [transcribing, setTranscribing] = useState<Record<string, number>>({})
  const [adding, setAdding] = useState(false)
  const [askSignal, setAskSignal] = useState(0)
  const [, bump] = useState(0)
  const docRef = useRef<EditDocument | null>(null)
  const past = useRef<EditDocument[]>([])
  const future = useRef<EditDocument[]>([])
  const lastKey = useRef<string | null>(null)
  const dirty = useRef(false)
  const loading = useRef(0)
  const listening = useRef(new Map<string, { canceled: boolean }>())
  const playerRefs = useRef(new Map<string, (element: HTMLMediaElement | null) => void>())
  const peaksAsked = useRef(new Set<string>())

  const playback = useEditPlayback(doc)
  const { time, playing, seek, pause } = playback

  const show = useCallback((next: EditDocument | null) => { docRef.current = next; setDoc(next) }, [])

  /** Every change goes through here so it can be undone. A `key` joins a run of changes (a drag) into one. */
  const commit = useCallback((next: EditDocument, key?: string) => {
    const current = docRef.current
    if (!current || next === current) return
    if (!(key && lastKey.current === key)) past.current = [...past.current.slice(-(MAX_HISTORY - 1)), current]
    future.current = []
    lastKey.current = key ?? null
    dirty.current = true
    show(next)
    bump(value => value + 1)
  }, [show])
  const endRun = useCallback(() => { lastKey.current = null }, [])

  const undo = useCallback(() => {
    const current = docRef.current
    const previous = past.current.pop()
    if (!current || !previous) return
    future.current.push(current)
    lastKey.current = null
    dirty.current = true
    show(previous)
    bump(value => value + 1)
  }, [show])
  const redo = useCallback(() => {
    const current = docRef.current
    const next = future.current.pop()
    if (!current || !next) return
    past.current.push(current)
    lastKey.current = null
    dirty.current = true
    show(next)
    bump(value => value + 1)
  }, [show])

  const flushPending = useCallback(() => {
    const current = docRef.current
    if (!current || !dirty.current) return
    dirty.current = false
    void store.save(current).then(() => setList(items => upsertEditMeta(items, metaOf(current))), () => setNotice('Unable to save ' + current.name))
  }, [])

  const open_ = useCallback(async (id: string) => {
    flushPending()
    const request = ++loading.current
    const opened = await store.load(id).catch(() => null)
    if (request !== loading.current) return
    if (!opened) {
      setNotice('Unable to read this edit. The original file and list entry are preserved.')
      return
    }
    past.current = []
    future.current = []
    lastKey.current = null
    dirty.current = false
    setSelected(null)
    setWordSelection(null)
    setView({ zoom: 1, start: 0 })
    setNotice('')
    show(opened)
  }, [show])

  // The most recent edit opens first.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const first = parseEditList(localStorage.getItem(EDITS_KEY))[0]
    if (first) void open_(first.id)
  }, [open_])

  useEffect(() => {
    try { localStorage.setItem(EDITS_KEY, JSON.stringify(list)) } catch { /* the list is rebuilt from what is opened */ }
  }, [list])

  // Save a moment after the last change.
  useEffect(() => {
    if (!doc || !dirty.current) return
    const timer = window.setTimeout(flushPending, 400)
    return () => window.clearTimeout(timer)
  }, [doc])

  useEffect(() => { if (hidden) pause() }, [hidden, pause])

  /** Starts an empty edit: no file is needed first, files are added from inside it. */
  const startEdit = (name?: string) => {
    flushPending()
    const created = newEdit({ id: crypto.randomUUID(), name: uniqueName(name || 'Untitled edit', list.map(item => item.name)), now: Date.now() })
    loading.current++
    past.current = []
    future.current = []
    dirty.current = true
    setSelected(null)
    setWordSelection(null)
    setView({ zoom: 1, start: 0 })
    show(created)
    setList(current => upsertEditMeta(current, metaOf(created)))
    return created
  }

  const removeEdit = async (id: string) => {
    setConfirmDelete(null)
    if (docRef.current?.id === id) dirty.current = false
    try { await store.remove(id) } catch { setNotice('Unable to delete this edit.'); return }
    const rest = removeEditMeta(list, id)
    setList(rest)
    if (docRef.current?.id === id) {
      if (rest[0]) void open_(rest[0].id)
      else { loading.current++; show(null) }
    }
  }

  // Keeps the home screen's list of edits in step with this one.
  useEffect(() => { onList(list) }, [list, onList])

  // What the home screen asked for. A request is acted on once, when its token rises.
  const handled = useRef(0)
  useEffect(() => {
    if (!request || request.token <= handled.current) return
    handled.current = request.token
    if (request.kind === 'new') void startFromFiles()
    else if (request.kind === 'open') { if (docRef.current?.id !== request.id) void open_(request.id) }
    else void removeEdit(request.id)
  }, [request])

  // ------------------------------------------------------------------ media
  const classify = (path: string): MediaKind | null => {
    const extension = path.split('.').pop()?.toLowerCase() ?? ''
    return VIDEO_TYPES.includes(extension) ? 'video' : SOUND_TYPES.includes(extension) ? 'audio' : PICTURE_TYPES.includes(extension) ? 'image' : null
  }

  /** Brings files into the edit. The first picture on an empty timeline is also put at the start, so something shows at once. */
  const addPaths = async (paths: string[]) => {
    if (!docRef.current) return
    setAdding(true)
    const initial = docRef.current
    const failures: string[] = []
    let next = docRef.current
    let placed = false
    try {
      for (const path of paths) {
        if (!classify(path)) { failures.push(`${path.split(/[\\/]/).pop()} is not a video, sound or picture I can use.`); continue }
        try {
          const info = await invoke<MediaInfo>('probe_media', { path })
          const result = addMedia(next, { kind: info.kind, path: info.path, name: info.name, duration: info.duration, width: info.width, height: info.height })
          if (!result) { failures.push('This edit already holds as many files as it can.'); continue }
          next = result.doc
          if (!placed && next.items.length === 0 && info.kind !== 'audio') {
            const onTimeline = placeMedia(next, result.id, { track: next.tracks[next.tracks.length - 1].id, start: 0 })
            if (onTimeline) { next = onTimeline.doc; placed = true }
          }
        } catch (error) { failures.push(`${path.split(/[\\/]/).pop()}: ${message(error)}`) }
      }
    } finally { setAdding(false) }
    if (docRef.current !== initial) { setNotice("Edit changed during import. Please import again."); return }
    commit(next)
    setNotice(failures.join(' '))
  }

  const addFiles = async () => {
    if (!isTauri()) { setNotice('Open MiniVidCut as a desktop app to choose files.'); return }
    try {
      const chosen = await open({ title: 'Add files to this edit', multiple: true, filters: [{ name: 'Videos, sounds and pictures', extensions: [...VIDEO_TYPES, ...SOUND_TYPES, ...PICTURE_TYPES] }] })
      if (chosen) await addPaths(Array.isArray(chosen) ? chosen : [chosen])
    } catch (error) { setNotice(message(error)) }
  }

  /** "Edit a video" on the home screen: choose the files first, then open an edit holding them. */
  const startFromFiles = async () => {
    if (!isTauri()) { setNotice('Open MiniVidCut as a desktop app to choose files.'); return }
    let chosen: string | string[] | null
    try {
      chosen = await open({ title: 'Choose what to edit', multiple: true, filters: [{ name: 'Videos, sounds and pictures', extensions: [...VIDEO_TYPES, ...SOUND_TYPES, ...PICTURE_TYPES] }] })
    } catch (error) { setNotice(message(error)); return }
    const paths = chosen === null ? [] : Array.isArray(chosen) ? chosen : [chosen]
    if (!paths.length) return
    startEdit(nameFromVideo(paths[0].split(/[\\/]/).pop() ?? ''))
    await addPaths(paths)
  }

  const useClips = async () => {
    const current = docRef.current
    if (!current || !fromClips) return
    if (isTauri()) {
      await invoke('allow_asset', { path: fromClips.path }).catch(() => {})
      if (fromClips.previewPath && fromClips.previewPath !== fromClips.path) await invoke('allow_asset', { path: fromClips.previewPath }).catch(() => {})
    }
    const result = addMedia(current, { kind: 'video', path: fromClips.path, name: fromClips.name, duration: fromClips.duration, width: fromClips.width, height: fromClips.height })
    if (!result) { setNotice('This edit already holds as many files as it can.'); return }
    let next = result.doc
    const media = mediaById(next, result.id)
    if (media && !media.transcript.length && fromClips.transcript.length) next = setMediaTranscript(next, result.id, fromClips.transcript)
    if (fromClips.previewPath && fromClips.previewPath !== fromClips.path) next = setMediaPreview(next, result.id, fromClips.previewPath)
    if (next.items.length === 0) next = placeMedia(next, result.id, { track: next.tracks[next.tracks.length - 1].id, start: 0 })?.doc ?? next
    commit(next)
  }

  // Waveforms for every sound in the edit.
  useEffect(() => {
    for (const media of doc?.media ?? []) {
      if (media.kind === 'image' || peaksAsked.current.has(media.path) || !isTauri()) continue
      peaksAsked.current.add(media.path)
      const count = Math.min(4000, Math.max(800, Math.ceil(media.duration * 4)))
      void invoke<number[]>('audio_peaks', { path: media.path, duration: media.duration, count })
        .then(values => setPeaks(current => ({ ...current, [media.id]: values })))
        .catch(() => { peaksAsked.current.delete(media.path) })
    }
  }, [doc?.media])

  const transcribe = async (mediaId: string) => {
    const current = docRef.current
    const media = current && mediaById(current, mediaId)
    if (!current || !media || listening.current.has(media.id)) return
    const job = { canceled: false }
    listening.current.set(media.id, job)
    setTranscribing(progress => ({ ...progress, [media.id]: 0 }))
    const editId = current.id
    try {
      const cues = await onTranscribe({ path: media.path, duration: media.duration }, fraction => setTranscribing(progress => ({ ...progress, [media.id]: fraction })), job)
      if (!cues || job.canceled) return
      if (!cues.length) { setNotice(`No speech was heard in ${media.name}.`); return }
      if (docRef.current?.id === editId) {
        // Words heard are not a change to undo: they just fill in what the file says.
        dirty.current = true
        show(setMediaTranscript(docRef.current, media.id, cues))
      } else {
        const stored = await store.load(editId).catch(() => null)
        if (stored) await store.save(setMediaTranscript(stored, media.id, cues)).catch(() => {})
      }
    } catch (error) { if (!job.canceled) setNotice(message(error)) }
    finally {
      listening.current.delete(media.id)
      setTranscribing(progress => { const rest = { ...progress }; delete rest[media.id]; return rest })
    }
  }
  const cancelTranscribe = (mediaId: string) => {
    const job = listening.current.get(mediaId)
    if (!job) return
    job.canceled = true
    onCancelTranscribe()
  }

  // ----------------------------------------------------------------- derived
  const total = doc ? editDuration(doc) : 0
  const item = doc ? findItem(doc, selected) : undefined
  const top = doc ? topVisualAt(doc, time) : undefined
  const look = doc ? previewLook(doc, time) : null
  const captionTracks = useMemo(() => doc ? Object.fromEntries(doc.tracks.map(track => [track.id, trackHasWords(doc, track.id) ? trackCaptions(doc, track.id) : []])) : {}, [doc])
  const caption = top ? (captionTracks[top.track] ?? []).find(line => time >= line.start && time <= line.end) : undefined
  const shownText = doc?.items.filter(isText).filter(entry => time >= entry.start && time < entry.start + entry.length) ?? []

  /** The track new things go onto: the selected item's, else the one showing the picture, else the top one. */
  const targetTrack = (current: EditDocument) => (item?.track ?? top?.track ?? current.tracks[current.tracks.length - 1].id)
  const wordTrack = doc ? (item?.track ?? top?.track ?? doc.tracks.find(track => trackHasWords(doc, track.id))?.id ?? doc.tracks[doc.tracks.length - 1].id) : ''
  const words = useMemo(() => doc && wordTrack ? trackWords(doc, wordTrack) : [], [doc, wordTrack])
  const picked = wordSelection && wordSelection.track === wordTrack ? wordSelection : null

  /** The words picked, as the AI sees them: lines of one video's transcript, in that video's own time. */
  const aiSelection = useMemo((): AssistSelection | null => {
    if (!doc || !picked) return null
    const first = words[Math.min(picked.anchor, picked.focus)]
    const last = words[Math.max(picked.anchor, picked.focus)]
    if (!first || !last) return null
    const clips = doc.items.filter(isClip).filter(clip => clip.track === picked.track)
    const from = clips.find(clip => first.start >= clip.start - 1e-6 && first.start < clip.start + clip.length)
    if (!from) return null
    const to = clips.find(clip => clip.media === from.media && last.end > clip.start && last.end <= clip.start + clip.length + 1e-6) ?? from
    return {
      media: from.media,
      range: { start: timelineToSource(from, first.start), end: timelineToSource(to, Math.min(last.end, to.start + to.length)) },
      text: words.slice(Math.min(picked.anchor, picked.focus), Math.max(picked.anchor, picked.focus) + 1).map(word => word.text.trim()).join(' '),
    }
  }, [doc, picked, words])

  // ----------------------------------------------------------------- actions
  const split = () => {
    const current = docRef.current
    if (!current) return
    const target = item && time > item.start && time < item.start + item.length ? item : top
    if (target) commit(splitAt(current, target.id, time))
  }
  const cutWords = () => {
    const current = docRef.current
    if (!current || !picked) return
    const range = selectionRange(words, picked.anchor, picked.focus)
    if (!range) return
    setWordSelection(null)
    commit(rippleDelete(current, range))
    seek(range.start)
  }
  const remove = () => {
    const current = docRef.current
    if (!current) return
    if (picked) { cutWords(); return }
    if (!selected || !findItem(current, selected)) return
    commit(deleteItem(current, selected))
    setSelected(null)
  }
  const insertText = () => {
    const current = docRef.current
    if (!current) return
    const added = addText(current, { track: targetTrack(current), start: time })
    if (!added) return
    commit(added.doc)
    setSelected(added.id)
  }
  const effect = (kind: EffectKind) => { const current = docRef.current; if (current && selected) commit(toggleEffect(current, selected, kind)) }
  const transition = (kind: TransitionKind) => {
    const current = docRef.current
    const target = current && selected ? findItem(current, selected) : undefined
    if (!current || !target || !isVisual(target)) return
    commit(setTransition(current, target.id, target.transition?.kind === kind ? null : { kind, length: target.transition?.length ?? DEFAULT_TRANSITION }))
  }
  const place = (mediaId: string) => {
    const current = docRef.current
    if (!current) return
    const placed = placeMedia(current, mediaId, { track: targetTrack(current), start: time })
    if (!placed) { setNotice('That could not be placed on the timeline.'); return }
    commit(placed.doc)
    setSelected(placed.id)
  }
  const dropMedia = useCallback((mediaId: string, track: string, start: number) => {
    const current = docRef.current
    const placed = current && placeMedia(current, mediaId, { track, start })
    if (!placed) return
    commit(placed.doc)
    setSelected(placed.id)
  }, [commit])
  const moveItem_ = useCallback((id: string, start: number, track: string, done: boolean) => {
    if (done) { lastKey.current = null; return }
    const current = docRef.current
    if (current) commit(moveItem(current, id, { start, track }), `drag-${id}`)
  }, [commit])
  const pickWord = useCallback((index: number, extend: boolean) => {
    setSelected(null)
    setWordSelection(current => extend && current && current.track === wordTrackRef.current ? { track: current.track, anchor: current.anchor, focus: index } : { track: wordTrackRef.current, anchor: index, focus: index })
  }, [])
  const wordTrackRef = useRef(wordTrack)
  wordTrackRef.current = wordTrack
  const select = useCallback((id: string | null) => { setSelected(id); if (id) setWordSelection(null) }, [])
  const addTrack_ = useCallback(() => { const current = docRef.current; const added = current && addTrack(current); if (added) commit(added.doc) }, [commit])
  const removeTrack_ = useCallback((id: string) => { const current = docRef.current; if (current) commit(removeTrack(current, id)); setSelected(null) }, [commit])

  const axis = doc ? timelineTotal(doc) : 10
  const zoomBy = (factor: number) => setView(current => {
    const zoom = Math.min(MAX_TIMELINE_ZOOM, Math.max(1, current.zoom * factor))
    return { zoom, start: zoom === 1 ? 0 : zoomTimeline(axis, zoom, time) }
  })

  // While playing, a zoomed timeline follows the playhead.
  useEffect(() => {
    if (!playing || view.zoom <= 1) return
    const span = axis / view.zoom
    if (time < view.start || time > view.start + span * 0.92) setView(current => ({ zoom: current.zoom, start: Math.max(0, Math.min(axis - span, time - span * 0.1)) }))
  }, [playing, time, view, axis])

  // -------------------------------------------------------------- keyboard
  const keys = useRef({ undo, redo, remove, split, toggle: playback.toggle, seek, time })
  keys.current = { undo, redo, remove, split, toggle: playback.toggle, seek, time }
  useEffect(() => {
    if (hidden) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (isTextEditing(target)) return
      const state = keys.current
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
        event.preventDefault()
        if (key === 'y' || event.shiftKey) state.redo(); else state.undo()
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (key === 'delete' || key === 'backspace') { event.preventDefault(); state.remove() }
      else if (key === 's' && !target?.closest('button, select')) { event.preventDefault(); state.split() }
      else if (event.key === ' ' && !target?.closest('button, select, a, [role="tab"]')) { event.preventDefault(); if (!event.repeat) state.toggle() }
      else if (key === 'arrowleft' || key === 'arrowright') {
        if (target?.closest('input, select')) return
        event.preventDefault()
        state.seek(state.time + (key === 'arrowleft' ? -1 : 1) * (event.shiftKey ? 5 : 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hidden])

  // ----------------------------------------------------------------- render
  const stage = doc?.format === 'landscape' ? 'landscape' : 'portrait'
  const playerRef = (id: string) => {
    let ref = playerRefs.current.get(id)
    if (!ref) { ref = element => playback.register(id, element); playerRefs.current.set(id, ref) }
    return ref
  }
  const players = doc?.media.filter(media => media.kind !== 'image' && doc.items.some(entry => 'media' in entry && entry.media === media.id)) ?? []
  const shownImage = top && top.kind === 'image' ? mediaById(doc!, top.media) : undefined
  const fromClipsInfo = fromClips ? { name: fromClips.name } : null

  const heading = doc && titleHost && !hidden ? createPortal(<>
    <ProjectTitle name={doc.name} disabled={false} renameSignal={0} onRename={name => commit(setEditName(doc, name), 'rename')} />
    <small className="project-stats" data-tauri-drag-region>{clock(total)} · {doc.tracks.length} {doc.tracks.length === 1 ? 'track' : 'tracks'} · {doc.media.length} {doc.media.length === 1 ? 'file' : 'files'}</small>
  </>, titleHost)
    : titleHost && !hidden ? createPortal(<small className="project-stats" data-tauri-drag-region>{list.length} {list.length === 1 ? 'edit' : 'edits'}</small>, titleHost) : null

  return <section className="edits-view" hidden={hidden} aria-label="Edits">
    {heading}
    <header className="edit-tabs-bar">
      <div className="edit-doc-tabs" role="tablist" aria-label="Open edits">
        {list.map(meta => <div key={meta.id} className={`edit-doc-tab${doc?.id === meta.id ? ' on' : ''}`}>
          {confirmDelete === meta.id
            ? <><span>Delete “{meta.name}”?</span>
              <button type="button" className="text-button" onClick={() => void removeEdit(meta.id)}>Delete</button>
              <button type="button" className="text-button" onClick={() => setConfirmDelete(null)}>Keep</button></>
            : <><button type="button" role="tab" aria-selected={doc?.id === meta.id} onClick={() => { if (doc?.id !== meta.id) void open_(meta.id) }}>{meta.name}</button>
              <button type="button" className="edit-tab-close" aria-label={`Delete ${meta.name}`} title="Delete this edit" onClick={() => setConfirmDelete(meta.id)}><X size={12} aria-hidden="true" /></button></>}
        </div>)}
        <button type="button" className="button ghost small" onClick={() => startEdit()} title="Start a new, empty edit"><Plus size={13} aria-hidden="true" /> New edit</button>
      </div>
      {notice && <span className="edit-notice" role="status">{notice}<button type="button" className="icon-button compact" aria-label="Dismiss" onClick={() => setNotice('')}><X size={11} aria-hidden="true" /></button></span>}
      <button type="button" className="button primary small" disabled title="Exporting an edit arrives in the next update"><ArrowDownToLine size={14} aria-hidden="true" /> Export</button>
    </header>

    {!doc
      ? <div className="edit-empty">
        <Film size={30} aria-hidden="true" />
        <h2>Edits</h2>
        <p>Cut, caption and polish videos on a timeline with tracks, with the AI doing the first pass. You stay in control of every change.</p>
        <div className="tab-empty-actions">
          <button type="button" className="button primary" disabled={adding} onClick={() => void startFromFiles()}>Choose a video</button>
          <button type="button" className="button outline" onClick={() => startEdit()}>Start empty</button>
          <button type="button" className="button outline" onClick={onOpenProjects}>Go home</button>
        </div>
      </div>
      : <>
        <EditLibrary doc={doc} selectedItem={item} fromClips={fromClipsInfo} transcribing={transcribing} words={words} wordSelection={picked} time={time} adding={adding}
          onAddFiles={() => void addFiles()} onUseClips={() => void useClips()} onPlace={place}
          onRemoveMedia={id => commit(removeMedia(doc, id))} onTranscribe={id => void transcribe(id)} onCancelTranscribe={cancelTranscribe}
          onEffect={effect} onTransition={transition} onWordClick={pickWord} onCutWords={cutWords}
          onAskAboutWords={() => setAskSignal(value => value + 1)} />

        <div className="edit-viewer">
          <div className={`edit-stage ${stage}`}>
            {players.map(media => media.kind === 'video'
              ? <video key={media.id} ref={playerRef(media.id)} src={mediaUrl(media.previewPath || media.path)} playsInline preload="auto"
                className={top && top.kind === 'clip' && top.media === media.id ? 'shown' : 'hidden'}
                style={top && top.kind === 'clip' && top.media === media.id && look ? { transform: look.transform, filter: look.filter, opacity: look.opacity } : undefined}
                onLoadedMetadata={() => seek(time)} onError={() => setNotice(`${media.name} could not be played here. It may use a format this app cannot show.`)} />
              : <audio key={media.id} ref={playerRef(media.id)} src={mediaUrl(media.path)} preload="auto" onLoadedMetadata={() => seek(time)}
                onError={() => setNotice(`${media.name} could not be played here.`)} />)}
            {shownImage && <img className="shown" alt="" src={mediaUrl(shownImage.path)} draggable={false}
              style={look ? { transform: look.transform, filter: look.filter, opacity: look.opacity } : undefined} />}
            {!top && <div className="edit-stage-empty">{doc.items.length ? '' : 'Add a video to get started'}</div>}
            <div className="edit-veil" style={{ opacity: look?.veil ?? 0 }} />
            {shownText.map((text, index) => <div key={text.id} className="edit-overlay-text" style={{ top: `${14 + index * 11}%` }}>{text.text}</div>)}
            {caption && <div className="edit-caption">{(caption.words ?? [{ text: caption.text, start: caption.start, end: caption.end }]).map((word, index) =>
              <span key={index} className={time >= word.start && time <= word.end ? 'on' : ''}>{word.text.trim()} </span>)}</div>}
          </div>
          <div className="edit-transport">
            <button type="button" className="icon-button boxed" aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)" disabled={total <= 0} onClick={playback.toggle}>
              {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}</button>
            <span className="mono edit-clock">{clock(time)} / {clock(total)}</span>
            <div className="titlebar-space" />
            <div className="edit-format" role="group" aria-label="Shape">
              <button type="button" aria-pressed={doc.format === 'portrait'} onClick={() => commit(setFormat(doc, 'portrait'))}>9:16</button>
              <button type="button" aria-pressed={doc.format === 'landscape'} onClick={() => commit(setFormat(doc, 'landscape'))}>16:9</button>
            </div>
          </div>
        </div>

        <div className="edit-side">
          <EditAssistant doc={doc} selected={selected} time={time} selection={aiSelection} focusSignal={askSignal}
            preferences={preferences} onPreferences={onPreferences} onOpenAiSettings={onOpenAiSettings}
            onClearSelection={() => setWordSelection(null)} onApply={next => commit(next)} />
          {item && <aside className="edit-inspector" aria-label="Inspector">
            <header className="edit-panel-head"><b>{item.kind === 'clip' ? 'Clip' : item.kind === 'image' ? 'Picture' : item.kind === 'audio' ? 'Sound' : 'Text'}</b>
              <small>{clock(item.start)} to {clock(item.start + item.length)}</small></header>
            <div className="edit-fields">
              {isVisual(item) && <>
                <fieldset><legend>Effects</legend>
                  {EFFECTS.map(entry => <label key={entry.kind} className="edit-check" title={entry.hint}>
                    <input type="checkbox" className="check" checked={item.effects.includes(entry.kind)} onChange={() => effect(entry.kind)} />{entry.label}</label>)}
                </fieldset>
                <fieldset disabled={item.start <= 0}><legend>Transition in</legend>
                  <select aria-label="Transition" value={item.transition?.kind ?? ''} onChange={event => {
                    const kind = event.target.value as TransitionKind | ''
                    commit(setTransition(doc, item.id, kind ? { kind, length: item.transition?.length ?? DEFAULT_TRANSITION } : null))
                  }}>
                    <option value="">None (straight cut)</option>
                    {TRANSITIONS.map(entry => <option key={entry.kind} value={entry.kind}>{entry.label}</option>)}
                  </select>
                  {item.transition && <label>Length {item.transition.length.toFixed(1)} s
                    <input type="range" min={MIN_TRANSITION} max={MAX_TRANSITION} step={0.1} value={item.transition.length}
                      onChange={event => commit(setTransition(doc, item.id, { kind: item.transition!.kind, length: Number(event.target.value) }), `transition-${item.id}`)}
                      onPointerUp={endRun} /></label>}
                  {item.start <= 0 && <p className="edit-hint">Nothing comes before this picture.</p>}
                </fieldset>
              </>}
              {isText(item) && <>
                <label>Text<textarea rows={3} maxLength={200} value={item.text} onChange={event => commit(updateText(doc, item.id, { text: event.target.value }), `text-${item.id}`)} onBlur={endRun} /></label>
                <label>Starts at (s)<input type="number" min={0} step={0.1} value={Number(item.start.toFixed(2))}
                  onChange={event => commit(updateText(doc, item.id, { start: Number(event.target.value) || 0 }), `start-${item.id}`)} onBlur={endRun} /></label>
                <label>Shown for (s)<input type="number" min={0.2} step={0.1} value={Number(item.length.toFixed(2))}
                  onChange={event => commit(updateText(doc, item.id, { length: Number(event.target.value) || 0.2 }), `length-${item.id}`)} onBlur={endRun} /></label>
              </>}
              {item.kind === 'audio' && <p className="edit-hint">{mediaById(doc, item.media)?.name}. Drag it on the timeline to place it; Delete removes it.</p>}
              <div className="edit-actions">
                {!isText(item) && <button type="button" className="button outline small" onClick={split}><Scissors size={13} aria-hidden="true" /> Split here</button>}
                <button type="button" className="button outline small" onClick={remove}><Trash2 size={13} aria-hidden="true" /> Delete</button>
              </div>
            </div>
          </aside>}
        </div>

        <div className="edit-bottom">
          <div className="edit-toolbar" role="toolbar" aria-label="Edit tools">
            <button type="button" className="button outline small" onClick={split} disabled={!top && !item} title="Split at the playhead (S)"><Scissors size={13} aria-hidden="true" /> Split</button>
            <button type="button" className="button outline small" disabled={!selected && !picked} onClick={remove} title="Delete and close the gap (Delete)"><Trash2 size={13} aria-hidden="true" /> {picked ? 'Cut words' : 'Delete'}</button>
            <button type="button" className="button outline small" onClick={insertText} title="Add text at the playhead"><Type size={13} aria-hidden="true" /> Text</button>
            <div className="titlebar-space" />
            <button type="button" className="icon-button compact" aria-label="Undo" title="Undo (Ctrl Z)" disabled={past.current.length === 0} onClick={undo}><Undo2 size={14} aria-hidden="true" /></button>
            <button type="button" className="icon-button compact" aria-label="Redo" title="Redo (Ctrl Shift Z)" disabled={future.current.length === 0} onClick={redo}><Redo2 size={14} aria-hidden="true" /></button>
            <button type="button" className="icon-button compact" aria-label="Zoom out" title="Zoom out (Ctrl and scroll)" disabled={view.zoom <= 1} onClick={() => zoomBy(1 / ZOOM_STEP)}><ZoomOut size={14} aria-hidden="true" /></button>
            <button type="button" className="icon-button compact" aria-label="Zoom in" title="Zoom in (Ctrl and scroll)" disabled={view.zoom >= MAX_TIMELINE_ZOOM} onClick={() => zoomBy(ZOOM_STEP)}><ZoomIn size={14} aria-hidden="true" /></button>
          </div>
          <EditTimeline doc={doc} time={time} view={view} selected={selected} peaks={peaks} transcribing={transcribing}
            onView={setView} onSeek={seek} onSelect={select} onMove={moveItem_} onDropMedia={dropMedia}
            onAddTrack={addTrack_} onRemoveTrack={removeTrack_} onTranscribe={id => void transcribe(id)} />
        </div>
      </>}
  </section>
}
