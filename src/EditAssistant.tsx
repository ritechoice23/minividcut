import { Choice } from './ui/controls'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowUp, ArrowUpRight, AudioLines, Captions, ChevronDown, Clapperboard, Film, Images, ListFilter, LoaderCircle, Mic, Music2, Palette, Plus, Scan, ScanLine, Scissors, Search, Send, Sparkles, Square, Type, Wand2, X } from 'lucide-react'
import { AGENT_CANCELED, AGENT_CHUNK_SECONDS, AGENT_SIGNED_OUT, AgentFormatError, agentMessage, agentMeta, AGENTS, windowCues } from './agents.ts'
import {
  applyChanges, buildAssistPrompt, buildEditPrompt, changeEffect, mayDispatch, mergePlans, MAX_REQUEST, parseAssist, parseEditPlan, planToChanges,
  targetMedia, tightenChanges, type AssistContext, type Change, type EditFocus, type EditPlan,
} from './edit-ai.ts'
import {buildAgentPrompt,parseAgentClips,pickBest} from './agents.ts'
import {assembleShort,localHighlights,shortRequest,bRoll,type Selection} from './edit-sequence'
import {badgeReply,badgeDraft,badgePrompt,type Badge} from './edit-sticker'
import {translatedCues,translationPrompt,withTranslation} from './edit-translation'
import {recipes,type Recipe} from './edit-styles'
import {tools,toolDraft,type Tool} from './edit-tools'
import {lockedChange} from './edit-render'
import { JobQueue, type Job } from './edit-jobs.ts'
import { editDuration, type EditDocument } from './edit-doc.ts'
import type { CaptionCue } from './captions'
import type { Range } from './clip'
import type { AgentId, Preferences } from './preferences'
import { isTightenRequest } from './tighten'

/** At most this many stretches of ten minutes are read, so a very long talk cannot run for ever. */
const MAX_WINDOWS = 8
const SETUP = '__setup'
const BUSY_RETRY_MS = 1500
const BUSY_RETRIES = 80

/** The tile each tool wears in the shelf, as the design draws it. */
const TOOL_ICON: Record<string, ReactElement> = {
  scissors: <Scissors size={16} aria-hidden="true" />,
  clapper: <Clapperboard size={16} aria-hidden="true" />,
  frame: <Scan size={16} aria-hidden="true" />,
  waves: <AudioLines size={16} aria-hidden="true" />,
  captions: <Captions size={16} aria-hidden="true" />,
  type: <Type size={16} aria-hidden="true" />,
  music: <Music2 size={16} aria-hidden="true" />,
  palette: <Palette size={16} aria-hidden="true" />,
}

export type AssistSelection = { media: string; range: Range; text: string }

type Payload =
  | {kind:'sticker';agent:AgentId;request:string;at:number}
  | {kind:'sequence';agent:AgentId;media:string;cues:CaptionCue[];request:string}
  | {kind:'translate';agent:AgentId;media:string;cues:CaptionCue[];language:string}
  | { kind: 'cleanup' | 'hook'; agent: AgentId; media: string; cues: CaptionCue[] }
  | { kind: 'ask'; agent: AgentId; media: string; cues: CaptionCue[]; request: string; context: AssistContext }
type Result = {badge?:Badge;highlights?:Selection[];translation?:{media:string;language:string;cues:CaptionCue[]}; reply: string; changes: Change[]; note?: string }
type Entry = { id: number; who: 'me' | 'ai'; text: string } | { id: number; job: number }

