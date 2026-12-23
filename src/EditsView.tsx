import { useEditSpeech } from './useEditSpeech'
import { attachSpeech, lookOf, placeTitle, setLook, type InspectorTab } from './edit-workspace'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { X } from 'lucide-react'
import { EditAssistant } from './EditAssistant'
import { EditLibrary, type WordSelection } from './EditLibrary'
import { routeEdit, describeChange } from './edit-director'
import { EditTimeline, timelineTotal, type TimelineView } from './EditTimeline'
import { ContextMenu, type MenuState } from './ContextMenu'
import { captionTargets } from './edit-tiles'
import {
  DEFAULT_TRANSITION, EFFECTS, editDuration, findItem, isClip, isVisual, LAYER_EFFECTS, SHAPES,
  mediaById, newEdit, removeMedia,
  setEditName, setFormat, setTransition, toggleEffect, topVisualAt,
  trackHasWords, trackWords, TRANSITIONS,
  type EditDocument, type EditMeta,
} from './edit-doc.ts'
import { editCapabilities } from './edit-capabilities.ts'
import {exportSrt} from './EditAnalysis'
import {GUIDES,type Guide} from './edit-guides'
import {briefPrompt,type Brief} from './edit-brief'
import {EditRail,type Shelf,type PickAsset} from './EditShelf'
import {recipes,styleDraft,styleGroups,draftCopy,type Recipe,type Group} from './edit-styles'
import {alignCuts,detectBeats} from './edit-analysis'
import {selectionIds} from './edit-precision'
import { setProps } from './edit-render'
import { useDirector } from './useDirector'
import { Conversation, Scope, Strip } from './EditDirector'
import { nameFromVideo, uniqueName } from './projects.ts'
import type { CaptionCue } from './captions'
import type { Preferences } from './preferences'
import { useEditSession } from './edits/useEditSession.ts'
import { useEditKeys } from './edits/useEditKeys.ts'
import { useEditExport } from './edits/useEditExport.ts'
import { useTimelineActions } from './edits/useTimelineActions'
import { useEditMedia, useMediaPeaks, useMissingMedia } from './edits/useEditMedia.ts'
import { EditInspectorPane } from './edits/EditInspectorPane'
import { EditToolbar, ShortcutsHelp } from './edits/EditToolbar'
import { EditCrumbs, EditSaveState, ExportButton } from './edits/EditTitleBar'
import { EditViewer } from './edits/EditViewer'
import { StyleReview, type Proposal } from './edits/StyleReview'
import { EditEmpty, NewEditDialog } from './edits/EditStart'
import { fileName, MEDIA_TYPES, message, preciseClock } from './edits/edits-format.ts'
import { assistSelection, changedItemIds, nextMulti, pickedRangeOf, pickWordAt, zoomViewBy } from './edits/edit-selection.ts'

/** A video open in Clips that Edits can bring in, with the words already heard there. */
export type FromClips = { path: string; name: string; duration: number; width: number; height: number; previewPath: string; transcript: CaptionCue[] }

/**
 * Something the home screen asked for. `token` rises each time so the same
 * request can be made twice; nothing happens until it changes.
 */
