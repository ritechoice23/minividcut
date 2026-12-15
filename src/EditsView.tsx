import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core'
import { ArrowDownToLine, Film, Pause, Play, Plus, Redo2, Scissors, Trash2, Type, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { EditAssistant } from './EditAssistant'
import { EditTimeline, type WordSelection } from './EditTimeline'
import {
  addText, clipAt, deleteItem, EDITS_KEY, EFFECTS, editDuration, editFileId, findItem, isClip, isText, metaOf, newEdit, parseEdit, parseEditList,
  removeEditMeta, rippleDelete, serializeEdit, setEditName, setFormat, setTranscript, setTransition, splitAt, timelineCaptions, timelineWords,
  toggleEffect, TRANSITIONS, upsertEditMeta, updateItem, MAX_TRANSITION, MIN_TRANSITION, DEFAULT_TRANSITION,
  type EditDocument, type EditMeta, type EffectKind, type TransitionKind,
} from './edit-doc.ts'
import { previewLook } from './edit-preview.ts'
import { useEditPlayback } from './useEditPlayback'
import { isTextEditing } from './playback-shortcut.ts'
import { nameFromVideo, uniqueName } from './projects.ts'
import { selectionRange } from './transcript-edit.ts'
import { stamp } from './clip.ts'
import type { CaptionCue } from './captions'
import type { Preferences } from './preferences'

type Source = { path: string; name: string; duration: number; width: number; height: number }

const EDIT_KEY = (id: string) => `minividcut.edit.${id}`
const MAX_HISTORY = 100
const ZOOM_STEP = 1.6
const MAX_ZOOM = 64

const store = {
  async save(doc: EditDocument) {
    const json = serializeEdit(doc)
    if (isTauri()) await invoke('project_save', { id: editFileId(doc.id), json })
    else localStorage.setItem(EDIT_KEY(doc.id), json)
  },
  async load(id: string) {
    const raw = isTauri() ? await invoke<string | null>('project_load', { id: editFileId(id) }) : localStorage.getItem(EDIT_KEY(id))
    return parseEdit(raw)
  },
  async remove(id: string) {
    if (isTauri()) await invoke('project_delete', { id: editFileId(id) })
    else localStorage.removeItem(EDIT_KEY(id))
  },
}

/** The address the player loads a file from. Outside the desktop app there is no file access, so a plain path is used. */
function videoUrl(path: string) {
  try { return isTauri() ? convertFileSrc(path) : path } catch { return path }
}

const clock = (seconds: number) => stamp(seconds).replace(/^00:/, '')

export function EditsView({ hidden, source, previewPath, transcript, transcribing, preferences, onPreferences, onOpenAiSettings, onTranscribe, onOpenClips }: {
  hidden: boolean
  /** The video open in Clips, which a new edit starts from. */
  source: Source | null
  previewPath: string
  transcript: CaptionCue[]
  transcribing: number | null
  preferences: Preferences
  onPreferences: (preferences: Preferences) => void
  onOpenAiSettings: () => void
  onTranscribe: () => void
  onOpenClips: () => void
}) {
  const [list, setList] = useState<EditMeta[]>(() => parseEditList(localStorage.getItem(EDITS_KEY)))
  const [doc, setDoc] = useState<EditDocument | null>(null)
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [wordSelection, setWordSelection] = useState<WordSelection | null>(null)
  const [zoom, setZoom] = useState(1)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [, bump] = useState(0)
  const docRef = useRef<EditDocument | null>(null)
  const past = useRef<EditDocument[]>([])
  const future = useRef<EditDocument[]>([])
  const lastKey = useRef<string | null>(null)
  const dirty = useRef(false)
  const video = useRef<HTMLVideoElement>(null)
  const loading = useRef(0)

  const playback = useEditPlayback(doc, video)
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

  const openEdit = useCallback(async (id: string) => {
    const request = ++loading.current
    const opened = await store.load(id).catch(() => null)
    if (request !== loading.current) return
    if (!opened) {
      setNotice('That edit could not be opened, so it was removed from the list.')
      setList(current => removeEditMeta(current, id))
      return
    }
    past.current = []
    future.current = []
    lastKey.current = null
    dirty.current = false
    setSelected(null)
    setWordSelection(null)
    setNotice('')
    show(opened)
  }, [show])

  // The most recent edit opens first.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const first = parseEditList(localStorage.getItem(EDITS_KEY))[0]
    if (first) void openEdit(first.id)
  }, [openEdit])

  useEffect(() => {
    try { localStorage.setItem(EDITS_KEY, JSON.stringify(list)) } catch { /* the list is rebuilt from what is opened */ }
  }, [list])

  // Save a moment after the last change.
  useEffect(() => {
    if (!doc || !dirty.current) return
    const timer = window.setTimeout(() => {
      dirty.current = false
      void store.save(doc).then(
        () => setList(current => upsertEditMeta(current, metaOf(doc))),
        () => setNotice('This edit could not be saved.'),
      )
    }, 400)
    return () => window.clearTimeout(timer)
  }, [doc])

  // Words heard after the edit began join it, without counting as a change to undo.
  useEffect(() => {
    const current = docRef.current
    if (!current || !source || current.source.path !== source.path || transcript.length <= current.transcript.length) return
    dirty.current = true
    show(setTranscript(current, transcript))
  }, [transcript, source, doc?.id, show])

  useEffect(() => { if (hidden) pause() }, [hidden, pause])

  const startEdit = () => {
    if (!source) return
    const name = uniqueName(nameFromVideo(source.name), list.map(item => item.name))
    const created = newEdit({
      id: crypto.randomUUID(), name, transcript,
      source: { ...source, ...(previewPath ? { previewPath } : {}) }, now: Date.now(),
    })
    past.current = []
    future.current = []
    dirty.current = true
    setSelected(null)
    setWordSelection(null)
    show(created)
    setList(current => upsertEditMeta(current, metaOf(created)))
  }

  const removeEdit = async (id: string) => {
    setConfirmDelete(null)
    await store.remove(id).catch(() => {})
    const rest = removeEditMeta(list, id)
    setList(rest)
    if (docRef.current?.id === id) {
      if (rest[0]) void openEdit(rest[0].id)
      else { loading.current++; show(null) }
    }
  }

  // ----------------------------------------------------------------- derived
  const words = useMemo(() => doc ? timelineWords(doc) : [], [doc])
  const captions = useMemo(() => doc ? timelineCaptions(doc) : [], [doc])
  const total = doc ? editDuration(doc) : 0
  const look = doc ? previewLook(doc, time) : null
  const caption = captions.find(line => time >= line.start && time <= line.end)
  const activeText = doc?.items.filter(isText).filter(item => time >= item.start && time < item.start + item.length) ?? []
  const playPath = doc ? (source && source.path === doc.source.path && previewPath) || doc.source.previewPath || doc.source.path : ''
  const item = doc ? findItem(doc, selected) : undefined

  // ---------------------------------------------------------------- actions
  const split = () => {
    const current = docRef.current
    if (!current) return
    const target = item && isClip(item) ? item : clipAt(current, time)
    if (target) commit(splitAt(current, target.id, time))
  }
  const cutWords = () => {
    const current = docRef.current
    if (!current || !wordSelection) return
    const range = selectionRange(words, wordSelection.anchor, wordSelection.focus)
    if (!range) return
    setWordSelection(null)
    commit(rippleDelete(current, range))
    seek(range.start)
  }
  const remove = () => {
    const current = docRef.current
    if (!current) return
    if (wordSelection) { cutWords(); return }
    if (!selected) return
    const target = findItem(current, selected)
    if (!target) return
    commit(deleteItem(current, selected))
    setSelected(null)
  }
  const insertText = () => {
    const current = docRef.current
    if (!current) return
    const next = addText(current, time)
    commit(next)
    setSelected(next.items.find(entry => !current.items.some(old => old.id === entry.id))?.id ?? null)
  }
  const effect = (kind: EffectKind) => { const current = docRef.current; if (current && selected) commit(toggleEffect(current, selected, kind)) }
  const transition = (kind: TransitionKind) => {
    const current = docRef.current
    const target = current && selected ? findItem(current, selected) : undefined
    if (!current || !target || !isClip(target)) return
    commit(setTransition(current, target.id, target.transition?.kind === kind ? null : { kind, length: target.transition?.length ?? DEFAULT_TRANSITION }))
  }
  const moveText = useCallback((id: string, start: number, done: boolean) => {
    if (done) { lastKey.current = null; return }
    const current = docRef.current
    if (current) commit(updateItem(current, id, { start }), `drag-${id}`)
  }, [commit])
  const selectWords = useCallback((index: number, extend: boolean) => {
    setSelected(null)
    setWordSelection(current => extend && current ? { anchor: current.anchor, focus: index } : { anchor: index, focus: index })
  }, [])
  const select = useCallback((id: string | null) => { setSelected(id); if (id) setWordSelection(null) }, [])
  const zoomBy = (factor: number) => setZoom(current => Math.min(MAX_ZOOM, Math.max(1, current * factor)))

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

  // --------------------------------------------------------------- render
  const canUndo = past.current.length > 0
  const canRedo = future.current.length > 0
  const stage = doc?.format === 'landscape' ? 'landscape' : 'portrait'

  return <section className="edits-view" hidden={hidden} aria-label="Edits">
    <header className="edit-tabs-bar">
      <div className="edit-doc-tabs" role="tablist" aria-label="Open edits">
        {list.map(meta => <div key={meta.id} className={`edit-doc-tab${doc?.id === meta.id ? ' on' : ''}`}>
          {confirmDelete === meta.id
            ? <><span>Delete “{meta.name}”?</span>
              <button type="button" className="text-button" onClick={() => void removeEdit(meta.id)}>Delete</button>
              <button type="button" className="text-button" onClick={() => setConfirmDelete(null)}>Keep</button></>
            : <><button type="button" role="tab" aria-selected={doc?.id === meta.id} onClick={() => { if (doc?.id !== meta.id) void openEdit(meta.id) }}>{meta.name}</button>
              <button type="button" className="edit-tab-close" aria-label={`Delete ${meta.name}`} title="Delete this edit" onClick={() => setConfirmDelete(meta.id)}><X size={12} aria-hidden="true" /></button></>}
        </div>)}
        <button type="button" className="button ghost small" disabled={!source} onClick={startEdit}
          title={source ? `Start another edit from ${source.name}` : 'Open a video in Clips first'}><Plus size={13} aria-hidden="true" /> New edit</button>
      </div>
      {notice && <span className="edit-notice" role="status">{notice}</span>}
      <button type="button" className="button primary small" disabled title="Exporting an edit arrives in the next update"><ArrowDownToLine size={14} aria-hidden="true" /> Export</button>
    </header>

    {!doc
      ? <div className="edit-empty">
        <Film size={30} aria-hidden="true" />
        <h2>Edits</h2>
        {source
          ? <><p>Cut, caption and polish a video with AI doing the first pass. You stay in control of every change.</p>
            <button type="button" className="button primary" onClick={startEdit}>Start an edit from {source.name}</button></>
          : <><p>Open a video in Clips first, then come back to edit it here.</p>
            <button type="button" className="button outline" onClick={onOpenClips}>Go to Clips</button></>}
      </div>
      : <>
        <EditAssistant doc={doc} selected={selected} preferences={preferences} transcribing={transcribing}
          onPreferences={onPreferences} onOpenAiSettings={onOpenAiSettings} onTranscribe={onTranscribe}
          onReplace={next => commit(next)} onEffect={effect} onTransition={transition} />

        <div className="edit-viewer">
          <div className={`edit-stage ${stage}`}>
            <video ref={video} key={playPath} src={videoUrl(playPath)} playsInline preload="auto"
              style={look ? { transform: look.transform, filter: look.filter, opacity: look.opacity } : undefined}
              onLoadedMetadata={() => seek(time)} onError={() => setNotice('This video could not be played. Open it again in Clips.')} />
            <div className="edit-veil" style={{ opacity: look?.veil ?? 0 }} />
            {activeText.map(text => <div key={text.id} className="edit-overlay-text">{text.text}</div>)}
            {caption && <div className="edit-caption">{(caption.words ?? [{ text: caption.text, start: caption.start, end: caption.end }]).map((word, index) =>
              <span key={index} className={time >= word.start && time <= word.end ? 'on' : ''}>{word.text.trim()} </span>)}</div>}
          </div>
          <div className="edit-transport">
            <button type="button" className="icon-button boxed" aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)" onClick={playback.toggle}>
              {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}</button>
            <span className="mono edit-clock">{clock(time)} / {clock(total)}</span>
            <div className="titlebar-space" />
            <div className="edit-format" role="group" aria-label="Shape">
              <button type="button" aria-pressed={doc.format === 'portrait'} onClick={() => commit(setFormat(doc, 'portrait'))}>9:16</button>
              <button type="button" aria-pressed={doc.format === 'landscape'} onClick={() => commit(setFormat(doc, 'landscape'))}>16:9</button>
            </div>
          </div>
        </div>

        <aside className="edit-inspector" aria-label="Inspector">
          <header className="edit-panel-head"><b>{item ? (isClip(item) ? 'Clip' : 'Text') : 'Edit'}</b></header>
          {!item && <div className="edit-fields">
            <label>Name<input value={doc.name} maxLength={80} onChange={event => commit(setEditName(doc, event.target.value), 'rename')} onBlur={() => { lastKey.current = null }} /></label>
            <p className="edit-hint">{doc.source.name} · {clock(doc.source.duration)} original</p>
            <p className="edit-hint">{doc.transcript.length ? `${words.length} words on the timeline.` : 'Not transcribed yet.'}</p>
            <p className="edit-hint">Select a clip or text on the timeline to change it. Click a word and press Delete to cut it out.</p>
          </div>}
          {item && isClip(item) && <div className="edit-fields">
            <p className="edit-hint">{clock(item.start)} to {clock(item.start + item.length)} on the timeline</p>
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
                  onPointerUp={() => { lastKey.current = null }} /></label>}
              {item.start <= 0 && <p className="edit-hint">The first clip has nothing before it.</p>}
            </fieldset>
            <div className="edit-actions">
              <button type="button" className="button outline small" onClick={split}><Scissors size={13} aria-hidden="true" /> Split here</button>
              <button type="button" className="button outline small" onClick={remove}><Trash2 size={13} aria-hidden="true" /> Delete</button>
            </div>
          </div>}
          {item && isText(item) && <div className="edit-fields">
            <label>Text<textarea rows={3} maxLength={200} value={item.text} onChange={event => commit(updateItem(doc, item.id, { text: event.target.value }), `text-${item.id}`)}
              onBlur={() => { lastKey.current = null }} /></label>
            <label>Starts at (s)<input type="number" min={0} step={0.1} value={Number(item.start.toFixed(2))}
              onChange={event => commit(updateItem(doc, item.id, { start: Number(event.target.value) || 0 }), `start-${item.id}`)} onBlur={() => { lastKey.current = null }} /></label>
            <label>Shown for (s)<input type="number" min={0.2} step={0.1} value={Number(item.length.toFixed(2))}
              onChange={event => commit(updateItem(doc, item.id, { length: Number(event.target.value) || 0.2 }), `length-${item.id}`)} onBlur={() => { lastKey.current = null }} /></label>
            <div className="edit-actions">
              <button type="button" className="button outline small" onClick={remove}><Trash2 size={13} aria-hidden="true" /> Delete</button>
            </div>
          </div>}
        </aside>

        <div className="edit-bottom">
          <div className="edit-toolbar" role="toolbar" aria-label="Edit tools">
            <button type="button" className="button outline small" onClick={split} title="Split at the playhead (S)"><Scissors size={13} aria-hidden="true" /> Split</button>
            <button type="button" className="button outline small" disabled={!selected && !wordSelection} onClick={remove} title="Delete and close the gap (Delete)"><Trash2 size={13} aria-hidden="true" /> {wordSelection ? 'Cut words' : 'Delete'}</button>
            <button type="button" className="button outline small" onClick={insertText} title="Add text at the playhead"><Type size={13} aria-hidden="true" /> Text</button>
            <div className="titlebar-space" />
            <button type="button" className="icon-button compact" aria-label="Undo" title="Undo (Ctrl Z)" disabled={!canUndo} onClick={undo}><Undo2 size={14} aria-hidden="true" /></button>
            <button type="button" className="icon-button compact" aria-label="Redo" title="Redo (Ctrl Shift Z)" disabled={!canRedo} onClick={redo}><Redo2 size={14} aria-hidden="true" /></button>
            <button type="button" className="icon-button compact" aria-label="Zoom out" title="Zoom out" disabled={zoom <= 1} onClick={() => zoomBy(1 / ZOOM_STEP)}><ZoomOut size={14} aria-hidden="true" /></button>
            <button type="button" className="icon-button compact" aria-label="Zoom in" title="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => zoomBy(ZOOM_STEP)}><ZoomIn size={14} aria-hidden="true" /></button>
          </div>
          <EditTimeline doc={doc} time={time} zoom={zoom} selected={selected} wordSelection={wordSelection}
            onSeek={seek} onSelect={select} onMoveText={moveText} onWords={selectWords} />
        </div>
      </>}
  </section>
}