const clock = (seconds: number) => {
  const whole = Math.round(Math.abs(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms))

export function EditAssistant({ director,seed,onPreview,onStyle,onSequence,doc, selected, time, selection, focusSignal, preferences, onPreferences, onOpenAiSettings, onClearSelection, onApply }: {
  onSequence:(draft:EditDocument,name:string,note:string)=>void
  director?:{panel?:ReactElement;ask:(text:string)=>boolean;chat:ReactElement;scope:ReactElement;tools:boolean;busy:boolean;revision:unknown;reset:number}
  seed:string
  onPreview:(draft:EditDocument,label:string)=>void
  onStyle:(recipe:Recipe)=>void
  doc: EditDocument | null
  selected: string | null
  /** The playhead, on the timeline. */
  time: number
  /** Words picked in the Words tab, which "this" in a request refers to. */
  selection: AssistSelection | null
  /** Changes when something asks to put the cursor in the request box. */
  focusSignal: number
  preferences: Preferences
  onPreferences: (preferences: Preferences) => void
  onOpenAiSettings: () => void
  onClearSelection: () => void
  onApply: (next: EditDocument) => void
}) {
  const [language,setLanguage]=useState('French')
  const [query,setQuery]=useState('')
  const [category,setCategory]=useState('Popular')
  const bases=useRef(new Map<number, EditDocument|null>())
  const [feed, setFeed] = useState<Entry[]>([])
  const [jobs, setJobs] = useState<readonly Job<Result, Payload>[]>([])
  const [picks, setPicks] = useState<Record<number, Set<string>>>({})
  const [applied, setApplied] = useState<Record<number, string>>({})
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const chatEnd = useRef<HTMLDivElement>(null)
  const entryId = useRef(1)
  const [owner]=useState(()=>crypto.randomUUID())

  const provider = preferences.aiProvider
  const agentId: AgentId | null = provider !== 'local' && preferences.aiConsent[provider] ? provider : null
  const agentName = agentId ? agentMeta(agentId).name : ''

  // The queue's work reads the latest preferences when it runs, not when it was asked.
  const latest = useRef({ preferences })
  latest.current = { preferences }

  const queue = useRef<JobQueue<Result, Payload> | null>(null)
  if (!queue.current) {
    queue.current = new JobQueue<Result, Payload>(async (job, signal) => {
      const payload = job.payload
      const { preferences: current } = latest.current
      const ask = async (prompt: string, task: 'edit' | 'assist' | 'clips') => {
        for (let attempt = 0; ; attempt++) {
          try {
            if(signal.stopped||!mayDispatch(latest.current.preferences,payload.agent))throw Error('Assistant permission changed.')
            return await invoke<string>('run_agent_search', {
              owner:owner+job.id, provider: payload.agent, quality: current.aiQuality, model: payload.agent === 'opencode' ? current.aiModel || null : null, prompt, task,
            })
          } catch (error) {
            // The assistant answers one request at a time, and Clips may be using it: wait for it instead of failing.
            if (typeof error === 'string' && error.includes('Another assistant task') && attempt < BUSY_RETRIES && !signal.stopped) { await wait(BUSY_RETRY_MS); continue }
            throw error
          }
        }
      }
      const attempts = async <T,>(prompt: string, task: 'edit' | 'assist' | 'clips', read: (raw: string) => T): Promise<T> => {
        // An assistant that answers in the wrong shape gets one more try.
        for (let attempt = 0; ; attempt++) {
          const raw = await ask(prompt, task)
          if (signal.stopped) throw new Error(AGENT_CANCELED)
          try { return read(raw) } catch (error) { if (!(error instanceof AgentFormatError) || attempt) throw error }
        }
      }
      if(payload.kind==='sticker'){
        const badge=await attempts(badgePrompt(payload.request),'assist',badgeReply)
        return {changes:[],reply:'Sticker ready',badge}
      }
      if(payload.kind==='sequence'){
        const limit=shortRequest(payload.request).limit
        const moments:ReturnType<typeof parseAgentClips>=[]
        const windows=windowCues(payload.cues,AGENT_CHUNK_SECONDS)
        for(const cues of windows.slice(0,MAX_WINDOWS)){
          const prompt=buildAgentPrompt({request:payload.request,cues,limit,count:5})
          moments.push(...await attempts(prompt,'clips',raw=>parseAgentClips(raw,cues,limit,5)))
        }
        return {changes:[],reply:'Review highlights from your transcript.',highlights:pickBest(moments,30),note:windows.length>MAX_WINDOWS?'Only the first 80 minutes were analyzed.':undefined}
      }
      if(payload.kind==='translate'){
        const cues:CaptionCue[]=[]
        for(let j=0;j<payload.cues.length;j+=24){
          if(signal.stopped)throw Error('Cancelled')
          const batch=payload.cues.slice(j,j+24)
          cues.push(...await attempts(translationPrompt(batch,payload.language),'assist',raw=>translatedCues(batch,raw)))
        }
        return {changes:[],reply:'Translation ready. Word times are estimated.',translation:{media:payload.media,language:payload.language,cues}}
      }
      if (payload.kind === 'ask') {
        const windows = windowCues(payload.cues, AGENT_CHUNK_SECONDS)
        const around = payload.context.selection?.start ?? payload.context.playhead ?? 0
        const part = windows.find(cues => cues[0].start <= around && cues[cues.length - 1].end >= around) ?? windows[0] ?? []
        if (!part.length) return { reply: 'There are no words to work from yet.', changes: [] }
        const result = await attempts(buildAssistPrompt({ request: payload.request, cues: part, context: payload.context }), 'assist', raw => parseAssist(raw, part, payload.media))
        return { ...result, ...(windows.length > 1 ? { note: 'It read the ten minutes around where you pointed.' } : {}) }
      }
      const focus: EditFocus = payload.kind
      const windows = windowCues(payload.cues, AGENT_CHUNK_SECONDS)
      const plans: EditPlan[] = []
      for (const part of windows.slice(0, MAX_WINDOWS)) {
        if (signal.stopped) throw new Error(AGENT_CANCELED)
        plans.push(await attempts(buildEditPrompt({ cues: part, focus }), 'edit', raw => parseEditPlan(raw, part, focus)))
      }
      const changes = planToChanges(mergePlans(plans), payload.media)
      const reply = changes.length ? '' : focus === 'cleanup' ? 'I found nothing worth cutting.' : 'I didn’t find an opening line that beats yours.'
      return { reply, changes, ...(windows.length > MAX_WINDOWS ? { note: 'It only read the first 80 minutes.' } : {}) }
    }, list => {
      setJobs(list)
      // A finished job starts with every change ticked.
      setPicks(current => {
        let next = current
        for (const job of list) if (job.status === 'done' && job.result && !(job.id in next)) next = { ...next, [job.id]: new Set(job.result.changes.map(change => change.id)) }
        return next
      })
    }, job => { void invoke('cancel_edit_agent',{owner:owner+job.id}).catch(() => {}) })
  }

  useEffect(()=>()=>{for(const job of queue.current?.list??[])queue.current?.stop(job.id)},[])
  useEffect(()=>{
    for(const job of queue.current?.list??[])if(job.payload&&job.payload.agent!==agentId)queue.current?.stop(job.id)
  },[agentId])
  useEffect(() => { if(feed.length)chatEnd.current?.scrollIntoView({ block: 'end' }) }, [feed, jobs])
  useEffect(() => { if(focusSignal){if(seed)setText(seed);input.current?.focus()} }, [focusSignal])

  const say = (who: 'me' | 'ai', line: string) => setFeed(entries => [...entries.slice(-60), { id: entryId.current++, who, text: line }])
  const track = (job: number) => {
    bases.current.set(job,doc)
    setFeed(entries => [...entries.slice(-60), { id: entryId.current++, job }])
  }
  const quick=(name:Tool)=>{
    if(!doc)return
    try{onPreview(toolDraft(doc,name,selected),name)}catch(error){say('ai',error instanceof Error?error.message:'No changes available.')}
  }

  const chooseProvider = (value: string) => {
    if (value === SETUP) { onOpenAiSettings(); return }
    onPreferences({ ...preferences, aiProvider: value as Preferences['aiProvider'] })
  }

  /** The video a request is about, or a note to the person saying why there is none. */
  const aim = () => {
    if (!doc) { say('ai', 'Start or open an edit first.'); return null }
    const media = targetMedia(doc, { time, selectedItem: selected ?? undefined, media: selection?.media })
    if (!media) { say('ai', 'Add a video to the timeline first. I work from what is said in it.'); return null }
    if (!media.transcript.length) { say('ai', `${media.name} needs a transcript first. On the Media tab, press the microphone next to it.`); return null }
    return media
  }
  const needAgent = () => {
    if (agentId) return true
    say('ai', 'This needs Claude Code, Codex or OpenCode. Pick one above, or set one up in Settings, AI. Tightening works without one.')
    return false
  }

  const tighten = () => {
    say('me', 'Tighten pauses and filler words')
    if (!doc) { say('ai', 'Start or open an edit first.'); return }
    if (!doc.media.some(media => media.kind === 'video' && media.transcript.length)) { say('ai', 'I need the words first. On the Media tab, press the microphone next to a video.'); return }
    const changes = tightenChanges(doc)
    if (!changes.length) { say('ai', 'Nothing to tighten. There are no long pauses or filler words.'); return }
    track(queue.current!.record(doc.id, 'Tighten pauses and filler words', { reply: `Found ${changes.map(change => change.detail).join('; ')}.`, changes }))
  }

  const preset = (focus: EditFocus) => {
    say('me', focus === 'cleanup' ? 'Remove retakes and mistakes' : 'Find the best opening line')
    const media = aim()
    if (!media || !needAgent() || !doc) return
    track(queue.current!.add(doc.id, focus === 'cleanup' ? 'Remove retakes and mistakes' : 'Find the best opening line',
      { kind: focus, agent: agentId!, media: media.id, cues: media.transcript }))
  }

  const translate=()=>{
    if(!doc||!language.trim()||!needAgent())return
    const selectedItem=doc.items.find(i=>i.id===selected)
    const media=selectedItem&&'media' in selectedItem?doc.media.find(m=>m.id===selectedItem.media):aim()
    if(!media?.transcript.length){say('ai','Transcribe the selected media first.');return}
    track(queue.current!.add(doc.id,'Translate to '+language,{kind:'translate',agent:agentId!,media:media.id,cues:media.transcript,language:language.trim()}))
  }
  const sequence=(request:string)=>{
    const media=aim()
    if(!media||!doc)return
    if(!agentId){
      try{
        const picks=localHighlights(media.transcript,shortRequest(request).limit)
        const {draft,note}=assembleShort(doc,media,picks,request,recipes.find(r=>request.toLowerCase().includes(r.name.toLowerCase())))
        onSequence(draft,'Highlights',note+' · Local transcript ranking')
      }catch(e){say('ai',String(e))}
      return
    }
    track(queue.current!.add(doc.id,'Build highlights',{kind:'sequence',agent:agentId,media:media.id,cues:media.transcript,request}))
  }
  const send = () => {
    const request = text.trim().slice(0, MAX_REQUEST)
    if (!request) return
    if(director?.ask(request)){setText('');return}
    const exactStyle=recipes.find(r=>request.toLowerCase()===r.name.toLowerCase())
    if(exactStyle){onStyle(exactStyle);setText('');return}
    if(/^sticker\s*[:\-]/i.test(request)){
      if(doc&&needAgent()&&agentId){track(queue.current!.add(doc.id,'Design a sticker',{kind:'sticker',agent:agentId,request,at:time}));setText('')}
      return
    }
    if(/\b(highlights?|shorts?|reel|teaser|summary)\b/i.test(request)&&!request.toLowerCase().startsWith('highlight captions')){
      setText('');sequence(request);return
    }
    // Tightening is built in and needs no assistant, so it never takes the assistant route.
    if(isTightenRequest(request)){setText('');tighten();return}
    const tool=tools.find(t=>request.toLowerCase()===t.name.toLowerCase())
    if(tool){quick(tool.name);setText('');return}
    say('me', request)
    setText('')
    const media = aim()
    if (!media || !needAgent() || !doc) return
    const item = doc.items.find(entry => entry.id === selected)
    const context: AssistContext = {
      playhead: undefined,
      ...(selection && selection.media === media.id ? { selection: { ...selection.range, text: selection.text } } : {}),
      ...(item ? { item: `${item.kind === 'text' ? 'a text' : `a ${item.kind}`} from ${clock(item.start)} to ${clock(item.start + item.length)} on the timeline` } : {}),
    }
    const clip = doc.items.find(entry => entry.kind === 'clip' && entry.media === media.id && time >= entry.start && time < entry.start + entry.length)
    if (clip && clip.kind === 'clip') context.playhead = clip.sourceStart + (time - clip.start)*(clip.props?.rate??1)
    track(queue.current!.add(doc.id, request.length > 60 ? `${request.slice(0, 57)}…` : request,
      { kind: 'ask', agent: agentId!, media: media.id, cues: media.transcript, request, context }))
  }

  const apply = (job: Job<Result, Payload>,preview=false) => {
    if (!doc || !job.result) return
    if(bases.current.get(job.id)!==doc){say("ai","This edit has changed. Run the request again.");return}
    const chosen = job.result.changes.filter(change => picks[job.id]?.has(change.id))
    if (!chosen.length) return
    const before = editDuration(doc)
    const next = applyChanges(doc, chosen)
    if(lockedChange(doc,next)){say('ai','Unlock the affected tracks first.');return}
    if(preview){onPreview(next,job.label);return}
    onApply(next)
    const delta = editDuration(next) - before
    setApplied(current => ({ ...current, [job.id]: delta < -0.05 ? `Applied. ${clock(delta)} shorter. Undo brings it back.` : delta > 0.05 ? `Applied. ${clock(delta)} longer. Undo brings it back.` : 'Applied. Undo brings it back.' }))
  }

  const toggle = (job: number, id: string) => setPicks(current => {
    const next = new Set(current[job] ?? [])
    if (next.has(id)) next.delete(id); else next.add(id)
    return { ...current, [job]: next }
  })

  const card = (job: Job<Result, Payload>) => <div key={job.id} className={`edit-job ${job.status}`}>
    <header>
      <span className="edit-job-title">{job.status === 'running' ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}{job.label}</span>
      <span className="edit-job-state">{job.status === 'queued' ? 'Waiting for its turn' : job.status === 'running' ? `${agentName || 'AI'} is working…` : job.status === 'done' ? '' : job.status === 'failed' ? 'Could not finish' : 'Stopped'}</span>
      {(job.status === 'queued' || job.status === 'running') && <button type="button" className="icon-button compact" aria-label={`Stop ${job.label}`} title="Stop" onClick={() => queue.current!.stop(job.id)}><Square size={11} aria-hidden="true" /></button>}
      {(job.status === 'done' || job.status === 'failed' || job.status === 'stopped') && <button type="button" className="icon-button compact" aria-label={`Dismiss ${job.label}`} title="Dismiss" onClick={() => queue.current!.dismiss(job.id)}><X size={12} aria-hidden="true" /></button>}
    </header>
    {job.status === 'failed' && <p className="edit-job-error">{job.error === AGENT_SIGNED_OUT ? `Sign in to ${agentName || 'the assistant'} again in Settings, AI.` : agentMessage(job.error, agentName || 'The assistant') || job.error}</p>}
    {job.status === 'done' && job.result && <>
      {job.result.badge&&doc&&<button type="button" className="button small outline" disabled={bases.current.get(job.id)!==doc} onClick={()=>{
        if(job.payload.kind!=='sticker'||bases.current.get(job.id)!==doc)return
        try{onPreview(badgeDraft(doc,job.result!.badge!,job.payload.at),job.label)}catch(e){say('ai',String(e))}
      }}><span style={{background:job.result.badge.color,color:'white',padding:6,borderRadius:10}}>{job.result.badge.symbol} {job.result.badge.label}</span> Preview</button>}
      {job.result.highlights&&doc&&<button className="button small primary" disabled={bases.current.get(job.id)!==doc} onClick={()=>{
        if(job.payload.kind!=='sequence'||bases.current.get(job.id)!==doc)return
        const {media:id,request}=job.payload
        const media=doc.media.find(m=>m.id===id)
        if(!media)return
        try{
          const {draft,note}=assembleShort(doc,media,job.result!.highlights!,request,recipes.find(r=>request.toLowerCase().includes(r.name.toLowerCase())))
          onSequence(draft,'Highlights',note)
        }catch(e){say('ai',String(e))}
      }}>Preview highlights</button>}
      {job.result.translation&&doc&&<button type="button" className="button outline small" disabled={bases.current.get(job.id)!==doc} onClick={()=>{
        const t=job.result!.translation!
        if(bases.current.get(job.id)===doc)onPreview(withTranslation(doc,t.media,t.language,t.cues),job.label)
      }}>Preview translation</button>}
      {job.result.reply && <p className="edit-job-reply">{job.result.reply}</p>}
      {job.result.note && <p className="edit-hint">{job.result.note}</p>}
      {!job.result.changes.length && !job.result.reply && <p className="edit-job-reply">Nothing to change.</p>}
      {job.result.changes.length > 0 && !applied[job.id] && <>
        <ul className="edit-changes-list">
          {job.result.changes.map(change => <li key={change.id}><label>
            <input type="checkbox" className="check" checked={Boolean(picks[job.id]?.has(change.id))} onChange={() => toggle(job.id, change.id)} />
            <span><b>{change.label}</b><small>{changeEffect(change)} {change.detail}</small></span>
          </label></li>)}
        </ul>
        <div className="edit-actions">
          <button type="button" className="button outline small" disabled={!picks[job.id]?.size} onClick={()=>apply(job,true)}>Preview</button>
          <button type="button" className="button primary small" disabled={!picks[job.id]?.size || doc?.id !== job.edit} onClick={() => apply(job)}>Apply {picks[job.id]?.size ?? 0}</button>
          <button type="button" className="button ghost small" onClick={() => queue.current!.dismiss(job.id)}>Dismiss</button>
        </div>
      </>}
      {applied[job.id] && <p className="edit-job-applied">{applied[job.id]}</p>}
    </>}
  </div>

  const match = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase())
  const shownTools = tools
    .filter(tool => (category === 'Popular' ? 'popular' in tool : category === tool.group) && match(tool.name))
    .slice()
    .sort((a, b) => ('popular' in a ? a.popular : 99) - ('popular' in b ? b.popular : 99))
  /** Hands the request box to the browser's own dictation, where there is one. */
  const dictate = () => {
    input.current?.focus()
    say('ai', 'Use your keyboard\u2019s dictation key to speak this request.')
  }

  const here = jobs.filter(job => job.edit === doc?.id)
  useEffect(()=>{if(director?.reset){setFeed([]);setText('')}},[director?.reset])
  useEffect(()=>{if(director?.revision)chatEnd.current?.scrollIntoView({block:'end'})},[director?.revision])
  const visible = feed.filter(entry => !('job' in entry) || here.some(job => job.id === entry.job))
  const working = here.filter(job => job.status === 'queued' || job.status === 'running').length

  return <aside className="edit-assistant" aria-label="AI">

    {director?.panel}
    <div className="edit-chat" hidden={!!director?.panel} role="log" aria-live="polite">
      {(director?director.tools:!visible.length) && <div className="ai-tools">
        <div className="shelf-find">
          <Search size={15} aria-hidden="true" />
          <input type="search" placeholder="Search AI tools" value={query} onChange={e=>setQuery(e.target.value)} />
          <ListFilter size={15} aria-hidden="true" />
        </div>
        <div className="shelf-rail" role="group" aria-label="Tool groups">
          {['Popular','Video','Audio','Text'].map(c=>
            <button key={c} type="button" aria-pressed={category===c} onClick={()=>setCategory(c)}>{c}</button>)}
        </div>
        <ul className="tool-rows">
          {shownTools.map(tool => <li key={tool.name}>
            <button type="button" onClick={()=>quick(tool.name)}>
              <span className="tool-icon">{TOOL_ICON[tool.icon]}</span>
              <span className="tool-text"><b>{tool.name}</b><small>{tool.hint}</small></span>
              <ArrowUpRight size={15} className="tool-go" aria-hidden="true" />
            </button>
          </li>)}
          {(category==='Popular'||category==='Video') && match('Find B-roll') && <li>
            <button type="button" onClick={()=>{if(!doc)return;const next=bRoll(doc);if(doc===next)say('ai','No unused footage matched the transcript.');else onPreview(next,'B-roll')}}>
              <span className="tool-icon"><Images size={16} aria-hidden="true" /></span>
              <span className="tool-text"><b>Find B-roll</b><small>Match footage to the transcript</small></span>
              <ArrowUpRight size={15} className="tool-go" aria-hidden="true" />
            </button>
          </li>}
          {(category==='Popular'||category==='Text') && match('Caption and translate') && <li className="tool-translate">
            <button type="button" onClick={translate}>
              <span className="tool-icon"><Captions size={16} aria-hidden="true" /></span>
              <span className="tool-text"><b>Caption and translate</b><small>Time words and fit lines to the frame</small></span>
              <ArrowUpRight size={15} className="tool-go" aria-hidden="true" />
            </button>
            <input maxLength={48} aria-label="Translation language" placeholder="Language" value={language} onChange={e=>setLanguage(e.target.value)} />
          </li>}
          {(category==='Popular'||category==='Video') && match('Make a 60-second short') && <li>
            <button type="button" onClick={()=>sequence('Make a 60-second vertical short with captions, cleanup, music and B-roll')}>
              <span className="tool-icon"><Film size={16} aria-hidden="true" /></span>
              <span className="tool-text"><b>Make a 60-second short</b><small>Pick highlights, add captions and mix music</small></span>
              <ArrowUpRight size={15} className="tool-go" aria-hidden="true" />
            </button>
          </li>}
        </ul>
      </div>}
      <div inert={director?.busy}>
      {visible.map(entry => 'job' in entry
        ? (() => { const job = here.find(item => item.id === entry.job); return job ? card(job) : null })()
        : <p key={entry.id} className={`edit-line ${entry.who}`}>{entry.text}</p>)}
      </div>
      {director?.chat}
      <div ref={chatEnd} />
    </div>

    <form className="edit-ask" onSubmit={event => { event.preventDefault(); send() }}>
      <div className="compose">
        {director?.scope}
        <textarea ref={input} rows={2} value={text} maxLength={MAX_REQUEST} aria-label="Ask the AI"
          placeholder={selection ? 'What should I do with the selected words?' : director?'Tell me what to change as you watch…':'Describe an edit or combine several tools…'}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }} />
        <div className="compose-row">
          {(!director||selection)&&<span className="compose-scope" title="Which assistant answers, and what it works on">
            <Sparkles size={15} aria-hidden="true" />
            {selection
              ? <span title={selection.text}>“{selection.text.length > 24 ? `${selection.text.slice(0, 21)}…` : selection.text}”</span>
              : <span>Entire timeline</span>}
          </span>}
          <Choice inline label="AI assistant" value={provider} onChange={chooseProvider}
            options={[{ value: 'local', label: 'On-device model' },
              ...AGENTS.filter(agent => preferences.aiConsent[agent.id]).map(agent => ({ value: agent.id as string, label: agent.name })),
              { value: SETUP as string, label: 'Set up an assistant…' }]} />
          {selection && <button type="button" className="icon-button compact" aria-label="Clear the selection" onClick={onClearSelection}><X size={11} aria-hidden="true" /></button>}
          {working > 0 && <span className="edit-badge" title="Jobs waiting or running">{working}</span>}
          <div className="titlebar-space" />
          <button type="button" className="compose-mic" aria-label="Dictate the request" title="Dictate" onClick={dictate}><Mic size={16} aria-hidden="true" /></button>
          <button type="submit" className="compose-send" disabled={!text.trim()} aria-label="Send" title="Send (Enter)"><ArrowUp size={16} aria-hidden="true" /></button>
        </div>
      </div>
    </form>
  </aside>
}
