import { useEditSpeech } from './useEditSpeech'
import { attachSpeech, type InspectorTab } from './edit-workspace'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isTauri } from '@tauri-apps/api/core'
import { X } from 'lucide-react'
import { EditAssistant } from './EditAssistant'
import { EditLibrary, type WordSelection } from './EditLibrary'
import { routeEdit } from './edit-director'
import { EditTimeline, timelineTotal, type TimelineView } from './EditTimeline'
import { ContextMenu, type MenuState } from './ContextMenu'
import {
  editDuration, findItem, isVisual,
  newEdit, removeMedia,
  setEditName, setFormat, topVisualAt,
  trackHasWords, trackWords,
  type EditDocument, type EditMeta,
} from './edit-doc.ts'
import { editCapabilities } from './edit-capabilities.ts'
import {GUIDES,type Guide} from './edit-guides'
import {briefPrompt,type Brief} from './edit-brief'
import {EditRail,type Shelf} from './EditShelf'
import {selectionIds} from './edit-precision'
import { useDirector } from './useDirector'
import { Conversation, Scope, Strip } from './EditDirector'; import { ReviewBar } from './edits/ReviewBar'
import { datedName } from './projects.ts'
import type { CaptionCue } from './captions'
import type { Preferences } from './preferences'
import { useEditSession } from './edits/useEditSession.ts'
import { useEditKeys } from './edits/useEditKeys.ts'
import { useEditExport } from './edits/useEditExport.ts'
import { useTimelineActions } from './edits/useTimelineActions'
import { proposalActions } from './edits/proposals.ts'
import { assetPicker } from './edits/pick-asset.ts'
import { usePreviewChanges } from './edits/usePreviewChanges.ts'
import { useAssistantRequests } from './edits/useAssistantRequests.ts'
import { chooseMedia, useEditMedia, useMediaPeaks, useMissingMedia } from './edits/useEditMedia.ts'
import { mediaMenu, openEditMenu, type EditMenuContext } from './edits/edit-menus'
import { useFollowPlayhead, useReveal, useStalePick } from './edits/usePlayheadView'
import { EditInspectorPane } from './edits/EditInspectorPane'
import { EditToolbar, ShortcutsHelp } from './edits/EditToolbar'
import { markerMenu } from './edits/marker-menu'
import { VideoSet } from './edits/VideoSet'
import { EditCrumbs, EditSaveState } from './edits/EditTitleBar'; import { EditExport } from './edits/EditExportWindow'; import { VoiceLines } from './edits/VoiceLines'
import { EditViewer } from './edits/EditViewer'
import { StyleReview, type Proposal } from './edits/StyleReview'
import { EditEmpty, NewEditDialog } from './edits/EditStart'
import { message } from './edits/edits-format.ts'
import { EditFileDrop } from './edits/EditFileDrop'; import { exportBlock, libraryBlock, type Showing } from './edits/blocked.ts'
import { assistSelection, everyItem, nextMulti, pickedRangeOf, pickWordAt, zoomViewBy } from './edits/edit-selection.ts'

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
  const { list, doc, docRef, saveState, history, commit, endRun, rewrite, undo, redo, flushPending, open: open_, startEdit, removeEdit: dropEdit, saveNew, saveVersion, saveVideo } = useEditSession({ hint, hintRef, setNotice, onList, fresh })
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
  const exporter = useEditExport({ doc, able, preferences, pause, setNotice }), { exporting, renderAll, renderDraft } = exporter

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
    return commit(next, runKey)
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
  const startFromFiles = async (brief: Brief | null = null, dropped?: string[]) => {
    const paths = dropped ?? await chooseMedia('Choose what to edit').catch(error => { setNotice(message(error)); return [] })
    if (!paths.length) return
    const title = datedName('Edit')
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
  const reveal = useReveal(item, seek)
  const top = screenDoc ? topVisualAt(screenDoc, time) : undefined
  /** The track new things go onto: the selected item's, else the one showing the picture, else the top one. */
  const targetTrack = (current: EditDocument) => (findItem(current,selected)?.track ?? topVisualAt(current,time)?.track ?? current.tracks[current.tracks.length - 1].id)
  const wordTrack = screenDoc ? (item?.track ?? screenDoc.tracks.find(track => track.id === wordSelection?.track)?.id ?? top?.track ?? screenDoc.tracks.find(track => trackHasWords(screenDoc, track.id))?.id ?? screenDoc.tracks[screenDoc.tracks.length - 1].id) : ''
  const words = useMemo(() => screenDoc && wordTrack ? trackWords(screenDoc, wordTrack) : [], [screenDoc, wordTrack])
  useStalePick(words, wordTrack, setWordSelection)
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
  const { act, runAsked, split, cutWords, remove, insertText, place, dropMedia, moveItem_, addTrack_, removeTrack_, resizeItem_, shapeVolume_, stretchMove_, moveKeys_, copyMotion, pasteMotion, adjustCanvas, toggleTrack } = useTimelineActions({
    targetDoc, applyEdit, time, item, top, picked, words, selected, multi, chosenIds, setSelected, setMulti, setWordSelection, setNotice, hint, seek, history, endRun, select, reveal, targetTrack })
  const { previewStyle, showDraft, applyProposalHere, applyProposal } = proposalActions({ doc, docRef, runRef, proposal, setProposal, setBefore, savingCopy, review, director, able, peaks, list, pause, seek, compare, commit, saveNew, open_, setNotice })

  // The axis follows the document the timeline draws (the preview draft while one is open).
  const axis = screenDoc ? timelineTotal(screenDoc) : 10
  const zoomBy = (factor: number) => setView(current => zoomViewBy(current, factor, axis, time))

  useFollowPlayhead(playing, time, view, axis, setView)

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
  const hear = (id: string) => { if(run){setLibrary(undefined);director.report('Keep or discard this preview before transcribing.')}else void transcribe(id) }
  const locate = (id: string) => { const file=targetDoc()?.media.find(m=>m.id===id);if(file)void relink(file) }
  const openTrack = (id: string) => { settings(id); setSelected(null) }
  /** Everything a right-click menu can reach. */
  const menus = (): EditMenuContext => ({ doc: targetDoc(), time, playing, chosen: chosenIds, copyMotion, pasteMotion, picked: !!picked, view, axis, transcribing, assistant: able.assistant.on, guide, comparing: original, canUndo: history.current.past.length > 0,
    act, select, seek, toggle: playback.toggle, inspect, shelf: setLibrary, transcript: () => { setPane('transcript'); director.open('Transcript') }, ask: text => { setLibrary(undefined); seedPrompt(text); setAskSignal(v => v + 1) },
    trackSettings: openTrack, toggleTrack, removeTrack: removeTrack_, addTrack: addTrack_, cutWords, remove, undo, zoomBy, fit: () => setView({ start: 0, zoom: 1 }), guides, compare, place, relink: locate, transcribe: hear, cancelTranscribe,
    removeMedia: id => { const current = targetDoc(); if (current) applyEdit(removeMedia(current, id), 'Remove media') } })
  const keymap = preferences.editKeys
  useEditKeys({ hidden, hasDoc: !!doc, review, run: !!run, picked: !!picked, keymap, runAsked,
    context: () => ({ doc: targetDoc() ?? ({ items: [], tracks: [], media: [] } as unknown as EditDocument), time, selection: chosenIds.length ? chosenIds : selected ? [selected] : [] }),
    undo, redo, remove, selectAll: () => { const current = targetDoc(); if (current) { setWordSelection(null); selectMany(everyItem(current)) } }, act, toggle: playback.toggle, seek, pause, time, zoomBy, fit: () => setView({ start: 0, zoom: 1 }), toggleHelp: () => setHelp(open => !open) })

  // ----------------------------------------------------------------- render
  const fromClipsInfo = fromClips ? { name: fromClips.name } : null

  const crumbs = crumbHost && !hidden ? createPortal(
    <EditCrumbs doc={doc} list={list} locked={!!run||!!review} onRename={name => { if (doc) commit(setEditName(doc, name), 'rename') }}
      switcher={switcher} setSwitcher={setSwitcher} confirmDelete={confirmDelete} setConfirmDelete={setConfirmDelete}
      onDelete={id => void removeEdit(id)} onOpen={id => void open_(id)} onNew={() => setBriefing(true)} />, crumbHost) : null

  const heading = titleHost && !hidden ? createPortal(<EditSaveState doc={doc} saveState={saveState} onRetry={flushPending} />, titleHost) : null

  const activeSelection=screen?findItem(screen,selected):undefined
  const scope=activeSelection&&isVisual(activeSelection)?activeSelection.id:undefined
  const pickAsset=assetPicker({ run, doc, selected, time, wordTrack, scope, able, director, applyEdit, act, place, previewStyle, select, reveal, targetTrack, seek, hint, setLibrary, setNotice })
  useEffect(()=>{if(!run&&!review)setNotice(msg=>msg.startsWith('Keep or discard the preview')||msg.startsWith('Resolve this preview')?'':msg)},[!!run,!!review])
  const { highlight, changeNotes } = usePreviewChanges(review, before, run, selected)
  const frameBand=run?.frame&&!run.before?{at:run.frame.at,until:run.frame.until}:null
  const timelinePeaks=useMemo(()=>doc?Object.fromEntries(doc.media.map(m=>[m.id,peaks[doc.id+':'+m.path]])):{},[doc,peaks])
  const { keep, requestEdit, setFirstPass, firstRequest } = useAssistantRequests({ doc, docRef, run, review, adding, transcribing, scope, director, commit, undo, redo, setLibrary, saveVersion })
  const panelDoc=run?.draft??doc
  const showing:Showing={preview:!!run,arriving:!!run?.stream,before:!!run?.before,proposal:!!review,locks:director.pins.length}; const panelBlocked=libraryBlock(showing,library)
  const bin=panelDoc?<EditLibrary panel={shelf??'Media'} key={panelDoc.id+String(hidden)} onTake={(path,credit)=>void placeTake(path,credit)} onStyle={able.assistant.on?recipe=>{setLibrary(undefined);director.style(recipe,scope)}:previewStyle} pick={pickAsset} doc={panelDoc} apply={applyEdit} seek={seek} time={time} selectedItem={findItem(panelDoc,selected)??(shelf!=='Captions'?topVisualAt(panelDoc,time):undefined)} fromClips={fromClipsInfo} transcribing={transcribing} adding={adding}
          onAddFiles={() => void addFiles()} onUseClips={() => void addFromClips()} onPlace={place}
          missing={missing} onMenu={(media,event)=>{const box=event.currentTarget.getBoundingClientRect();if(panelDoc)setMenu({x:box.left,y:box.bottom+4,...mediaMenu(media,panelDoc,menus())})}} onTranscribe={hear} />:null
  const exportKey = actionHost && !hidden ? createPortal(<>
    {doc && <EditExport doc={doc} time={time} apply={applyEdit} exporter={exporter} able={able} idle={exportBlock(showing,!total)} preferences={preferences} onPreferences={onPreferences} />}
  </>, actionHost) : null

  return <section className={doc?"edits-view cut-mode-on":"edits-view"} hidden={hidden} aria-label="Edits" onContextMenu={event=>openEditMenu(event,menus(),setMenu)}>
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
            panel:library?<>{panelBlocked&&<button className="button small outline" onClick={()=>setLibrary(undefined)}>Back to AI to resolve the preview or locks</button>}{panelBlocked&&<p className="panel-why" role="status">{panelBlocked}</p>}
            {run&&!panelBlocked&&<button className="button small outline" onClick={()=>setLibrary(undefined)}>{director.error||'Editing preview · Back to AI'}</button>}
            <div className="cut-panel" inert={!!panelBlocked}>{bin}</div></>:undefined,
            ask:requestEdit,pass:firstRequest,
            chat:<Conversation d={director} scope={scope}/>,review:<ReviewBar d={director} doc={doc} keep={keep}/>,add:()=>void addFiles(),
            scope:<Scope d={director} doc={screen??doc} scope={scope} select={select}/>
          }} seed={seed} key={doc.id} onPreview={showDraft} onStyle={previewStyle} doc={run?.draft??doc} selected={selected} time={time} selection={aiSelection} peaks={timelinePeaks} focusSignal={askSignal}
            preferences={preferences} onPreferences={onPreferences} onOpenAiSettings={onOpenAiSettings}
            onClearSelection={() => setWordSelection(null)} transcribe={{ run: onTranscribe, cancel: onCancelTranscribe }} onSaveVideo={saveVideo} onExportDraft={isTauri()?draft=>void renderDraft(draft):undefined} missing={missing} screen={()=>({...showing,doc:screen??doc,time,playing,selection:chosenIds,library,inspector:inspecting,pane,zoom:view.zoom,message:notice,exporting:exporting?.stage,cannotExport:able.renderer.why||exportBlock(showing,!total),transcribing,missing:[...missing],canUndo:history.current.past.length>0,canRedo:history.current.future.length>0})}
            videos={working=><><VoiceLines doc={run?.draft??doc} apply={applyEdit} /><VideoSet list={list} open={doc.id} busy={working||!!run||exporting!==null} onOpen={id=>void open_(id)} onExport={isTauri()?ids=>void renderAll(ids):undefined} /></>} />
          </div>}
          {!able.assistant.on&&!review&&<div className="cut-panel">{bin}</div>}
        </div>

        <div className="edit-inspect" role="region" aria-label="Settings">
          <EditInspectorPane doc={doc} screenDoc={screenDoc} item={item} currentTrack={currentTrack} trackIndex={trackIndex} time={time} inspecting={inspecting} inspect={inspect} captioning={shelf==='Captions'} selectedCount={chosenIds.length}
            targetDoc={targetDoc} applyEdit={applyEdit} act={act} endRun={endRun} seek={seek} playPart={playback.playPart} split={split} remove={remove} setMenu={setMenu}
            preview={(draft,name)=>{if(run){director.amend(draft,name);return}showDraft(draft,name)}} />
        </div>

        <div className="edit-bottom" inert={!!review}>
          <div className="edit-toolbar" role="toolbar" aria-label="Edit tools">
            <EditToolbar doc={doc} screenDoc={screen??doc} item={item} top={top} selected={selected} picked={!!picked} chosenCount={chosenIds.length} history={history.current}
              pane={pane} onPane={setPane} director={director} undo={undo} redo={redo} split={split} remove={remove} act={act} insertText={insertText}
              snap={snap} setSnap={setSnap}
              view={view} setView={setView} zoomBy={zoomBy} help={help} setHelp={setHelp} />
          </div>
          {help&&<ShortcutsHelp onClose={()=>setHelp(false)} />}
          <span className="sr-only" role="status" aria-live="polite">{run?.frame&&!run.before?run.frame.label:''}</span>
          {changeNotes.length>0&&<div className="edit-diff" role="status" aria-live="polite"><strong>Changed by the preview</strong>{changeNotes.map(note=><span key={note}>{note}</span>)}</div>}
          {(pane==='transcript'||run)&&<div className={'cut-dock'+(pane==='transcript'?' only-words':'')}><Strip onReplace={next=>applyEdit(next,'Replace words')} only={pane==='transcript'} key={doc.id} d={director} doc={screen??doc} scope={scope} styles={able.styles.on} select={select} history={history.current.past} add={()=>void addFiles()} transcribe={id=>void transcribe(id)} picked={pickedRange} onPickWord={(start,extend)=>{const at=words.findIndex(w=>Math.abs(w.start-start)<1e-6);if(at>=0)pickWord(at,extend)}}/></div>}
          {!hidden&&pane==='timeline'&&<EditTimeline key="edit-timeline" missing={missing} onRelink={locate} onPickWord={pickOnLane} picked={pickedRange} changed={highlight} frame={frameBand} multi={chosenIds} snap={snap} onTrack={openTrack} onToggle={toggleTrack} doc={screen??doc} time={time} view={view} selected={selected} peaks={timelinePeaks} transcribing={transcribing}
            onView={setView} onSeek={seek} onSelect={select} onMove={moveItem_} onResize={resizeItem_} onVolume={shapeVolume_} onMoveLength={stretchMove_} onKeys={moveKeys_} onDropMedia={dropMedia}
            onAddTrack={addTrack_} onRemoveTrack={removeTrack_} onTranscribe={id => void transcribe(id)}
            onSelectMany={selectMany} onMarkerMenu={(id,event)=>setMenu(markerMenu(event,id,{doc:targetDoc,apply:applyEdit,remove:id=>act('remove-marker',{id})}))} onMarker={(id,what)=>{const marker=doc.markers?.find(m=>m.id===id);if(!marker)return;if(what==='remove')act('remove-marker',{id});else{const label=window.prompt('Marker name',marker.label);if(label!==null)act('rename-marker',{at:marker.at,label:label.trim()})}}} />}
        </div>
      </>}
    <EditFileDrop hidden={hidden} doc={doc} blocked={review ? 'Resolve this preview before adding files.' : run ? 'Keep or discard the preview before adding files.' : adding ? 'Wait for the last files to finish loading.' : ''} say={hint} add={addPaths} start={paths => void startFromFiles(null, paths)} />
    {notice && <div className="edit-toast" role="status"><span>{notice}</span>
      <button type="button" className="icon-button compact" aria-label="Dismiss" onClick={() => setNotice('')}><X size={12} aria-hidden="true" /></button></div>}
    <ContextMenu menu={menu} onClose={() => setMenu(null)} />
  </section>
}