export type EditAsk = { kind: 'new' } | { kind: 'open'; id: string } | { kind: 'delete'; id: string } | { kind: 'clip'; draft: EditDocument }
export type EditRequest = EditAsk & { token: number }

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
  const [notice, setNotice] = useState('')
  const [menu, setMenu] = useState<MenuState>(null)
  const [inspecting, inspect] = useState<InspectorTab>()
  // A hint about a refused or impossible step. It goes away when a later change goes through.
  const hintRef = useRef('')
  const hint = useCallback((text: string) => { hintRef.current = text; setNotice(text) }, [])
  const [selected, setSelected] = useState<string | null>(null)
  const [multi,setMulti]=useState<string[]>([])
  const [trackId,settings]=useState('')
  const [wordSelection, setWordSelection] = useState<(WordSelection & { track: string }) | null>(null)
  const [view, setView] = useState<TimelineView>({ zoom: 1, start: 0 })
  /** A newly shown edit starts with nothing selected and the whole timeline in view. */
  const fresh = useCallback(() => { setSelected(null); setWordSelection(null); setView({ zoom: 1, start: 0 }) }, [])
  const { list, doc, docRef, saveState, history, commit, endRun, rewrite, undo, redo, flushPending, open: open_, startEdit, removeEdit: dropEdit, saveNew } = useEditSession({ hint, hintRef, setNotice, onList, fresh })
  const trackIndex=doc?.tracks.findIndex(t=>t.id===trackId)??-1
  const currentTrack=doc?.tracks[trackIndex]
  useEffect(()=>{setMulti([]);settings('')},[doc?.id])
  const [switcher,setSwitcher]=useState(false)
  /** The magnet in the timeline toolbar: on, an item settles against its neighbours. */
  const [snap, setSnap] = useState(true)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [seed,seedPrompt]=useState('')
  const [askSignal, setAskSignal] = useState(0)
  const [guide,setGuide]=useState<Guide>(()=>{try{const saved=localStorage.getItem('edits-guide');return (GUIDES as readonly string[]).includes(saved??'')?saved as Guide:'off'}catch{return 'off'}})
  const guides=(next:Guide)=>{setGuide(next);try{localStorage.setItem('edits-guide',next)}catch{/* a preference only */}}
  const [original,compare]=useState(false)
  const able = useMemo(() => editCapabilities(preferences, { desktop: isTauri() }), [preferences])
  const [library,setLibrary]=useState<Shelf>()
  /** The panel open beside the player: the chat when the assistant is on, otherwise the library. */
  const shelf=library??(able.assistant.on?undefined:'Media')

  const [proposal,setProposal]=useState<Proposal|null>(null)
  const [before,setBefore]=useState(false)
  const savingCopy=useRef(false)
  const [help,setHelp]=useState(false)
  /** The scene strip above the timeline in AI mode; collapsed it gives the timeline the room. */
  /** What the bottom pane shows: the timeline, or the words of the speech to pick and cut. */
  const [pane,setPane]=useState<'timeline'|'transcript'>('timeline')
  const review=proposal?.base===doc?proposal:null
  const peaks = useMediaPeaks(doc, hidden)
  const missing = useMissingMedia(doc, hidden)
  // The director stays live in Manual mode too, so a preview can be hand-edited there;
  // `ai` only decides which chrome is shown. It still pauses while a proposal is reviewed.
  const director=useDirector(doc,review&&!before?review.draft:doc,able.assistant.on&&!review,able.styles.on,hidden,peaks)
  const {screen,playback,run}=director
  useEffect(()=>{setLibrary(undefined)},[doc?.id,review,!!run])
  useEffect(()=>{if(proposal&&proposal.base!==doc)setProposal(null)},[doc,proposal])
  const { time, playing, seek, pause } = playback
  const { exporting, render } = useEditExport({ doc, able, preferences, pause, setNotice })

  const { transcribing, queueImports, transcribe, cancelTranscribe } = useEditSpeech({
    doc, automatic: preferences.autoTranscribe && isTauri(), defer: !!run || !!review || adding,
    listen: onTranscribe, stop: onCancelTranscribe, report: setNotice,
    accept: ({ edit, source }, cues) => rewrite(snapshot => attachSpeech(snapshot, edit, source, cues)),
  })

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

  useEffect(() => { if (hidden) pause() }, [hidden, pause])

  const removeEdit = async (id: string) => {
    setConfirmDelete(null)
    await dropEdit(id)
  }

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
      queueImports(null, request.draft)
      seek(0)
      flushPending()
    }
    else if (request.kind === 'open') { if (docRef.current?.id !== request.id) void open_(request.id) }
    else void removeEdit(request.id)
  }, [request])

  /** "Edit a video" on the home screen: choose the files first, then open an edit holding them. */
  const [briefing,setBriefing]=useState(false)
  const startFromFiles = async (brief: Brief | null = null) => {
    if (!isTauri()) { setNotice('Open MiniVidCut as a desktop app to choose files.'); return }
    let chosen: string | string[] | null
    try {
      chosen = await open({ title: 'Choose what to edit', multiple: true, filters: [{ name: 'Videos, sounds and pictures', extensions: MEDIA_TYPES }] })
    } catch (error) { setNotice(message(error)); return }
    const paths = chosen === null ? [] : Array.isArray(chosen) ? chosen : [chosen]
    if (!paths.length) return
    const title = nameFromVideo(fileName(paths[0]) ?? '')
    startEdit(title, brief ? setFormat(newEdit({ id: crypto.randomUUID(), name: title, now: Date.now() }), brief.format) : undefined)
    await addPaths(paths, true)
    const started = docRef.current
    if (brief && able.assistant.on && started) setFirstPass({ id: started.id, text: briefPrompt(brief) })
  }

  // ----------------------------------------------------------------- derived
  const total = screen ? editDuration(screen) : 0
  /** What is on screen: the preview draft while one is open, else the saved doc. Selection and words follow it. */
  const screenDoc = screen ?? doc
  const item = screenDoc ? findItem(screenDoc, selected) : undefined
  // Seek after playback has adopted the new duration, including drops past the old end.
  const reveal = useRef<string | null>(null)
  useEffect(() => {
    if (!item || reveal.current !== item.id) return
    reveal.current = null
    seek(item.start + (item.kind === 'text' ? Math.min(.36, item.length / 2) : 0))
  }, [item, seek])
  const top = screenDoc ? topVisualAt(screenDoc, time) : undefined
  /** The track new things go onto: the selected item's, else the one showing the picture, else the top one. */
  const targetTrack = (current: EditDocument) => (findItem(current,selected)?.track ?? topVisualAt(current,time)?.track ?? current.tracks[current.tracks.length - 1].id)
  const wordTrack = screenDoc ? (item?.track ?? top?.track ?? screenDoc.tracks.find(track => trackHasWords(screenDoc, track.id))?.id ?? screenDoc.tracks[screenDoc.tracks.length - 1].id) : ''
  const words = useMemo(() => screenDoc && wordTrack ? trackWords(screenDoc, wordTrack) : [], [screenDoc, wordTrack])
  const picked = wordSelection && wordSelection.track === wordTrack ? wordSelection : null

  /** The words picked, as the AI sees them: lines of one video's transcript, in that video's own time. */
  const aiSelection = useMemo(() => assistSelection(screenDoc, picked, words), [screenDoc, picked, words])

  // ----------------------------------------------------------------- actions
  const select = useCallback((id: string | null,more=false) => {
    settings('')

    setMulti(prev=>nextMulti(prev,id,more,selected))
    setSelected(id)
    if(id)setWordSelection(null)
  }, [selected])
  const { addPaths, relink, addFiles, addFromClips, placeTake } = useEditMedia({ doc, docRef, previewing: () => !!runRef.current, commit, queueImports, setNotice, setAdding, fromClips, time, select })
  const pickWord = useCallback((index: number, extend: boolean) => {
    setSelected(null)
    setWordSelection(current => pickWordAt(current, wordTrackRef.current, index, extend))
  }, [])
  const wordTrackRef = useRef(wordTrack)
  wordTrackRef.current = wordTrack
  const selectMany = useCallback((ids: string[]) => {
    settings('')
    setMulti(ids)
    setSelected(ids[0] ?? null)
  }, [])
  const chosenIds=useMemo(()=>screenDoc&&selected?selectionIds(screenDoc,multi.includes(selected)?multi:[selected]):[],[screenDoc,multi,selected])
  const { act, runAsked, split, remove, openItemMenu, insertText, place, dropMedia, moveItem_, addTrack_, removeTrack_, resizeItem_, adjustCanvas, toggleTrack } = useTimelineActions({
    targetDoc, applyEdit, time, item, top, picked, words, selected, multi, chosenIds, setSelected, setMulti, setWordSelection, setNotice, hint, seek, history, endRun, select, reveal, targetTrack, setMenu })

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
      await saveNew(copy)
      if(docRef.current===proposal.base){setProposal(null);await open_(copy.id)}
    }catch{setNotice('Could not save the new edit. Your original is unchanged.')}
    finally{savingCopy.current=false}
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
    if(tab==='Text'){
      if(focus?.kind==='text'&&!focus.props?.sticker){
        apply(setProps(active,focus.id,{title:label}));return
      }
      const track=targetTrack(active)
      const added=placeTitle(active,label,{track,start:time})
      if(!added||!apply(added.doc))return
      reveal.current = added.id
      select(added.id)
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
    }else apply(setLook(active,visual.id,lookOf(visual)===label?'':label))
  }

  // The axis follows the document the timeline draws (the preview draft while one is open).
  const axis = screenDoc ? timelineTotal(screenDoc) : 10
  const zoomBy = (factor: number) => setView(current => zoomViewBy(current, factor, axis, time))

  // While playing, a zoomed timeline follows the playhead.
  useEffect(() => {
    if (!playing || view.zoom <= 1) return
    const span = axis / view.zoom
    if (time < view.start || time > view.start + span * 0.92) setView(current => ({ zoom: current.zoom, start: Math.max(0, Math.min(axis - span, time - span * 0.1)) }))
  }, [playing, time, view, axis])

  // -------------------------------------------------------------- keyboard
  /** A word picked on a captions lane: shift extends, and Delete then cuts the words. */
  const pickOnLane = (track: string, start: number, extend: boolean) => {
    const list = screenDoc ? trackWords(screenDoc, track) : []
    const at = list.findIndex(w => Math.abs(w.start - start) < 1e-6)
    if (at < 0) return
    setSelected(null)
    setWordSelection(cur => pickWordAt(cur, track, at, extend))
  }
  const pickedRange = pickedRangeOf(picked, words)
  const keymap = preferences.editKeys
  useEditKeys({ hidden, hasDoc: !!doc, review, run: !!run, picked: !!picked, keymap, runAsked,
    context: () => ({ doc: targetDoc() ?? ({ items: [], tracks: [], media: [] } as unknown as EditDocument), time, selection: chosenIds.length ? chosenIds : selected ? [selected] : [] }),
    undo, redo, remove, act, toggle: playback.toggle, seek, time, zoomBy, fit: () => setView({ start: 0, zoom: 1 }), toggleHelp: () => setHelp(open => !open) })

  // ----------------------------------------------------------------- render
  const fromClipsInfo = fromClips ? { name: fromClips.name } : null

  const crumbs = crumbHost && !hidden ? createPortal(
    <EditCrumbs doc={doc} list={list} locked={!!run||!!review} onRename={name => { if (doc) commit(setEditName(doc, name), 'rename') }}
      switcher={switcher} setSwitcher={setSwitcher} confirmDelete={confirmDelete} setConfirmDelete={setConfirmDelete}
      onDelete={id => void removeEdit(id)} onOpen={id => void open_(id)} onNew={() => setBriefing(true)} />, crumbHost) : null

  const heading = titleHost && !hidden ? createPortal(<EditSaveState doc={doc} saveState={saveState} onRetry={flushPending} />, titleHost) : null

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
    if(!doc||adding||run||review||Object.keys(transcribing).length||!doc.items.some(isClip))return
    setFirstPass(null)
    requestEdit(firstPass.text)
  })
  const panelDoc=run?.draft??doc
  const panelBlocked=!!(run?.stream||run?.before||((run||director.pins.length)&&(library==='Audio'||library==='Media'))||(!run&&director.pins.length&&library!=='Styles'))
  const bin=panelDoc?<EditLibrary panel={shelf??'Media'} onRelink={media=>void relink(media)} commit={next=>{applyEdit(next,'Captions')}} key={panelDoc.id+String(hidden)} onTake={(path,credit)=>void placeTake(path,credit)} onStyle={able.assistant.on?recipe=>{setLibrary(undefined);director.style(recipe,scope)}:previewStyle} pick={pickAsset} doc={panelDoc} selectedItem={findItem(panelDoc,selected)??(shelf!=='Captions'?topVisualAt(panelDoc,time):undefined)} fromClips={fromClipsInfo} transcribing={transcribing} adding={adding}
          onAddFiles={() => void addFiles()} onUseClips={() => void addFromClips()} onPlace={place}
          onRemoveMedia={id => {const current=targetDoc(); if(current)applyEdit(removeMedia(current, id), 'Remove media')}} onTranscribe={id => {if(run){setLibrary(undefined);director.report('Keep or discard this preview before transcribing.')}else void transcribe(id)}} onCancelTranscribe={cancelTranscribe} />:null
  const exportKey = actionHost && !hidden ? createPortal(<>
    {doc && <ExportButton exporting={exporting} able={able} idle={!total || !!review || !!run} onExport={() => void render()} />}
  </>, actionHost) : null

  return <section className={doc?"edits-view cut-mode-on":"edits-view"} hidden={hidden} aria-label="Edits" onContextMenu={openItemMenu}>
    {crumbs}
    {heading}
    {exportKey}
    {briefing&&<NewEditDialog assistant={able.assistant.on} adding={adding} onClose={()=>setBriefing(false)} onStart={brief=>void startFromFiles(brief)} onSkip={()=>startEdit()} />}

    {!doc
      ? <EditEmpty assistant={able.assistant.on} adding={adding} onStart={brief => void startFromFiles(brief)} onSkip={() => startEdit()} onHome={onOpenProjects} />
      : <>
        <EditRail tab={shelf} chat={able.assistant.on?()=>setLibrary(undefined):undefined} hide={able.styles.on?[]:['Styles']} choose={name=>{if(review){setNotice('Resolve this preview before using the library.');return}setLibrary(shelf===name&&able.assistant.on?undefined:name)}}/>

        <EditViewer doc={doc} screen={screen} review={!!review} director={director} item={item} hidden={hidden} total={total} original={original} compare={compare}
          guide={guide} guides={guides} onFormat={format => { const current=targetDoc(); if(current)applyEdit(setFormat(current, format),'Shape') } }
          adjustCanvas={adjustCanvas} setNotice={setNotice} />

        <div className="edit-side">
          {able.assistant.on&&(!library||review)&&<div className="cut-head"><strong>AI</strong></div>}
          {!able.assistant.on&&<p className="edit-hint">{able.assistant.why}</p>}
          {review&&<StyleReview review={review} doc={doc} before={before} setBefore={setBefore} previewStyle={previewStyle}
            onApply={applyProposalHere} onSaveAsNew={()=>void applyProposal()} onDismiss={()=>setProposal(null)} />}
          {able.assistant.on&&<div className="assistant-body" hidden={!!review}>
          <EditAssistant director={{
            view:director,
            panel:library?<>{panelBlocked&&<button className="button small outline" onClick={()=>setLibrary(undefined)}>Back to AI to resolve the preview or locks</button>}
            {run&&!panelBlocked&&<button className="button small outline" onClick={()=>setLibrary(undefined)}>{director.error||'Editing preview · Back to AI'}</button>}
            <div className="cut-panel" inert={panelBlocked}>{bin}</div></>:undefined,
            ask:requestEdit,
            chat:started=><Conversation started={started} d={director} doc={doc} scope={scope} keep={keep} add={()=>void addFiles()}/>,
            scope:<Scope d={director} doc={screen??doc} scope={scope} select={select}/>
          }} seed={seed} key={doc.id} onPreview={showDraft} onStyle={previewStyle} doc={run?.draft??doc} selected={selected} time={time} selection={aiSelection} peaks={timelinePeaks} focusSignal={askSignal}
            preferences={preferences} onPreferences={onPreferences} onOpenAiSettings={onOpenAiSettings}
            onClearSelection={() => setWordSelection(null)} />
          </div>}
          {!able.assistant.on&&!review&&<div className="cut-panel">{bin}</div>}
        </div>

        <div className="edit-inspect" aria-label="Inspector">
          <EditInspectorPane doc={doc} screenDoc={screenDoc} item={item} currentTrack={currentTrack} trackIndex={trackIndex} time={time} inspecting={inspecting} inspect={inspect}
            targetDoc={targetDoc} applyEdit={applyEdit} act={act} endRun={endRun} seek={seek} split={split} remove={remove} setMenu={setMenu}
            preview={(draft,name)=>{if(run){director.amend(draft,name);return}showDraft(draft,name)}} />
        </div>

        <div className="edit-bottom" inert={!!review}>
          <div className="edit-toolbar" role="toolbar" aria-label="Edit tools">
            <EditToolbar doc={doc} screenDoc={screen??doc} item={item} top={top} selected={selected} picked={!!picked} chosenCount={chosenIds.length} history={history.current}
              pane={pane} onPane={setPane} director={director} undo={undo} redo={redo} split={split} remove={remove} act={act} insertText={insertText}
              onTighten={()=>{setLibrary(undefined);seedPrompt('Tighten this edit');setAskSignal(v=>v+1)}} snap={snap} setSnap={setSnap}
              view={view} setView={setView} zoomBy={zoomBy} help={help} setHelp={setHelp} onTrackSettings={track=>{settings(track);setSelected(null)}} />
          </div>
          {help&&<ShortcutsHelp onClose={()=>setHelp(false)} />}
          <span className="sr-only" role="status" aria-live="polite">{run?.frame&&!run.before?run.frame.label:''}</span>
          {changeNotes.length>0&&<div className="edit-diff" role="status" aria-live="polite"><strong>Changed by the preview</strong>{changeNotes.map(note=><span key={note}>{note}</span>)}</div>}
          {(pane==='transcript'||run)&&<div className={'cut-dock'+(pane==='transcript'?' only-words':'')}><Strip only={pane==='transcript'} key={doc.id} d={director} doc={screen??doc} scope={scope} styles={able.styles.on} select={select} history={history.current.past} add={()=>void addFiles()} transcribe={id=>void transcribe(id)} picked={pickedRange} onPickWord={(start,extend)=>{const at=words.findIndex(w=>Math.abs(w.start-start)<1e-6);if(at>=0)pickWord(at,extend)}}/></div>}
          {!hidden&&pane==='timeline'&&<EditTimeline key="edit-timeline" missing={missing} onRelink={id=>{const m=doc.media.find(x=>x.id===id);if(m)void relink(m)}} onPickWord={pickOnLane} picked={pickedRange} changed={highlight} frame={frameBand} multi={chosenIds} snap={snap} onTrack={id=>{settings(id);setSelected(null)}} onToggle={toggleTrack} doc={screen??doc} time={time} view={view} selected={selected} peaks={timelinePeaks} transcribing={transcribing}
            onView={setView} onSeek={seek} onSelect={select} onMove={moveItem_} onResize={resizeItem_} onDropMedia={dropMedia}
            onAddTrack={addTrack_} onRemoveTrack={removeTrack_} onTranscribe={id => void transcribe(id)}
            onSelectMany={selectMany} onMarker={(id,what)=>{const marker=doc.markers?.find(m=>m.id===id);if(!marker)return;if(what==='remove')act('remove-marker',{id});else{const label=window.prompt('Marker name',marker.label);if(label!==null)act('rename-marker',{at:marker.at,label:label.trim()})}}} />}
        </div>
      </>}
    {notice && <div className="edit-toast" role="status"><span>{notice}</span>
      <button type="button" className="icon-button compact" aria-label="Dismiss" onClick={() => setNotice('')}><X size={12} aria-hidden="true" /></button></div>}
    <ContextMenu menu={menu} onClose={() => setMenu(null)} />
  </section>
}
