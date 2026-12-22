import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { GanttChart, FileText, Music2, ArrowDownToLine, ArrowUpFromLine, CheckCheck, ChevronDown, CopyPlus, Crop, DiamondPlus, Film, Flag, FoldHorizontal, Gauge, Link2, Magnet, Minus, MoreHorizontal, MousePointer2, Pause, Play, Plus, RectangleHorizontal, Redo2, Scan, Scissors, Settings2, SkipBack, SkipForward, Sparkles, SquarePen, StepBack, StepForward, Trash2, Type, Undo2, Volume2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { EditAssistant, type AssistSelection } from './EditAssistant'
import { EditLibrary, type WordSelection } from './EditLibrary'
import { routeEdit, describeChange } from './edit-director'
import { EditTimeline, timelineTotal, type TimelineView } from './EditTimeline'
import { ProjectTitle } from './ProjectTitle'
import { ContextMenu, type MenuState } from './ContextMenu'
import { captionTargets } from './edit-tiles'
import {
  addMedia, addText, addTrack, DEFAULT_TRANSITION, deleteItem, EDITS_KEY, EFFECTS, editDuration, editFileId, findItem, isClip, isLayer, isShape, isText, isVisual, LAYER_EFFECTS, MAX_TRANSITION, SHAPES,
  mediaById, metaOf, MIN_TRANSITION, moveItem, newEdit, parseEdit, parseEditList, placeMedia, relinkMedia, removeEditMeta, removeMedia, removeTrack, rippleDelete,
  serializeEdit, setEditName, setFormat, setMediaPreview, setMediaTranscript, setTransition, splitAt, timelineToSource, toggleEffect, topVisualAt, trackCaptions,
  trackHasWords, trackWords, TRANSITIONS, updateText, upsertEditMeta,
  type EditDocument, type Media, type EditMeta, type EffectKind, type MediaKind, type TransitionKind,
} from './edit-doc.ts'
import { editStorage } from './edit-storage.ts'
import { closeRun, commitStep, emptyHistory, sameContent, stepBack, stepForward, type History } from './edit-history.ts'
import { forgetMissing } from './edit-cache.ts'
import { editCapabilities } from './edit-capabilities.ts'
import {AnalyzeItem,exportSrt} from './EditAnalysis'
import {badgeDraft} from './edit-sticker'
import {EditInspector} from './EditInspector'
import {ACTIONS,actionForKey,keyOf,runAction,type Args} from './edit-actions'
import {effectStack} from './edit-elements'
import {creditsText} from './edit-credits'
import {GUIDES,GUIDE_LABELS,type Guide} from './edit-guides'
import {EditBrief} from './EditBrief'
import {briefPrompt,type Brief} from './edit-brief'
import {setEditHost} from './edit-bridge'
import { EditDesign } from './EditDesign'
import {EditRail,type Shelf,type PickAsset} from './EditShelf'
import {recipes,styleDraft,styleGroups,draftCopy,type Recipe,type Group} from './edit-styles'
import {alignCuts,detectBeats} from './edit-analysis'
import {position,type Props} from './edit-properties'
import {linkItems,shiftItems,trimAt,resizeItem,duplicateItems,selectionIds} from './edit-precision'
import {renameTrack,overhang} from './edit-doc'
import { EditCanvas } from './EditCanvas'
import { setProps } from './edit-render'
import { exportEdit } from './edit-export'
import { exportButton, type ExportStage } from './export-state'
import { useDirector } from './useDirector'
import { Conversation, Scope, Strip, PreviewActions, PinChips } from './EditDirector'
import { Choice, Figure, Menu, Range, Slider, Toggle } from './ui/controls'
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
export type EditAsk = { kind: 'new' } | { kind: 'open'; id: string } | { kind: 'delete'; id: string } | { kind: 'clip'; draft: EditDocument }
export type EditRequest = EditAsk & { token: number }
type MediaInfo = { kind: MediaKind; path: string; name: string; duration: number; width: number; height: number; bytes: number; modified: number }

const EDIT_KEY = (id: string) => `minividcut.edit.${id}`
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
/** The transport's own clock: minutes, seconds and hundredths, as the design reads. */
const preciseClock = (seconds: number) => {
  const safe = Math.max(0, seconds)
  const minutes = Math.floor(safe / 60)
  const rest = safe - minutes * 60
  return `${String(minutes).padStart(2, '0')}:${rest < 10 ? '0' : ''}${rest.toFixed(2)}`
}
const message = (error: unknown) => typeof error === 'string' ? error : error instanceof Error ? error.message : 'Something went wrong.'

/** Items whose placement or look differs between two documents — what a preview changed, for highlighting. */
function changedItemIds(a: EditDocument, b: EditDocument): Set<string> {
  const out = new Set<string>()
  const inB = new Map(b.items.map(i => [i.id, i]))
  const inA = new Set(a.items.map(i => i.id))
  for (const i of a.items) {
    const j = inB.get(i.id)
    if (!j || JSON.stringify(i) !== JSON.stringify(j)) out.add(i.id)
  }
  for (const i of b.items) if (!inA.has(i.id)) out.add(i.id)
  return out
}

/** Plays a few seconds of an item's sound the way an export would make it, so noise reduction can be heard first. */
let audition: HTMLAudioElement | undefined
async function hearItem(doc: EditDocument, item: { kind: string; media?: string; start: number; length: number; sourceStart?: number; props?: Props }, time: number, enhance: boolean) {
  const media = item.media ? mediaById(doc, item.media) : undefined
  if (!media) throw Error('The file for this item is missing. Relink it first.')
  const rate = item.props?.rate ?? 1
  const into = Math.min(Math.max(0, time - item.start), Math.max(0, item.length - 0.5))
  const local = (item.sourceStart ?? 0) + into * rate
  const start = 'loop' in item && item.loop ? local % media.duration : local
  const seconds = Math.min(6, Math.max(0.5, (item.length - into) * rate))
  const bytes = await invoke<ArrayBuffer>('edit_audition', { path: media.path, start, seconds, enhance })
  audition?.pause()
  const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
  audition = new Audio(url)
  audition.onended = () => URL.revokeObjectURL(url)
  await audition.play()
}
export function EditsView({ hidden, titleHost, crumbHost, actionHost, fromClips, preferences, request, onList, onPreferences, onOpenAiSettings, onTranscribe, onCancelTranscribe, onOpenProjects }: {
  hidden: boolean
  /** Where the top bar shows the title of the open edit. */
  titleHost: HTMLElement | null
  /** The middle of the title bar, where the design hangs the edit's name. */
  crumbHost: HTMLElement | null
  /** After the settings gear, where the design puts Export. */
  actionHost: HTMLElement | null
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
  const [saveState,saved]=useState('')
  const unsaved=useRef(new Map<string,EditDocument>())
  const [notice, setNotice] = useState('')
  const [menu, setMenu] = useState<MenuState>(null)
  // A hint about a refused or impossible step. It goes away when a later change goes through.
  const hintRef = useRef('')
  const hint = useCallback((text: string) => { hintRef.current = text; setNotice(text) }, [])
  const [selected, setSelected] = useState<string | null>(null)
  const [multi,setMulti]=useState<string[]>([])
  const [trackId,settings]=useState('')
  const trackIndex=doc?.tracks.findIndex(t=>t.id===trackId)??-1
  const currentTrack=doc?.tracks[trackIndex]
  useEffect(()=>{setMulti([]);settings('')},[doc?.id])
  const [wordSelection, setWordSelection] = useState<(WordSelection & { track: string }) | null>(null)
  const [view, setView] = useState<TimelineView>({ zoom: 1, start: 0 })
  const [switcher,setSwitcher]=useState(false)
  const [previewMenu, setPreviewMenu] = useState(false)
  /** The magnet in the timeline toolbar: on, an item settles against its neighbours. */
  const [snap, setSnap] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [peaks, setPeaks] = useState<Record<string, number[]>>({})
  const [transcribing, setTranscribing] = useState<Record<string, number>>({})
  const [adding, setAdding] = useState(false)
  const [seed,seedPrompt]=useState('')
  const [askSignal, setAskSignal] = useState(0)
  const [, bump] = useState(0)
  const docRef = useRef<EditDocument | null>(null)
  const history = useRef<History>(emptyHistory())
  const dirty = useRef(false)
  /** The last document written to disk, so a change that only touched `updatedAt` is not rewritten. */
  const lastSaved = useRef<EditDocument | null>(null)
  const loading = useRef(0)
  const listening = useRef(new Map<string, { canceled: boolean }>())
  const [guide,setGuide]=useState<Guide>(()=>{try{const saved=localStorage.getItem('edits-guide');return (GUIDES as readonly string[]).includes(saved??'')?saved as Guide:'off'}catch{return 'off'}})
  const guides=(next:Guide)=>{setGuide(next);try{localStorage.setItem('edits-guide',next)}catch{/* a preference only */}}
  const [original,compare]=useState(false)
  const [exporting,setExporting]=useState<ExportStage|null>(null)
  const able = useMemo(() => editCapabilities(preferences, { desktop: isTauri() }), [preferences])
  const [library,setLibrary]=useState<Shelf>()
  const [reset,resetChat]=useState(0)
  /** The panel open beside the player: the chat when the assistant is on, otherwise the library. */
  const shelf=library??(able.assistant.on?undefined:'Media')
  const controller=useRef<AbortController|null>(null)
  const render=async()=>{
    if(controller.current){if(exporting?.stage!=='canceling'){controller.current.abort();setExporting({stage:'canceling'})}return}
    if(!doc)return
    if(!able.renderer.on){setNotice(able.renderer.why);return}
    pause()
    const job=new AbortController()
    controller.current=job
    setExporting({stage:'rendering',percent:0})
    try{
      const path=await exportEdit(doc,job.signal,stage=>{if(!job.signal.aborted)setExporting(stage)},{height:preferences.editResolution,fps:preferences.editFps,...(preferences.editLoudness?{loudness:preferences.editLoudness}:{})})
      if(path){
        const credits=creditsText(doc)
        let saved=false
        if(credits){try{await invoke('write_credits',{video:path,text:credits});saved=true}catch{/* the export itself is done */}}
        setNotice('Exported to '+path+(saved?'. Credits for the sounds used are saved beside it.':credits?'. Some sounds in this edit need a credit; use Copy credits in the Audio shelf.':''))
      }
    }catch(error){setNotice(job.signal.aborted?'Export cancelled.':message(error))}
    finally{controller.current=null;setExporting(null)}
  }
  const peaksAsked = useRef(new Set<string>())

  const [proposal,setProposal]=useState<{base:EditDocument;draft:EditDocument;name:string;note?:string;recipe?:Recipe;picks?:Group[];groups?:Group[];target?:number}|null>(null)
  const [before,setBefore]=useState(false)
  const savingCopy=useRef(false)
  const [help,setHelp]=useState(false)
  /** Media ids whose file is gone from disk (desktop only), so the timeline can say so and offer a relink. */
  const [missing,setMissing]=useState<ReadonlySet<string>>(()=>new Set())
  /** The scene strip above the timeline in AI mode; collapsed it gives the timeline the room. */
  /** What the bottom pane shows: the timeline, or the words of the speech to pick and cut. */
  const [pane,setPane]=useState<'timeline'|'transcript'>('timeline')
  const review=proposal?.base===doc?proposal:null
  // The director stays live in Manual mode too, so a preview can be hand-edited there;
  // `ai` only decides which chrome is shown. It still pauses while a proposal is reviewed.
  const director=useDirector(doc,review&&!before?review.draft:doc,able.assistant.on&&!review,able.styles.on,hidden,peaks)
  const {screen,playback,run}=director
  useEffect(()=>{setLibrary(undefined)},[doc?.id,review,!!run,director.tools])
  useEffect(()=>{if(proposal&&proposal.base!==doc)setProposal(null)},[doc,proposal])
  const { time, playing, seek, pause } = playback

  const show = useCallback((next: EditDocument | null) => { docRef.current = next; setDoc(next) }, [])

  /** Every change goes through here so it can be undone. A `key` joins a run of changes (a drag) into one. */
  const commit = useCallback((next: EditDocument, key?: string) => {
    const current = docRef.current
    if (!current) return
    const step = commitStep(history.current, current, next, key)
    if (!step) return
    if ('refused' in step) {
      // A stale result belongs to an edit the person has left; say nothing.
      if (step.refused === 'overlap') hint('This edit creates overlapping or invalid items. Move them apart first.')
      else if (step.refused === 'locked') hint('Unlock the affected track first.')
      return
    }
    history.current = step.history
    dirty.current = true
    show(step.doc)
    bump(value => value + 1)
    setNotice(shown => shown && shown === hintRef.current ? '' : shown)
  }, [show, hint])
  const endRun = useCallback(() => { history.current = closeRun(history.current) }, [])

  /**
   * The one route every edit takes (unified workspace Phase 2). With no preview it is a
   * normal undoable commit. During a director preview it amends the draft the timeline
   * is showing, so the same timeline can be hand-edited in either mode. Grabbing the
   * timeline mid-stream settles the stream at the current draft first (see useDirector).
   */
  const applyEdit = useCallback((next: EditDocument, label = 'Edit', runKey?: string) => {
    const route = routeEdit({ review: !!review, run: director.run })
    if (route === 'review') { setNotice('Resolve this preview before editing.'); return false }
    if (route === 'original') { setNotice('Return to the preview before editing it.'); return false }
    if (route === 'settle') {
      director.settle()
      setNotice('Preview paused at the current changes. Edit again to apply.')
      return false
    }
    if (route === 'amend') return director.amend(next, label)
    commit(next, runKey)
    return true
    // director.run/review are read fresh through refs below via re-render closures;
    // this callback is recreated when they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit, director.run, director.amend, director.settle, review])

  /** The document an edit is computed against: the preview draft while one is open, else the saved doc. */
  const runRef = useRef(director.run)
  runRef.current = director.run
  const targetDoc = useCallback(() => runRef.current?.draft ?? docRef.current, [])

  const travel = useCallback((move: typeof stepBack) => {
    const current = docRef.current
    if (!current) return
    const step = move(history.current, current)
    if (!step) return
    history.current = step.history
    dirty.current = true
    show(step.doc)
    bump(value => value + 1)
  }, [show])
  const undo = useCallback(() => travel(stepBack), [travel])
  const redo = useCallback(() => travel(stepForward), [travel])

  const flushPending = useCallback(() => {
    const current = docRef.current
    if (!current || !dirty.current) return
    dirty.current = false
    const written = lastSaved.current
    if (written && written.id === current.id && sameContent(written, current)) { saved('Saved'); return }
    unsaved.current.set(current.id,current)
    saved('Saving…')
    void store.save(current).then(() => {
      lastSaved.current = current
      if(unsaved.current.get(current.id)===current)unsaved.current.delete(current.id)
      if(docRef.current===current)saved('Saved')
      setList(items => upsertEditMeta(items, metaOf(current)))
    }, () => {
      if(docRef.current===current){dirty.current=true;saved('Retry save')}
      setNotice('Unable to save '+current.name+'. Keep this window open and retry.')
    })
  }, [])

  const open_ = useCallback(async (id: string) => {
    flushPending()
    const request = ++loading.current
    const opened = unsaved.current.get(id)??await store.load(id).catch(() => null)
    if (request !== loading.current) return
    if (!opened) {
      const report = await store.inspect(id).catch(() => null)
      if (request !== loading.current) return
      if (report?.newer) { setNotice('This edit was saved by a newer version of MiniVidCut. Update the app to open it. The file has not been changed.'); return }
      setNotice(report?.doc && report.dropped > 0
        ? `Unable to read this edit exactly: ${report.dropped} item${report.dropped === 1 ? '' : 's'} could not be read and ${report.dropped === 1 ? 'was' : 'were'} skipped. The saved file is preserved — nothing was overwritten.`
        : 'Unable to read this edit. The original file and list entry are preserved.')
      return
    }
    if(isTauri())await Promise.all(opened.media.flatMap(m=>[m.path,m.previewPath].filter(Boolean).map(path=>invoke('allow_asset',{path}).catch(()=>null))))
    if(request!==loading.current)return
    flushPending()
    history.current = emptyHistory()
    dirty.current = false
    
    setSelected(null)
    setWordSelection(null)
    setView({ zoom: 1, start: 0 })
    setNotice('')
    dirty.current=unsaved.current.has(id)
    saved(dirty.current?"Retry save":"Saved")
    // Analysis of files this edit no longer holds is only taking up room.
    forgetMissing(localStorage, opened.media)
    show(opened)
  }, [show])

  // Repair missing list entries after an interrupted metadata write.
  useEffect(()=>{
    let stopped=false
    async function recover(){
      const ids=isTauri()?await invoke<string[]>('edit_ids'):Object.keys(localStorage).filter(k=>k.startsWith(EDIT_KEY(''))&&!k.endsWith('-v2')).map(k=>k.slice(EDIT_KEY('').length))
      for(const id of ids){
        if(stopped)return
        if(list.some(m=>m.id===id)||!/^[A-Za-z0-9-]{1,59}$/.test(id))continue
        const recovered=await store.load(id).catch(()=>null)
        if(!stopped&&recovered)setList(items=>items.some(m=>m.id===id)?items:upsertEditMeta(items,metaOf(recovered)))
      }
    }
    void recover().catch(()=>setNotice('Could not check saved edits.'))
    window.addEventListener('pagehide',flushPending)
    return ()=>{stopped=true;window.removeEventListener('pagehide',flushPending)}
  },[flushPending])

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

  const startEdit = (name?: string, draft?: EditDocument) => {
    flushPending()
    const title = uniqueName(name || 'Untitled edit', list.map(item => item.name))
    const created = draft ? { ...draft, name: title } : newEdit({ id: crypto.randomUUID(), name: title, now: Date.now() })
    loading.current++
    history.current = emptyHistory()
    dirty.current = true
    setSelected(null)
    setWordSelection(null)
    setView({ zoom: 1, start: 0 })
    saved('Saving…')
    show(created)
    setList(current => upsertEditMeta(current, metaOf(created)))
    return created
  }

  const removeEdit = async (id: string) => {
    setConfirmDelete(null)
    if (docRef.current?.id === id) dirty.current = false
    try { await store.remove(id) } catch { setNotice('Unable to delete this edit.'); return }
    unsaved.current.delete(id)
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
    if (request.kind === 'new') setBriefing(true)
    else if (request.kind === 'clip') {
      setNotice('')
      
      setSwitcher(false)
      startEdit(request.draft.name, request.draft)
      seek(0)
      flushPending()
    }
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
    if (runRef.current) { setNotice('Keep or discard the preview before changing media.'); return }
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
          if ((!placed && next.items.length === 0 || able.assistant.on&&!initial.items.length) && info.kind !== 'audio') {
            const onTimeline = placeMedia(next, result.id, { track: next.tracks[next.tracks.length - 1].id, start: editDuration(next) })
            if (onTimeline) { next = onTimeline.doc; placed = true }
          }
        } catch (error) { failures.push(`${path.split(/[\\/]/).pop()}: ${message(error)}`) }
      }
    } finally { setAdding(false) }
    if (docRef.current !== initial) { setNotice("Edit changed during import. Please import again."); return }
    commit(next)
    setNotice(failures.join(' '))
  }

  useEffect(()=>{
    if(!doc||!isTauri()||hidden){setMissing(new Set());return}
    const media=doc.media.filter(m=>m.path)
    let stale=false
    invoke<string[]>('edit_missing_media',{paths:media.map(m=>m.path)}).then(gone=>{
      if(!stale)setMissing(new Set(media.filter(m=>gone.includes(m.path)).map(m=>m.id)))
    }).catch(()=>{if(!stale)setMissing(new Set())})
    return()=>{stale=true}
  },[doc?.id,doc?.media,hidden])
  const relink=async(media:Media)=>{
    if(runRef.current){setNotice('Keep or discard the preview before relinking media.');return}
    if(!doc||!isTauri()){setNotice('Relink local media in the desktop app.');return}
    try{
      const path=await open({title:'Locate '+media.name,multiple:false})
      if(!path)return
      const info=await invoke<MediaInfo>('probe_media',{path})
      if(doc!==docRef.current)throw Error('Edit changed during relink.')
      commit(relinkMedia(doc,media.id,info))
    }catch(error){setNotice(message(error))}
  }
  const addFiles = async () => {
    if (!isTauri()) { setNotice('Open MiniVidCut as a desktop app to choose files.'); return }
    try {
      const chosen = await open({ title: 'Add files to this edit', multiple: true, filters: [{ name: 'Videos, sounds and pictures', extensions: [...VIDEO_TYPES, ...SOUND_TYPES, ...PICTURE_TYPES] }] })
      if (chosen) await addPaths(Array.isArray(chosen) ? chosen : [chosen])
    } catch (error) { setNotice(message(error)) }
  }

  /** "Edit a video" on the home screen: choose the files first, then open an edit holding them. */
  const [briefing,setBriefing]=useState(false)
  const startFromFiles = async (brief: Brief | null = null) => {
    if (!isTauri()) { setNotice('Open MiniVidCut as a desktop app to choose files.'); return }
    let chosen: string | string[] | null
    try {
      chosen = await open({ title: 'Choose what to edit', multiple: true, filters: [{ name: 'Videos, sounds and pictures', extensions: [...VIDEO_TYPES, ...SOUND_TYPES, ...PICTURE_TYPES] }] })
    } catch (error) { setNotice(message(error)); return }
    const paths = chosen === null ? [] : Array.isArray(chosen) ? chosen : [chosen]
    if (!paths.length) return
    const title = nameFromVideo(paths[0].split(/[\\/]/).pop() ?? '')
    startEdit(title, brief ? setFormat(newEdit({ id: crypto.randomUUID(), name: title, now: Date.now() }), brief.format) : undefined)
    await addPaths(paths)
    const started = docRef.current
    if (brief && able.assistant.on && started) setFirstPass({ id: started.id, text: briefPrompt(brief) })
  }

  const useClips = async () => {
    if (runRef.current) { setNotice('Keep or discard the preview before changing media.'); return }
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
    if(hidden)return
    for (const media of doc?.media ?? []) {
      const key=doc?.id+':'+media.path
      if (media.kind === 'image' || peaksAsked.current.has(key) || !isTauri()) continue
      peaksAsked.current.add(key)
      const count = Math.min(4000, Math.max(800, Math.ceil(media.duration * (media.kind==="audio"?32:4))))
      void invoke<number[]>('audio_peaks', { path: media.path, duration: media.duration, count })
        .then(values => setPeaks(current => ({ ...current, [key]: values })))
        .catch(() => { peaksAsked.current.delete(key) })
    }
  }, [doc?.media,hidden])

  const transcribe = async (mediaId: string) => {
    if (runRef.current) { setNotice('Keep or discard this preview before transcribing.'); return }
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
  const total = screen ? editDuration(screen) : 0
  /** What is on screen: the preview draft while one is open, else the saved doc. Selection and words follow it. */
  const screenDoc = screen ?? doc
  const item = screenDoc ? findItem(screenDoc, selected) : undefined
  const top = screenDoc ? topVisualAt(screenDoc, time) : undefined
  /** The track new things go onto: the selected item's, else the one showing the picture, else the top one. */
  const targetTrack = (current: EditDocument) => (findItem(current,selected)?.track ?? topVisualAt(current,time)?.track ?? current.tracks[current.tracks.length - 1].id)
  const wordTrack = screenDoc ? (item?.track ?? top?.track ?? screenDoc.tracks.find(track => trackHasWords(screenDoc, track.id))?.id ?? screenDoc.tracks[screenDoc.tracks.length - 1].id) : ''
  const words = useMemo(() => screenDoc && wordTrack ? trackWords(screenDoc, wordTrack) : [], [screenDoc, wordTrack])
  const picked = wordSelection && wordSelection.track === wordTrack ? wordSelection : null

  /** The words picked, as the AI sees them: lines of one video's transcript, in that video's own time. */
  const aiSelection = useMemo((): AssistSelection | null => {
    if (!screenDoc || !picked) return null
    const first = words[Math.min(picked.anchor, picked.focus)]
    const last = words[Math.max(picked.anchor, picked.focus)]
    if (!first || !last) return null
    const clips = screenDoc.items.filter(isClip).filter(clip => clip.track === picked.track)
    const from = clips.find(clip => first.start >= clip.start - 1e-6 && first.start < clip.start + clip.length)
    if (!from) return null
    const to = clips.find(clip => clip.media === from.media && last.end > clip.start && last.end <= clip.start + clip.length + 1e-6) ?? from
    return {
      media: from.media,
      range: { start: timelineToSource(from, first.start), end: timelineToSource(to, Math.min(last.end, to.start + to.length)) },
      text: words.slice(Math.min(picked.anchor, picked.focus), Math.max(picked.anchor, picked.focus) + 1).map(word => word.text.trim()).join(' '),
    }
  }, [screenDoc, picked, words])

  // ----------------------------------------------------------------- actions
  const split = () => {
    const target = item && time > item.start && time < item.start + item.length ? item : top
    if (target) act('split', { item: target.id })
  }
  const cutWords = () => {
    const current = targetDoc()
    if (!current || !picked) return
    const range = selectionRange(words, picked.anchor, picked.focus)
    if (!range) return
    setWordSelection(null)
    applyEdit(rippleDelete(current, range), 'Cut words')
    seek(range.start)
  }
  const remove = () => {
    const current = targetDoc()
    if (!current) return
    if (picked) { cutWords(); return }
    if (!selected || !findItem(current, selected)) return
    if(chosenIds.length>1){
      applyEdit({...current,items:current.items.filter(i=>!chosenIds.includes(i.id))}, 'Delete')
      setMulti([])
    }else applyEdit(deleteItem(current, selected), 'Delete')
    setSelected(null)
  }
  /** Right-click on something on the timeline: select it and offer what can be done with it. */
  const openItemMenu = (event: React.MouseEvent) => {
    const id = (event.target as HTMLElement).closest<HTMLElement>('[data-item-id]')?.dataset.itemId
    const current = targetDoc()
    const target = id && current ? findItem(current, id) : undefined
    if (!id || !current || !target) return
    event.preventDefault()
    event.stopPropagation()
    select(id, false)
    const inside = time > target.start && time < target.start + target.length
    const name = isText(target) ? `Text “${target.text}”` : current.media.find(m => 'media' in target && m.id === target.media)?.name ?? 'Item'
    setMenu({ x: event.clientX, y: event.clientY, title: name, items: [
      { label: 'Split at playhead', icon: <Scissors size={14} />, shortcut: 'S', disabled: isText(target) || !inside, run: () => { const doc = targetDoc(); if (doc) applyEdit(splitAt(doc, id, time), 'Split') } },
      { label: 'Duplicate', icon: <CopyPlus size={14} />, run: () => {
        const doc = targetDoc()
        if (!doc) return
        const copy = duplicateItems(doc, [id])
        if (copy === doc) setNotice('Leave space after the item and unlock its track to duplicate it.')
        else applyEdit(copy, 'Duplicate')
      } },
      'separator',
      { label: 'Delete', icon: <Trash2 size={14} />, shortcut: 'Del', danger: true, run: () => { const doc = targetDoc(); if (doc) { applyEdit(deleteItem(doc, id), 'Delete'); setSelected(null) } } },
    ] })
  }
  const insertText = () => {
    const current = targetDoc()
    if (!current) return
    const added = addText(current, { track: targetTrack(current), start: time })
    if (!added) return
    applyEdit(added.doc, 'Text')
    
    setSelected(added.id)
  }
  const effect = (kind: EffectKind) => { const current = targetDoc(); if (current && selected) applyEdit(toggleEffect(current, selected, kind), 'Effect') }
  const transition = (kind: TransitionKind) => {
    const current = targetDoc()
    const target = current && selected ? findItem(current, selected) : undefined
    if (!current || !target || !isVisual(target)) return
    applyEdit(setTransition(current, target.id, target.transition?.kind === kind ? null : { kind, length: target.transition?.length ?? DEFAULT_TRANSITION }), 'Transition')
  }
  const place = (mediaId: string) => {
    const current = targetDoc()
    if (!current) return
    const placed = placeMedia(current, mediaId, { track: targetTrack(current), start: time })
    if (!placed) { setNotice('There is no room for that at the playhead. Move the playhead to a gap, unlock the track, or drop it on another track.'); return }
    applyEdit(placed.doc, 'Place media')
    setSelected(placed.id)
    // Say where it went: the playhead inside footage pushes it after that footage.
    const at = placed.doc.items.find(entry => entry.id === placed.id)
    const name = placed.doc.media.find(entry => entry.id === mediaId)?.name ?? 'File'
    if (at) hint(`Added ${name} at ${at.start.toFixed(2)} s. The edit is now ${editDuration(placed.doc).toFixed(2)} s.`)
  }
  const dropMedia = useCallback((mediaId: string, track: string, start: number) => {
    const current = targetDoc()
    const placed = current && placeMedia(current, mediaId, { track, start })
    if (!placed) { hint('That could not be placed there. Try the + on the file instead.'); return }
    applyEdit(placed.doc, 'Place media')
    setSelected(placed.id)
  }, [applyEdit, targetDoc, hint])
  const moveItem_ = useCallback((id: string, start: number, track: string, done: boolean) => {
    if (done) { history.current = closeRun(history.current); return }
    const current = targetDoc()
    if(!current)return
    const ids=selectionIds(current,multi.includes(id)?multi:[id])
    const source=findItem(current,id)
    if(source)applyEdit(ids.length>1?shiftItems(current,ids,start-source.start):moveItem(current,id,{start,track}),'Move','drag-'+id)
  }, [applyEdit,targetDoc,multi])
  const pickWord = useCallback((index: number, extend: boolean) => {
    setSelected(null)
    setWordSelection(current => extend && current && current.track === wordTrackRef.current ? { track: current.track, anchor: current.anchor, focus: index } : { track: wordTrackRef.current, anchor: index, focus: index })
  }, [])
  const wordTrackRef = useRef(wordTrack)
  wordTrackRef.current = wordTrack
  const selectMany = useCallback((ids: string[]) => {
    settings('')
    setMulti(ids)
    setSelected(ids[0] ?? null)
  }, [])
  const select = useCallback((id: string | null,more=false) => {
    settings('')
    
    setMulti(prev=>!id?[]:more?[...new Set([...prev,...(selected?[selected]:[]),id])]:prev.includes(id)&&prev.length>1?prev:[id])
    setSelected(id)
    if(id)setWordSelection(null)
  }, [selected])
  const moveTrack=(dir:number)=>{
    const current = targetDoc()
    if(!current||!currentTrack)return
    const at = current.tracks.findIndex(t=>t.id===currentTrack.id)
    if(at<0)return
    const tracks=[...current.tracks]
    const [moved]=tracks.splice(at,1)
    tracks.splice(at+dir,0,moved)
    applyEdit({...current,tracks},'Move track')
  }
  const chosenIds=useMemo(()=>screenDoc&&selected?selectionIds(screenDoc,multi.includes(selected)?multi:[selected]):[],[screenDoc,multi,selected])
  const addTrack_ = useCallback(() => { const current = targetDoc(); const added = current && addTrack(current); if (added) applyEdit(added.doc,'Add track') }, [applyEdit,targetDoc])
  const removeTrack_ = useCallback((id: string) => { const current = targetDoc(); if (current) applyEdit(removeTrack(current, id),'Remove track'); setSelected(null) }, [applyEdit,targetDoc])

  const previewStyle=(recipe:Recipe,picks?:Group[],target?:number)=>{
    if(!doc||!doc.items.length){setNotice('Add footage to the timeline first.');return}
    const groups=styleGroups(doc,recipe)
    const chosen=picks??groups
    try{
      let draft=styleDraft(doc,recipe,chosen,target)
      let note=''
      const music=draft.items.find(i=>i.kind==='audio'&&!mediaById(draft,i.media)?.transcript.length)
      if(chosen.includes('Pacing')&&recipe.beats){
        const source=music?.kind==='audio'?mediaById(draft,music.media):undefined
        const beats=source?detectBeats(peaks[doc.id+':'+source.path]??[],source.duration):[]
        if(beats.length&&music?.kind==='audio'){
          draft=alignCuts(draft,beats.filter(t=>t>=music.sourceStart&&t<music.sourceStart+music.length*(music.props?.rate??1)).map(t=>music.start+(t-music.sourceStart)/(music.props?.rate??1)))
          note='Nearby cuts aligned to detected beats.'
        }else note='No reliable beat grid. Using shot timing.'
      }
      pause()
      setProposal({base:doc,draft,recipe,picks:chosen,groups,target,name:recipe.name,note})
      setBefore(false)
      
      if(!picks)seek(Math.min(1,editDuration(draft)/2))
    }catch(error){setNotice(message(error))}
  }
  /** Keeps the previewed draft in this edit. The default fate of every preview (Phase 4). */
  /**
   * Shows a ready draft as a preview. With the assistant on it becomes an ordinary director
   * run (one keep/discard/compare, editable by hand); without it the proposal panel is used.
   */
  const showDraft=(draft:EditDocument,name:string)=>{
    if(runRef.current){setNotice('Keep or discard the current preview first.');return}
    if(docRef.current!==doc||!doc){setNotice('Edit changed. Try again.');return}
    pause();compare(false);setBefore(false)
    if(able.assistant.on&&!review&&director.present(draft,name)){return}
    setProposal({base:doc,draft,name})
  }
  const applyProposalHere=()=>{
    if(!proposal)return
    if(proposal.base!==docRef.current){setProposal(null);setNotice('Edit changed. Preview discarded.');return}
    commit(proposal.draft)
    setProposal(null)
  }
  /** The older fate, kept as an explicit choice: save the styled draft as a new edit and open it. */
  const applyProposal=async()=>{
    if(!proposal||proposal.base!==docRef.current||savingCopy.current)return
    const {draft,recipe}=proposal
    if(!recipe){commit(draft);setProposal(null);return}
    savingCopy.current=true
    const name=uniqueName(recipe?.name??proposal.name,list.map(m=>m.name))
    const copy=draftCopy(draft,name,crypto.randomUUID(),Date.now())
    try{
      await store.save(copy)
      setList(items=>upsertEditMeta(items,metaOf(copy)))
      if(docRef.current===proposal.base){setProposal(null);await open_(copy.id)}
    }catch{setNotice('Could not save the new edit. Your original is unchanged.')}
    finally{savingCopy.current=false}
  }
  const placeTake=async(path:string,credit?:string)=>{
    if(runRef.current){setNotice('Keep or discard the preview before adding a voiceover.');return}
    if(!doc||docRef.current!==doc)return
    try{
      const info=await invoke<MediaInfo>('probe_media',{path})
      if(docRef.current!==doc)throw Error('The active edit changed.')
      const media=addMedia(doc,credit?{...info,credit}:info)
      if(!media)throw Error('The media bin is full.')
      const track=addTrack(media.doc)
      if(!track)throw Error('Remove a track before placing narration.')
      const placed=placeMedia(track.doc,media.id,{start:time,track:track.id})
      if(!placed)throw Error('Voiceover could not be placed.')
      commit(placed.doc)
      select(placed.id)
    }catch(error){setNotice(message(error))}
  }
  const pickAsset:PickAsset=(tab,label)=>{
    const active=run?.draft??doc
    if(!active)return
    const focus=findItem(active,selected)
    const apply=(draft:EditDocument)=>applyEdit(draft,label)
    if(tab==='Captions'&&label==='SRT'){void exportSrt(active,wordTrack).catch(e=>setNotice(message(e)));return}
    if(tab==='Styles'){const recipe=recipes.find(r=>r.name===label);if(recipe){if(able.assistant.on){setLibrary(undefined);director.style(recipe,scope)}else previewStyle(recipe)}return}
    if(tab==='Audio'){place(label);return}
    if(tab==='Shapes'||tab==='Layers'){
      const kind=tab==='Shapes'?SHAPES.find(x=>x.label===label)?.kind:LAYER_EFFECTS.find(x=>x.label===label)?.kind
      if(kind)act(tab==='Shapes'?'add-shape':'add-layer',tab==='Shapes'?{shape:kind}:{effect:kind})
      return
    }
    if(tab==='Stickers'&&label.startsWith('assistant:')){
      if(run){setLibrary(undefined);director.report('Keep or discard the preview before requesting a custom sticker.');return}
      setLibrary(undefined);setProposal(null);seedPrompt('Sticker: '+label.slice(10));setAskSignal(v=>v+1);return
    }
    if(tab==='Stickers'&&label.startsWith('badge:')){
      try{
        const draft=badgeDraft(active,{symbol:'★',label:label.slice(6),color:'#245344',origin:'manual'},time)
        if(run){apply(draft);return}
        showDraft(draft,'Custom badge')
      }catch(error){setNotice(message(error))}
      return
    }
    if(tab==='Text'||tab==='Stickers'){
      if(tab==='Text'&&focus?.kind==='text'&&!focus.props?.sticker){
        apply(setProps(active,focus.id,{title:label}));return
      }
      const sticker=tab==='Stickers'
      const track=targetTrack(active)
      const clash=active.items.some(i=>i.kind==='text'&&i.track===track&&i.start<time+2.5&&i.start+i.length>time)
      const layer=clash?addTrack(active):null
      const added=addText(layer?.doc??active,{track:layer?.id??track,start:time},sticker?label:'Your title')
      if(!added)return
      const styled=setProps(added.doc,added.id,sticker?{sticker:label,x:28,y:-24,size:42,animation:'Pop'}:{title:label})
      if(!apply(styled))return
      select(added.id)
      seek(added.doc.items.find(i=>i.id===added.id)!.start+.36)
      return
    }
    const visual=focus&&isVisual(focus)?focus:topVisualAt(active,time)
    if(!visual){hint('Select a picture on the timeline first.');return}
    select(visual.id)
    if(tab==='Transitions'){
      const entry=TRANSITIONS.find(x=>x.label===label)
      if(!active.items.some(i=>i.track===visual.track&&isVisual(i)&&Math.abs(i.start+i.length-visual.start)<.001)){
        hint('Select the incoming shot at a cut between two pictures.');return
      }
      if(entry)apply(setTransition(active,visual.id,visual.transition?.kind===entry.kind?null:{kind:entry.kind,length:DEFAULT_TRANSITION}))
      seek(visual.start)
    }else if(tab==='Effects'){
      const entry=EFFECTS.find(x=>x.label===label)
      if(entry)apply(toggleEffect(active,visual.id,entry.kind))
    }else if(tab==='Captions'){
      const targets=new Set(captionTargets(active.items.filter(isClip).map(i=>i.id),focus?.id))
      apply({...active,items:active.items.map(i=>isClip(i)&&targets.has(i.id)?{...i,props:{...i.props,caption:label}}:i)})
      hint(targets.size===1&&active.items.filter(isClip).length>1?'Applied to the selected clip. Select nothing to apply it to every clip.':'')
      if(label!=='Off'&&!trackHasWords(active,visual.track))hint('Generate a transcript for this video to see captions.')
    }else apply(setProps(active,visual.id,{filter:label}))
  }
  const resizeItem_ = useCallback((id: string, edge: 'in' | 'out', at: number, done: boolean) => {
    if (done) { history.current = closeRun(history.current); return }
    const current = targetDoc()
    if (current) applyEdit(resizeItem(current, id, edge, at), 'Trim', `resize-${id}-${edge}`)
  }, [applyEdit, targetDoc])

  const adjustCanvas=(patch:Props,done:boolean)=>{
    if(done){endRun();return}
    const current=targetDoc()
    if(!current||!item)return
    const motion=item.props?.motion
    const at=Math.min(item.length,Math.max(0,time-item.start))
    const change=motion?.length?{motion:[...motion.filter(k=>Math.abs(k.at-at)>.015),{...position(item.props!,at),...patch}].sort((a,b)=>a.at-b.at)}:patch
    applyEdit(setProps(current,item.id,change),'Canvas','canvas-'+item.id)
  }
  // The axis follows the document the timeline draws (the preview draft while one is open).
  const axis = screenDoc ? timelineTotal(screenDoc) : 10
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
  /** `[` and `]`: trim the selected item's start or end to the playhead, like the toolbar buttons. */
  function trimEdge(edge: 'in' | 'out') {
    if (item) act(edge === 'in' ? 'trim-start' : 'trim-end', { item: item.id })
  }
  /** A word picked on a captions lane: shift extends, and Delete then cuts the words. */
  const pickOnLane = (track: string, start: number, extend: boolean) => {
    const list = screenDoc ? trackWords(screenDoc, track) : []
    const at = list.findIndex(w => Math.abs(w.start - start) < 1e-6)
    if (at < 0) return
    setSelected(null)
    setWordSelection(cur => extend && cur && cur.track === track ? { track, anchor: cur.anchor, focus: at } : { track, anchor: at, focus: at })
  }
  const pickedRange = picked && words[Math.min(picked.anchor, picked.focus)] && words[Math.max(picked.anchor, picked.focus)]
    ? { track: picked.track, start: words[Math.min(picked.anchor, picked.focus)].start, end: words[Math.max(picked.anchor, picked.focus)].end }
    : null
  /** Runs an editor action on the edit the person is looking at. The one way buttons, keys, the palette and the assistant change the timeline. */
  const act = (id: string, args: Args = {}) => {
    const current = targetDoc()
    if (!current) return false
    try {
      const done = runAction(id, { doc: current, time, selection: chosenIds.length ? chosenIds : selected ? [selected] : [] }, args)
      const applied = applyEdit(done.doc, done.label)
      const fresh = done.doc.items.find(entry => !current.items.some(old => old.id === entry.id))
      if (applied && fresh && (id === 'add-shape' || id === 'add-layer' || id === 'add-text')) { setSelected(fresh.id); setMulti([]) }
      if (applied && (id === 'delete' || id === 'delete-range')) { setSelected(null); setMulti([]) }
      return applied
    } catch (error) { setNotice(message(error)); return false }
  }
  const keymap = preferences.editKeys
  /** The palette's way in: asks for any value an action needs that was not given. */
  const runAsked = (id: string, args: Args = {}) => {
    const action = ACTIONS.find(entry => entry.id === id)
    if (!action) return false
    const given: Args = { ...args }
    for (const param of action.params) {
      if (param.optional || given[param.name] !== undefined) continue
      const answer = window.prompt(param.hint + (param.choices ? ` (${param.choices.join(', ')})` : ''))
      if (answer === null || !answer.trim()) return false
      given[param.name] = param.type === 'number' ? Number(answer) : param.type === 'flag' ? /^(true|on|yes)$/i.test(answer.trim()) : answer.trim()
    }
    return act(id, given)
  }
  const live = useRef({ runAsked, keymap, context: () => ({ doc: targetDoc() ?? ({ items: [], tracks: [], media: [] } as unknown as EditDocument), time, selection: chosenIds.length ? chosenIds : selected ? [selected] : [] }) })
  live.current = { runAsked, keymap, context: () => ({ doc: targetDoc() ?? ({ items: [], tracks: [], media: [] } as unknown as EditDocument), time, selection: chosenIds.length ? chosenIds : selected ? [selected] : [] }) }
  const hasDoc = !!doc
  useEffect(() => {
    if (hidden || !hasDoc) return
    setEditHost({ context: () => live.current.context(), run: (id, args) => live.current.runAsked(id, args), get keymap() { return live.current.keymap } })
    return () => setEditHost(null)
  }, [hidden, hasDoc])
  const keys = useRef({ undo, redo, remove, act, keymap, toggle: playback.toggle, seek, time })
  keys.current = { undo, redo, remove, act, keymap, toggle: playback.toggle, seek, time }
  useEffect(() => {
    if (hidden||review) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (isTextEditing(target)||target?.closest("input,select")) return
      const state = keys.current
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
        event.preventDefault()
        if(run)return
        if (key === 'y' || event.shiftKey) state.redo(); else state.undo()
        return
      }
      const bound = actionForKey(keyOf(event), state.keymap)
      if (bound && !(bound.id === 'delete' && picked) && !target?.closest(key.length === 1 && !event.ctrlKey && !event.metaKey ? 'button, select' : 'select')) {
        event.preventDefault()
        if (bound.id === 'delete') state.remove(); else state.act(bound.id)
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (key === 'delete' || key === 'backspace') { event.preventDefault(); state.remove() }
      else if (key === '?' && !target?.closest('select')) { event.preventDefault(); setHelp(open => !open) }
      else if (event.key === ' ' && !target?.closest('button, select, a, [role="tab"]')) { event.preventDefault(); if (!event.repeat) state.toggle() }
      else if (key === 'arrowleft' || key === 'arrowright') {
        if (target?.closest('input, select')) return
        event.preventDefault()
        state.seek(state.time + (key === 'arrowleft' ? -1 : 1) * (event.shiftKey ? 5 : 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hidden,review,!!run,!!picked])

  // ----------------------------------------------------------------- render
  const stage = screen?.format === 'landscape' ? 'landscape' : 'portrait'
  const fromClipsInfo = fromClips ? { name: fromClips.name } : null

  const crumbs = crumbHost && !hidden ? createPortal(
    <div className="edit-crumbs">
      {doc && <>
        <ProjectTitle name={doc.name} disabled={!!run||!!review} renameSignal={0} onRename={name => commit(setEditName(doc, name), 'rename')} />
        <button type="button" className="edit-crumb-pick" aria-label="Switch edit" aria-haspopup="menu"
          aria-expanded={switcher} onClick={() => setSwitcher(open => !open)}><ChevronDown size={14} aria-hidden="true" /></button>
      </>}
      {switcher && <div className="edit-switcher" role="menu" onMouseLeave={() => setSwitcher(false)}>
        {list.map(meta => <div key={meta.id} className={`edit-switcher-row${doc?.id === meta.id ? ' on' : ''}`}>
          {confirmDelete === meta.id
            ? <><span>Delete “{meta.name}”?</span>
              <button type="button" className="text-button" onClick={() => void removeEdit(meta.id)}>Delete</button>
              <button type="button" className="text-button" onClick={() => setConfirmDelete(null)}>Keep</button></>
            : <><button type="button" role="menuitem" onClick={() => { setSwitcher(false); if (doc?.id !== meta.id) void open_(meta.id) }}>{meta.name}</button>
              <button type="button" className="edit-tab-close" aria-label={`Delete ${meta.name}`} title="Delete this edit"
                onClick={() => setConfirmDelete(meta.id)}><X size={12} aria-hidden="true" /></button></>}
        </div>)}
        <button type="button" className="edit-switcher-new" onClick={() => { setSwitcher(false); setBriefing(true) }}>
          <Plus size={13} aria-hidden="true" /> New edit</button>
      </div>}
    </div>, crumbHost) : null

  const heading = titleHost && !hidden ? createPortal(<>
    {doc && saveState && (saveState === 'Retry save'
      ? <button className="text-button" onClick={flushPending}>Retry save</button>
      : <small className="edit-saved"><CheckCheck size={16} aria-hidden="true" /> {saveState}</small>)}
    {notice && <span className="edit-notice" role="status">{notice}
      <button type="button" className="icon-button compact" aria-label="Dismiss" onClick={() => setNotice('')}><X size={11} aria-hidden="true" /></button></span>}
    {doc && <span className="edit-head-bar" aria-hidden="true" />}
  </>, titleHost) : null

  const activeSelection=screen?findItem(screen,selected):undefined
  const scope=activeSelection&&isVisual(activeSelection)?activeSelection.id:undefined
  useEffect(()=>{if(!run&&!review)setNotice(msg=>msg.startsWith('Keep or discard the preview')||msg.startsWith('Resolve this preview')?'':msg)},[!!run,!!review])
  /** What the current preview changed, for timeline highlighting (Phase 3). Empty when nothing is being previewed. */
  const highlight=useMemo(()=>{
    if(review&&!before) return changedItemIds(review.base,review.draft)
    if(run&&!run.before) return changedItemIds(run.base,run.draft)
    return new Set<string>()
  },[review,before,run?.base,run?.draft,run?.before])
  /** Before/after for the selected item while a preview changed it: read-only, applies nothing. */
  const changeNotes=useMemo(()=>{
    if(!selected||!highlight.has(selected))return []
    const base=review&&!before?review.base:run&&!run.before?run.base:null
    const draft=review&&!before?review.draft:run&&!run.before?run.draft:null
    return base&&draft?describeChange(base,draft,selected):[]
  },[selected,highlight,review,before,run?.base,run?.draft,run?.before])
  const frameBand=run?.frame&&!run.before?{at:run.frame.at,until:run.frame.until}:null
  const timelinePeaks=useMemo(()=>doc?Object.fromEntries(doc.media.map(m=>[m.id,peaks[doc.id+':'+m.path]])):{},[doc,peaks])
  const toggleTrack=useCallback((id:string,key:'locked'|'hidden'|'muted')=>{
    const current=targetDoc()
    if(current)applyEdit({...current,tracks:current.tracks.map(t=>t.id===id?{...t,[key]:!t[key]}:t)},'Track')
  },[applyEdit,targetDoc])
  const keep=()=>{
    if(!run||run.stream||run.before||docRef.current!==run.base)return
    commit(run.draft)
    if(docRef.current!==run.draft){director.report('No changes were kept. Check locks or discard the preview.');return}
    director.add('✓ Kept '+run.label+' · '+preciseClock(editDuration(run.draft)))
    director.finish()
  }
  const [firstPass,setFirstPass]=useState<{id:string;text:string}|null>(null)
  const requestEdit=(text:string)=>{
    setLibrary(undefined)
    const command=text.toLowerCase().trim().replace(/[.!?]+$/, '')
    if(run&&/^(apply|keep)( it| this| this edit| edit| changes| this cut)?$/.test(command)){
      if(run.stream||run.before)director.report('Finish the preview and return to the edited view before keeping it.')
      else keep()
      return true
    }
    if(!run&&(command==='undo'||command==='redo')){
      if(command==='undo')undo()
      else redo()
      return true
    }
    return director.ask(text,scope)
  }
  useEffect(()=>{
    if(!firstPass)return
    // The brief belongs to the edit it was made for; if another edit is open now, drop it.
    if(doc&&doc.id!==firstPass.id){setFirstPass(null);return}
    if(!doc||adding||run||review||!doc.items.some(isClip))return
    setFirstPass(null)
    requestEdit(firstPass.text)
  })
  const panelDoc=run?.draft??doc
  const panelBlocked=!!(run?.stream||run?.before||((run||director.pins.length)&&(library==='Audio'||library==='Media'))||(!run&&director.pins.length&&library!=='Styles'))
  const bin=panelDoc?<EditLibrary panel={shelf} close={()=>setLibrary(undefined)} hideShelves={able.styles.on?[]:['Styles']} onRelink={media=>void relink(media)} commit={next=>{applyEdit(next,'Captions')}} key={panelDoc.id+String(hidden)} onTake={(path,credit)=>void placeTake(path,credit)} onStyle={able.assistant.on?recipe=>{setLibrary(undefined);director.style(recipe,scope)}:previewStyle} pick={pickAsset} doc={panelDoc} selectedItem={findItem(panelDoc,selected)??(shelf!=='Captions'?topVisualAt(panelDoc,time):undefined)} fromClips={fromClipsInfo} transcribing={transcribing} words={words} wordSelection={picked} time={time} adding={adding}
          onAddFiles={() => void addFiles()} onUseClips={() => void useClips()} onPlace={place}
          onRemoveMedia={id => {const current=targetDoc(); if(current)applyEdit(removeMedia(current, id), 'Remove media')}} onTranscribe={id => {if(run){setLibrary(undefined);director.report('Keep or discard this preview before transcribing.')}else void transcribe(id)}} onCancelTranscribe={cancelTranscribe}
          onEffect={effect} onTransition={transition} onWordClick={(idx,extend)=>{pickWord(idx,extend);seek(words[idx].start)}} onCutWords={cutWords}
          onAskAboutWords={() => {seedPrompt("");setAskSignal(value => value + 1);setLibrary(undefined)}} />:null
  const exportKey = actionHost && !hidden ? createPortal(<>
    {doc && (() => { const state = exportButton(exporting); return <button type="button" className={'button primary small edit-export' + (exporting === null ? '' : ' running')}
        title={able.renderer.why || undefined} disabled={((!total || !!review || !!run) && exporting === null) || !able.renderer.on || state.disabled}
        onClick={() => void render()}><ArrowUpFromLine size={16} aria-hidden="true" /> {state.label}
        {state.fill !== null && <i className="edit-export-fill" role="progressbar" aria-label="Export progress"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.fill} style={{ width: state.fill + '%' }} />}
        {state.fill === null && exporting !== null && <i className="edit-export-fill indeterminate" role="progressbar" aria-label="Export progress" style={{ width: '100%' }} />}</button> })()}
  </>, actionHost) : null

  return <section className={doc?"edits-view cut-mode-on":"edits-view"} hidden={hidden} aria-label="Edits" onContextMenu={openItemMenu}>
    {crumbs}
    {heading}
    {exportKey}
    {briefing&&<div className="edit-brief-backdrop" role="dialog" aria-modal="true" aria-label="Start a new edit" onKeyDown={e=>{if(e.key==='Escape')setBriefing(false)}}>
      <div className="edit-brief-dialog">
        <h2>New edit</h2>
        <p className="edit-hint">Tell the editor what you have in mind, then choose your videos. You can skip any of it.</p>
        <EditBrief assistant={able.assistant.on} adding={adding} onStart={brief=>{setBriefing(false);void startFromFiles(brief)}} onSkip={()=>{setBriefing(false);startEdit()}} />
        <button type="button" className="text-button" onClick={()=>setBriefing(false)}>Cancel</button>
      </div>
    </div>}

    {!doc
      ? <div className="edit-empty">
        <Film size={30} aria-hidden="true" />
        <h2>Edits</h2>
        <p>Cut, caption and polish videos on a timeline with tracks, with the AI doing the first pass. You stay in control of every change.</p>
        <EditBrief assistant={able.assistant.on} adding={adding} onStart={brief => void startFromFiles(brief)} onSkip={() => startEdit()} />
        <div className="tab-empty-actions">
          <button type="button" className="button outline" onClick={onOpenProjects}>Go home</button>
        </div>
      </div>
      : <>
        <EditRail tab={shelf} chat={able.assistant.on?()=>setLibrary(undefined):undefined} hide={able.styles.on?[]:['Styles']} choose={name=>{if(review){setNotice('Resolve this preview before using the library.');return}setLibrary(shelf===name&&able.assistant.on?undefined:name)}}/>

        <div className="edit-viewer">
          <div className="edit-panel-head preview-head">
            <b className="preview-name">{run?run.before?'Original':'● Live preview':'● Version '+(history.current.past.length+1)}</b>
            <PreviewActions d={director}/>
            {review && <span className="preview-draft">AI draft</span>}
            <div className="titlebar-space" />
            {!run&&!review&&<Choice inline label="Shape" icon={<RectangleHorizontal size={16} aria-hidden="true" />} value={doc.format}
              options={[{ value: 'landscape', label: '16:9' }, { value: 'portrait', label: '9:16' }]}
              onChange={format => { const current=targetDoc(); if(current)applyEdit(setFormat(current, format),'Shape') } } />}
            <Choice inline label="Guides" title="Guides on the preview" value={original ? 'compare' : guide}
              options={[...GUIDES.map(value => ({ value: value as string, label: GUIDE_LABELS[value] })), { value: 'compare', label: 'Compare' }]}
              onChange={v => { compare(v === 'compare'); if (v !== 'compare') guides(v as Guide) }} />
            <span className="edit-head-bar" aria-hidden="true" />
            <button type="button" className="icon-button" aria-label="Fullscreen" title="Fullscreen"
              onClick={e => void e.currentTarget.closest('.edit-viewer')?.querySelector('.edit-stage')?.requestFullscreen()}><Scan size={16} aria-hidden="true" /></button>
            <Menu label="More preview settings" className="ui-icon" items={[
              { label: guide === 'off' ? 'Show the safe area' : 'Hide the guides', run: () => guides(guide === 'off' ? 'safe' : 'off') },
              { label: original ? 'Stop comparing' : 'Compare with the original', run: () => compare(!original) },
            ]}><MoreHorizontal size={16} aria-hidden="true" /></Menu>
          </div>
          <div className={`edit-stage ${stage}`}>
            {!hidden&&screen&&<EditCanvas doc={screen} playback={playback} selected={review?undefined:item} original={original} onError={setNotice}
              guide={guide} resize={(scale,done)=>adjustCanvas({scale},done)} onChange={(x,y,done)=>adjustCanvas({x,y},done)}/>}
            {run?.frame&&!run.before&&<span className="cut-overlay">{run.frame.label}</span>}
          </div>
          <div className="cut-scrub">
            {run?.frame&&!run.before&&total>0&&<span style={{left:100*run.frame.at/total+'%',width:100*(run.frame.until-run.frame.at)/total+'%'}}/>}
            <input className="cut-seek" aria-label="Preview position" type="range" min={0} max={total} step={.01} value={Math.min(total,time)} style={{background:'linear-gradient(to right,var(--lime) '+(100*time/(total||1))+'%,#464744 0)'}} onChange={e=>seek(+e.target.value)}/></div>
          <div className="edit-transport">
            <span className="mono edit-clock"><span className="now">{preciseClock(time)}</span> <span className="total">/ {preciseClock(total)}</span></span>
            <div className="titlebar-space" />
            <div className="transport-keys">
              <button className="icon-button" aria-label="Go to start" title="Go to start" onClick={()=>{pause();seek(0)}}><SkipBack size={16} aria-hidden="true" /></button>
              <button className="icon-button" aria-label="Previous frame" title="Previous frame" onClick={()=>{pause();seek(time-1/30)}}><StepBack size={16} aria-hidden="true" /></button>
              <button type="button" className="icon-button play" aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)" disabled={total <= 0} onClick={playback.toggle}>
                {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}</button>
              <button className="icon-button" aria-label="Next frame" title="Next frame" onClick={()=>{pause();seek(time+1/30)}}><StepForward size={16} aria-hidden="true" /></button>
              <button className="icon-button" aria-label="Go to end" title="Go to end" onClick={()=>{pause();seek(total)}}><SkipForward size={16} aria-hidden="true" /></button>
            </div>
            <div className="titlebar-space" />
            <Choice inline label="Preview speed" title="Playback speed" value={playback.speed}
              options={[.5, 1, 1.5, 2].map(sp => ({ value: sp, label: sp + '×' }))} onChange={playback.setSpeed} />
            <span className="edit-head-bar" aria-hidden="true" />
            <span className="transport-volume" title="Monitor volume">
              <Volume2 size={16} aria-hidden="true" />
              <Range label="Monitor volume" min={0} max={1} step={.01} value={playback.volume} onChange={playback.setVolume} />
            </span>
          </div>
        </div>

        <div className="edit-side">
          <div className="cut-head"><strong>{able.assistant.on?'Edit with AI':'Library'}</strong><div className="titlebar-space"/>
          {able.assistant.on&&<button disabled={!!review} onClick={()=>setLibrary(library?undefined:'Media')}>{library?'Back to chat':'Media ('+doc.media.length+')'}</button>}
          {able.assistant.on&&<button disabled={!!run||!!review} onClick={()=>director.open('History')}>History</button>}
          <button title="Undo" aria-label="Undo" disabled={!!run||!!review||!history.current.past.length} onClick={undo}><Undo2 size={15}/></button>
          <button title="Redo" aria-label="Redo" disabled={!!run||!!review||!history.current.future.length} onClick={redo}><Redo2 size={15}/></button>
          {able.assistant.on&&<button disabled={!!run||!!review} aria-label="New chat" title="New chat" onClick={()=>{director.clear();resetChat(n=>n+1);select(null);setWordSelection(null);setLibrary(undefined)}}><SquarePen size={15}/></button>}</div>
          {!able.assistant.on&&<p className="edit-hint">{able.assistant.why}</p>}
          {review&&<div className="edit-panel-body studio-review">
            <h3>{review.name}</h3><b>Preview ready · {clock(editDuration(doc))} → {clock(editDuration(review.draft))}</b>
            {review.note&&<small>{review.note}</small>}
            {review.recipe&&<><small>{review.recipe.filter} · {review.recipe.title} · {review.recipe.transition} · {review.recipe.shot}s preset pacing</small>
            <label>Target duration <input type="number" min="1" max="3600" placeholder="Auto" value={review.target??''}
              onChange={e=>previewStyle(review.recipe!,review.picks,Math.max(0,Math.min(3600,Number(e.target.value)))||undefined)}/> s</label></>}
            {review.groups?.map(g=><Toggle key={g} label={g} on={!!review.picks?.includes(g)} onChange={on=>previewStyle(review.recipe!,on?[...review.picks!,g]:review.picks!.filter(x=>x!==g),review.target)} />)}
            <div className="edit-actions"><button className="button outline small" onClick={()=>setBefore(!before)}>{before?'Show draft':'Compare original'}</button>
            <button className="button primary small" disabled={review.picks?.length===0} onClick={applyProposalHere}>{review.recipe?'Apply style':'Apply changes'}</button>
            {review.recipe&&<button className="button outline small" disabled={review.picks?.length===0} onClick={()=>void applyProposal()}>Save as new edit</button>}</div>
            {review.recipe&&<small>Apply style keeps the draft in this edit. Save as new edit keeps both.</small>}
            <button className="text-button" onClick={()=>setProposal(null)}>Dismiss preview</button>
          </div>}
          {able.assistant.on&&<div className="assistant-body" hidden={!!review}>
          <EditAssistant director={{
            reset,revision:director.error||run,busy:!!run||!!director.pins.length,tools:director.tools&&!run&&!director.pins.length,
            panel:library?<>{panelBlocked&&<button className="button small outline" onClick={()=>setLibrary(undefined)}>Return to chat to resolve the preview or locks</button>}
            {run&&!panelBlocked&&<button className="button small outline" onClick={()=>setLibrary(undefined)}>{director.error||'Editing preview · Back to chat'}</button>}
            <div className="cut-panel" inert={panelBlocked}>{bin}</div></>:undefined,
            ask:requestEdit,
            chat:<Conversation d={director} doc={doc} scope={scope} keep={keep} styles={able.styles.on} add={()=>void addFiles()}/>,
            scope:<Scope d={director} doc={screen??doc} scope={scope} select={select} styles={able.styles.on}/>
          }} seed={seed} key={doc.id} onPreview={showDraft} onStyle={previewStyle} doc={doc} selected={selected} time={time} selection={aiSelection} focusSignal={askSignal}
            preferences={preferences} onPreferences={onPreferences} onOpenAiSettings={onOpenAiSettings}
            onClearSelection={() => setWordSelection(null)} onApply={next => { applyEdit(next, 'Assistant') }} />
          </div>}
          {!able.assistant.on&&!review&&<div className="cut-panel">{bin}</div>}
        </div>

        <div className="edit-inspect" aria-label="Inspector">
          <div className="edit-panel-head"><b>Inspector</b></div>
          {currentTrack&&<div className="edit-panel-body">
            <b>Track settings</b>
            <input key={currentTrack.id} defaultValue={currentTrack.name} aria-label="Track name" onBlur={e=>{const current=targetDoc();if(current)applyEdit(renameTrack(current,currentTrack.id,e.target.value),'Rename track')}}/>
            <button className="button outline small" disabled={trackIndex===doc.tracks.length-1} onClick={()=>moveTrack(1)}>Move up</button>
            <button className="button outline small" disabled={trackIndex===0} onClick={()=>moveTrack(-1)}>Move down</button>
          </div>}
          {!currentTrack&&!item&&<p className="edit-hint">Select a timeline item to adjust it.</p>}
          {!currentTrack&&item && <aside className="edit-inspector" aria-label="Inspector">
            <header className="edit-panel-head"><b>{item.kind === 'clip' ? 'Clip' : item.kind === 'image' ? 'Picture' : item.kind === 'audio' ? 'Sound' : item.kind === 'shape' ? 'Shape' : item.kind === 'layer' ? 'Effect layer' : 'Text'}</b>
              <small>{clock(item.start)} to {clock(item.start + item.length)}</small></header>
            {(time < item.start || time >= item.start + item.length) && <p className="edit-hint" role="status">
              The playhead is outside this {item.kind === 'clip' ? 'clip' : item.kind === 'image' ? 'picture' : item.kind === 'audio' ? 'sound' : 'text'}, but changes here still go to it.{' '}
              <button type="button" className="text-button" onClick={() => seek(item.start)}>Go to its start</button></p>}
            <div className="edit-fields">
              {item.kind === 'clip' && !!item.design?.length && <EditDesign key={doc.id+':'+item.id} layers={item.design} finish={endRun}
                change={(design,key) => {
                  const current=targetDoc(); if(current)applyEdit({...current,updatedAt:Date.now(),items:current.items.map(i=>i.id===item.id?{...i,design}:i)},'Design',key)
                }} />}
              {(item.kind === 'clip' || (item.kind === 'audio' && !item.loop)) && <>
                <div className="ui-field"><span>Starts at (s)</span>
                  <Figure label="Starts at, in seconds" value={item.start} min={0} decimals={2} step={0.1}
                    onChange={start=>{const current=targetDoc();if(current)applyEdit(moveItem(current,item.id,{start,track:item.track}),'Move','start-'+item.id)}} />
                </div>
                <div className="ui-field"><span>Length (s)</span>
                  <Figure label="Length in seconds" value={item.length} min={0.05} decimals={2} step={0.1}
                    onChange={length=>{const current=targetDoc();if(current)applyEdit(resizeItem(current,item.id,'out',item.start+length),'Trim','length-'+item.id)}} />
                </div>
              </>}
              {item.kind === 'image' && <div className="ui-field"><span>Shown for (s)</span>
                <Figure label="Image duration in seconds" value={item.length} min={0.05} decimals={2} step={0.1}
                  max={Math.min(3600,...doc.items.filter(i=>i.track===item.track && isVisual(i) && i.start>item.start).map(i=>i.start-item.start))}
                  onChange={length=>{const current=targetDoc();if(current)applyEdit({...current,updatedAt:Date.now(),items:current.items.map(i=>i.id===item.id?{...i,length}:i)},'Length','length-'+item.id)}} />
              </div>}
              {item.kind === 'audio' && item.loop && <div className="ui-field"><span>Music starts at (s)</span>
                <Figure label="Music offset in seconds" value={item.sourceStart % mediaById(doc,item.media)!.duration} min={0}
                  max={mediaById(doc,item.media)!.duration} decimals={2} step={0.1}
                  onChange={sourceStart=>{const current=targetDoc();if(current)applyEdit({...current,updatedAt:Date.now(),items:current.items.map(i=>i.id===item.id?{...i,sourceStart}:i)},'Offset','offset-'+item.id)}} />
              </div>}
              <AnalyzeItem key={'quick'+item.id} doc={screenDoc??doc} item={item} preview={(draft,name)=>{
                if(run){director.amend(draft,name);return}
                showDraft(draft,name)
              }}/>
              <EditInspector key={item.id} item={item} time={time} update={(props,key)=>{const current=targetDoc();if(current)applyEdit(setProps(current,item.id,props),'Inspector',key)}} seek={seek} finish={endRun}
                act={act}
                hear={isTauri()&&(item.kind==='clip'||item.kind==='audio')?(enhance)=>hearItem(screenDoc??doc,item,time,enhance):undefined}
                reset={()=>{const current=targetDoc();if(!current)return;const reset=setProps(current,item.id,{rate:1});applyEdit({...reset,items:reset.items.map(i=>i.id===item.id?{...i,props:i.props?.sticker?{sticker:i.props.sticker}:undefined}:i)},'Reset')}}/>
              {isVisual(item) && <>
                <fieldset className="effect-stack"><legend>Effects</legend>
                  {effectStack(item).map((entry, index, all) => <div key={entry.kind} className="effect-row">
                    <Toggle label={entry.label} on={entry.on} onChange={on => act('set-effect-state', { item: item.id, kind: entry.kind, on })} />
                    <span className="effect-tools">
                      <button type="button" className="icon-button" aria-label={`Move ${entry.label} earlier`} title="Earlier in the stack" disabled={index === 0} onClick={() => act('move-effect', { item: item.id, kind: entry.kind, direction: 'earlier' })}><ArrowUpFromLine size={13} aria-hidden="true" /></button>
                      <button type="button" className="icon-button" aria-label={`Move ${entry.label} later`} title="Later in the stack" disabled={index === all.length - 1} onClick={() => act('move-effect', { item: item.id, kind: entry.kind, direction: 'later' })}><ArrowDownToLine size={13} aria-hidden="true" /></button>
                      <button type="button" className="icon-button" aria-label={`Remove ${entry.label}`} title="Remove this effect" onClick={() => act('set-effect', { item: item.id, kind: entry.kind, on: false })}><Trash2 size={13} aria-hidden="true" /></button>
                    </span>
                    <Slider label="Strength" shown={entry.amount + '%'} min={0} max={100} step={1} value={entry.amount} disabled={!entry.on}
                      onChange={amount => act('set-effect-state', { item: item.id, kind: entry.kind, amount })} />
                  </div>)}
                  <Choice bare label="Add an effect" value="" options={[{ value: '', label: 'Add an effect…' }, ...EFFECTS.filter(entry => !item.effects.includes(entry.kind)).map(entry => ({ value: entry.kind as string, label: entry.label }))]}
                    onChange={kind => { if (kind) act('set-effect', { item: item.id, kind, on: true }) }} />
                </fieldset>
                <fieldset disabled={item.start <= 0}><legend>Transition in</legend>
                  <Choice bare label="Transition" value={item.transition?.kind ?? ''}
                    options={[{ value: '', label: 'None (straight cut)' }, ...TRANSITIONS.map(entry => ({ value: entry.kind as string, label: entry.label }))]}
                    onChange={value => {
                      const kind = value as TransitionKind | ''
                      const current=targetDoc(); if(current)applyEdit(setTransition(current, item.id, kind ? { kind, length: item.transition?.length ?? DEFAULT_TRANSITION } : null),'Transition')
                    }} />
                  {item.transition && <Slider label="Length" shown={item.transition.length.toFixed(1) + ' s'} min={MIN_TRANSITION} max={MAX_TRANSITION} step={0.1}
                    value={item.transition.length} onChange={length => {const current=targetDoc();if(current)applyEdit(setTransition(current, item.id, { kind: item.transition!.kind, length }),'Transition',`transition-${item.id}`)}} />}
                  {item.start <= 0 && <p className="edit-hint">Nothing comes before this picture.</p>}
                </fieldset>
              </>}
              {isText(item) && <>
                <label>Text<textarea rows={3} maxLength={200} value={item.text} onChange={event => {const current=targetDoc();if(current)applyEdit(updateText(current, item.id, { text: event.target.value }),'Text',`text-${item.id}`)}} onBlur={endRun} /></label>
                {item.props?.sticker==='Alpine stamp'&&<small className="edit-hint">The first line goes above the mountain and the second below it.</small>}
                <div className="ui-field"><span>Starts at (s)</span>
                  <Figure label="Starts at, in seconds" value={item.start} min={0} decimals={1} step={0.1}
                    onChange={start => {const current=targetDoc();if(current)applyEdit(updateText(current, item.id, { start }),'Text',`start-${item.id}`)}} /></div>
                <div className="ui-field"><span>Shown for (s)</span>
                  <Figure label="Shown for, in seconds" value={item.length} min={0.2} max={3600} decimals={1} step={0.1}
                    onChange={length => {const current=targetDoc();if(current)applyEdit(updateText(current, item.id, { length }),'Text',`length-${item.id}`)}} />
                  {overhang(doc, item) > 0.05 && <p className="edit-hint" role="status">This ends {overhang(doc, item).toFixed(1)} s after the last picture, so the edit runs {overhang(doc, item).toFixed(1)} s longer.</p>}</div>
              </>}
              {isShape(item) && <fieldset><legend>Shape</legend>
                <Choice bare label="Shape" value={item.shape} options={SHAPES.map(entry => ({ value: entry.kind as string, label: entry.label }))} onChange={shape => act('edit-shape', { item: item.id, shape })} />
                <label className="studio-choice">Fill<input type="color" value={item.fill.kind === 'solid' ? item.fill.color : item.fill.from} onChange={event => act('edit-shape', { item: item.id, color: event.target.value })} /></label>
                <Toggle label="Gradient" on={item.fill.kind === 'gradient'} onChange={on => act('edit-shape', { item: item.id, color2: on ? '#d28bff' : 'none' })} />
                {item.fill.kind === 'gradient' && <>
                  <label className="studio-choice">Second colour<input type="color" value={item.fill.to} onChange={event => act('edit-shape', { item: item.id, color2: event.target.value })} /></label>
                  <Slider label="Angle" shown={Math.round(item.fill.angle) + '°'} min={-180} max={180} step={5} value={item.fill.angle} onChange={angle => act('edit-shape', { item: item.id, angle })} />
                </>}
                <Slider label="Width %" shown={String(Math.round(item.width))} min={2} max={200} step={1} value={item.width} onChange={width => act('edit-shape', { item: item.id, width })} />
                <Slider label="Height %" shown={String(Math.round(item.height))} min={2} max={200} step={1} value={item.height} onChange={height => act('edit-shape', { item: item.id, height })} />
                {(item.shape === 'polygon' || item.shape === 'star') && <Slider label={item.shape === 'star' ? 'Points' : 'Sides'} shown={String(item.sides)} min={3} max={12} step={1} value={item.sides} onChange={sides => act('edit-shape', { item: item.id, sides })} />}
                {item.shape === 'rectangle' && <Slider label="Rounded corners" shown={Math.round(item.corner) + '%'} min={0} max={50} step={1} value={item.corner} onChange={corner => act('edit-shape', { item: item.id, corner })} />}
                <Slider label="Outline" shown={String(Math.round(item.stroke?.width ?? 0))} min={0} max={40} step={1} value={item.stroke?.width ?? 0} onChange={outlineWidth => act('edit-shape', { item: item.id, outlineWidth })} />
                {item.stroke && <label className="studio-choice">Outline colour<input type="color" value={item.stroke.color} onChange={event => act('edit-shape', { item: item.id, outline: event.target.value })} /></label>}
              </fieldset>}
              {isLayer(item) && <fieldset><legend>Effect layer</legend>
                <Choice bare label="Effect" value={item.effect} options={LAYER_EFFECTS.map(entry => ({ value: entry.kind as string, label: entry.label }))} onChange={effect => act('edit-layer', { item: item.id, effect })} />
                <Slider label="Strength" shown={Math.round(item.amount) + '%'} min={0} max={100} step={1} value={item.amount} onChange={amount => act('edit-layer', { item: item.id, amount })} />
                <p className="edit-hint">Changes everything beneath it on the timeline for as long as it lasts.</p>
              </fieldset>}
              {(isShape(item) || isLayer(item)) && <>
                <div className="ui-field"><span>Starts at (s)</span>
                  <Figure label="Starts at, in seconds" value={item.start} min={0} decimals={1} step={0.1} onChange={start => act('move', { item: item.id, start })} /></div>
                <div className="ui-field"><span>Lasts (s)</span>
                  <Figure label="Lasts, in seconds" value={item.length} min={0.2} max={3600} decimals={1} step={0.1} onChange={length => act('set-length', { item: item.id, length })} /></div>
              </>}
              {item.kind === 'audio' && <p className="edit-hint">{mediaById(doc, item.media)?.name}. Drag it on the timeline to place it; Delete removes it.</p>}
              <div className="edit-actions">
                {isClip(item) && !item.props?.muted && <button type="button" className="button outline small" title="Put this clip's sound on its own audio item" onClick={() => act('separate-audio', { item: item.id })}><Music2 size={13} aria-hidden="true" /> Separate audio</button>}
                {!isText(item) && <button type="button" className="button outline small" onClick={split}><Scissors size={13} aria-hidden="true" /> Split here</button>}
                <button type="button" className="button outline small" onClick={remove}><Trash2 size={13} aria-hidden="true" /> Delete</button>
              </div>
            </div>
          </aside>}
        </div>

        <div className="edit-bottom" inert={!!review}>
          <div className="edit-toolbar" role="toolbar" aria-label="Edit tools">
            <div className="pane-tabs" role="tablist" aria-label="Bottom pane">
              <button type="button" role="tab" aria-selected={pane==='timeline'} onClick={()=>setPane('timeline')}><GanttChart size={14} aria-hidden="true" /> Timeline</button>
              <button type="button" role="tab" aria-selected={pane==='transcript'} onClick={()=>{setPane('transcript');director.open('Transcript')}}><FileText size={14} aria-hidden="true" /> Transcript</button>
            </div>
            <span className="edit-head-bar" aria-hidden="true" />
            <span className="tool-mode" aria-hidden="true"><MousePointer2 size={16} /><ChevronDown size={13} /></span>
            <button type="button" className="icon-button" aria-label="Undo" title={`Undo (Ctrl Z) · ${history.current.past.length} step${history.current.past.length === 1 ? '' : 's'} back`} disabled={history.current.past.length === 0} onClick={undo}><Undo2 size={16} aria-hidden="true" /></button>
            <button type="button" className="icon-button" aria-label="Redo" title="Redo (Ctrl Shift Z)" disabled={history.current.future.length === 0} onClick={redo}><Redo2 size={16} aria-hidden="true" /></button>
            <span className="edit-head-bar" aria-hidden="true" />
            <button type="button" className="tool-text" onClick={split} disabled={!top && !item} title="Split at the playhead (S)"><Scissors size={16} aria-hidden="true" /> Split</button>
            <button type="button" className="icon-button" aria-label={picked ? 'Cut the selected words' : 'Delete'} disabled={!selected && !picked} onClick={remove} title={picked ? 'Cut the selected words (Delete)' : 'Delete and close the gap (Delete)'}><Trash2 size={16} aria-hidden="true" /></button>
            {chosenIds.length>1&&<span className="edit-count" role="status">{chosenIds.length} selected</span>}
            <button type="button" className="icon-button" aria-label="Duplicate" title="Duplicate the selection" disabled={!item}
              onClick={()=>act('duplicate')}><CopyPlus size={16} aria-hidden="true" /></button>
            <span className="edit-head-bar" aria-hidden="true" />
            <button type="button" className="icon-button" aria-label="Trim to the playhead" title="Trim the start to the playhead" disabled={!item}
              onClick={()=>act('trim-start',{item:item!.id})}><Crop size={16} aria-hidden="true" /></button>
            <button type="button" className="icon-button" aria-label="Trim the end to the playhead" title="Trim the end to the playhead" disabled={!item}
              onClick={()=>act('trim-end',{item:item!.id})}><Gauge size={16} aria-hidden="true" /></button>
            <button type="button" className="icon-button" aria-label="Add a marker at the playhead" title="Add a marker at the playhead (M)" onClick={()=>act('add-marker')}><Flag size={16} aria-hidden="true" /></button>
            <button type="button" className="icon-button" aria-label="Add text at the playhead" title="Add text at the playhead" onClick={insertText}><DiamondPlus size={16} aria-hidden="true" /></button>
            <PinChips d={director} doc={screen??doc} />
            <span className="edit-head-bar" aria-hidden="true" />
            <button type="button" className="tool-ai" onClick={()=>{seedPrompt('Tighten this edit');setAskSignal(v=>v+1)}} title="Ask the AI to tighten this edit"><Sparkles size={16} aria-hidden="true" /> <b>Tighten</b></button>
            <div className="titlebar-space" />
            <button type="button" className="icon-button" aria-label="Snap to neighbours" aria-pressed={snap}
              title={snap ? 'Snapping is on' : 'Snapping is off'} onClick={() => setSnap(on => !on)}><Magnet size={16} aria-hidden="true" /></button>
            <button type="button" className="icon-button" aria-label={item && chosenIds.length > 1 ? (item.link ? 'Unlink the selection' : 'Link the selection') : 'Link the selection'}
              title="Link the selected clips so they move together" disabled={!item || chosenIds.length < 2}
              onClick={()=>act('link')}><Link2 size={16} aria-hidden="true" /></button>
            <span className="edit-head-bar" aria-hidden="true" />
            <button type="button" className="icon-button" aria-label="Zoom out" title="Zoom out (Ctrl and scroll)" disabled={view.zoom <= 1} onClick={() => zoomBy(1 / ZOOM_STEP)}><Minus size={16} aria-hidden="true" /></button>
            <Range label="Timeline zoom" min={1} max={MAX_TIMELINE_ZOOM} step={.01} value={view.zoom}
              onChange={zoom => setView(v => ({ ...v, zoom }))} />
            <button type="button" className="icon-button" aria-label="Zoom in" title="Zoom in (Ctrl and scroll)" disabled={view.zoom >= MAX_TIMELINE_ZOOM} onClick={() => zoomBy(ZOOM_STEP)}><Plus size={16} aria-hidden="true" /></button>
            <button type="button" className="icon-button" aria-label="Fit the whole edit" title="Fit the whole edit" onClick={()=>setView({start:0,zoom:1})}><FoldHorizontal size={16} aria-hidden="true" /></button>
            <span className="edit-head-bar" aria-hidden="true" />
            <button type="button" className="icon-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" aria-expanded={help} onClick={()=>setHelp(open=>!open)}>?</button>
            <button type="button" className="icon-button" aria-label="Track settings" title="Settings for the track holding the playhead"
              onClick={()=>{const track = item ? item.track : doc.tracks[0]?.id; if (track) { settings(track); setSelected(null) }}}><Settings2 size={16} aria-hidden="true" /></button>
          </div>
          {help&&<div className="edit-help" role="dialog" aria-label="Keyboard shortcuts">
            <strong>Shortcuts</strong>
            <dl>
              <dt>Space</dt><dd>Play or pause</dd>
              <dt>← →</dt><dd>Step 1 s (Shift 5 s)</dd>
              <dt>S</dt><dd>Split at the playhead</dd>
              <dt>[ and ]</dt><dd>Trim the start or end to the playhead</dd>
              <dt>Delete</dt><dd>Delete the selection, or cut picked words</dd>
              <dt>Ctrl Z / Ctrl Shift Z</dt><dd>Undo / redo (not during a preview)</dd>
              <dt>Shift click</dt><dd>Extend a word or item selection</dd>
              <dt>Ctrl scroll</dt><dd>Zoom the timeline</dd>
              <dt>?</dt><dd>Show or hide this list</dd>
            </dl>
            <button type="button" className="text-button" onClick={()=>setHelp(false)}>Close</button>
          </div>}
          <span className="sr-only" role="status" aria-live="polite">{run?.frame&&!run.before?run.frame.label:''}</span>
          {changeNotes.length>0&&<div className="edit-diff" role="status" aria-live="polite"><strong>Changed by the preview</strong>{changeNotes.map(note=><span key={note}>{note}</span>)}</div>}
          {(pane==='transcript'||run)&&<div className={'cut-dock'+(pane==='transcript'?' only-words':'')}><Strip only={pane==='transcript'} key={doc.id} d={director} doc={screen??doc} scope={scope} styles={able.styles.on} select={select} history={history.current.past} add={()=>void addFiles()} transcribe={id=>void transcribe(id)} picked={pickedRange} onPickWord={(start,extend)=>{const at=words.findIndex(w=>Math.abs(w.start-start)<1e-6);if(at>=0)pickWord(at,extend)}}/></div>}
          {!hidden&&pane==='timeline'&&<EditTimeline key="edit-timeline" missing={missing} onRelink={id=>{const m=doc.media.find(x=>x.id===id);if(m)void relink(m)}} onPickWord={pickOnLane} picked={pickedRange} changed={highlight} frame={frameBand} multi={chosenIds} snap={snap} onTrack={id=>{settings(id);setSelected(null)}} onToggle={toggleTrack} doc={screen??doc} time={time} view={view} selected={selected} peaks={timelinePeaks} transcribing={transcribing}
            onView={setView} onSeek={seek} onSelect={select} onMove={moveItem_} onResize={resizeItem_} onDropMedia={dropMedia}
            onAddTrack={addTrack_} onRemoveTrack={removeTrack_} onTranscribe={id => void transcribe(id)}
            onSelectMany={selectMany} onMarker={(id,what)=>{const marker=doc.markers?.find(m=>m.id===id);if(!marker)return;if(what==='remove')act('remove-marker',{id});else{const label=window.prompt('Marker name',marker.label);if(label!==null)act('rename-marker',{at:marker.at,label:label.trim()})}}} />}
        </div>
      </>}
    <ContextMenu menu={menu} onClose={() => setMenu(null)} />
  </section>
}
