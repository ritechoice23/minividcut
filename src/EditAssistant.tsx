import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Film, LoaderCircle, Scissors, Send, Sparkles, Square, Wand2, X } from 'lucide-react'
import { AGENT_CANCELED, AGENT_CHUNK_SECONDS, AGENT_SIGNED_OUT, AgentFormatError, agentMessage, agentMeta, AGENTS, windowCues } from './agents.ts'
import {
  applyChanges, buildAssistPrompt, buildEditPrompt, changeEffect, mergePlans, MAX_REQUEST, parseAssist, parseEditPlan, planToChanges,
  targetMedia, tightenChanges, type AssistContext, type Change, type EditFocus, type EditPlan,
} from './edit-ai.ts'
import {recipes,type Recipe} from './edit-styles'
import {tools,toolDraft,type Tool} from './edit-tools'
import {lockedChange} from './edit-render'
import { JobQueue, type Job } from './edit-jobs.ts'
import { editDuration, type EditDocument } from './edit-doc.ts'
import type { CaptionCue } from './captions'
import type { Range } from './clip'
import type { AgentId, Preferences } from './preferences'

/** At most this many stretches of ten minutes are read, so a very long talk cannot run for ever. */
const MAX_WINDOWS = 8
const SETUP = '__setup'
const BUSY_RETRY_MS = 1500
const BUSY_RETRIES = 80

export type AssistSelection = { media: string; range: Range; text: string }

type Payload =
  | { kind: 'cleanup' | 'hook'; agent: AgentId; media: string; cues: CaptionCue[] }
  | { kind: 'ask'; agent: AgentId; media: string; cues: CaptionCue[]; request: string; context: AssistContext }
type Result = { reply: string; changes: Change[]; note?: string }
type Entry = { id: number; who: 'me' | 'ai'; text: string } | { id: number; job: number }

const clock = (seconds: number) => {
  const whole = Math.round(Math.abs(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms))

export function EditAssistant({ onPreview,onStyle,doc, selected, time, selection, focusSignal, preferences, onPreferences, onOpenAiSettings, onClearSelection, onApply }: {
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
      const ask = async (prompt: string, task: 'edit' | 'assist') => {
        for (let attempt = 0; ; attempt++) {
          try {
            if(signal.stopped||latest.current.preferences.aiProvider!==payload.agent||!latest.current.preferences.aiConsent[payload.agent])throw Error('Assistant permission changed.')
            return await invoke<string>('run_agent_search', {
              provider: payload.agent, quality: current.aiQuality, model: payload.agent === 'opencode' ? current.aiModel || null : null, prompt, task,
            })
          } catch (error) {
            // The assistant answers one request at a time, and Clips may be using it: wait for it instead of failing.
            if (typeof error === 'string' && error.includes('Another assistant task') && attempt < BUSY_RETRIES && !signal.stopped) { await wait(BUSY_RETRY_MS); continue }
            throw error
          }
        }
      }
      const attempts = async <T,>(prompt: string, task: 'edit' | 'assist', read: (raw: string) => T): Promise<T> => {
        // An assistant that answers in the wrong shape gets one more try.
        for (let attempt = 0; ; attempt++) {
          const raw = await ask(prompt, task)
          if (signal.stopped) throw new Error(AGENT_CANCELED)
          try { return read(raw) } catch (error) { if (!(error instanceof AgentFormatError) || attempt) throw error }
        }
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
    }, () => { void invoke('cancel_agent_job').catch(() => {}) })
  }

  useEffect(() => { if(feed.length)chatEnd.current?.scrollIntoView({ block: 'end' }) }, [feed, jobs])
  useEffect(() => { if (focusSignal) input.current?.focus() }, [focusSignal])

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

  const send = () => {
    const request = text.trim().slice(0, MAX_REQUEST)
    if (!request) return
    const style=recipes.find(r=>request.toLowerCase()===r.name.toLowerCase())
    if(style){onStyle(style);setText('');return}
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

  const here = jobs.filter(job => job.edit === doc?.id)
  const visible = feed.filter(entry => !('job' in entry) || here.some(job => job.id === entry.job))
  const working = here.filter(job => job.status === 'queued' || job.status === 'running').length

  return <aside className="edit-assistant" aria-label="AI">
    <header className="edit-panel-head">
      <b><Sparkles size={14} aria-hidden="true" /> AI{working > 0 && <span className="edit-badge" title="Jobs waiting or running">{working}</span>}</b>
      <select className="edit-provider" aria-label="AI assistant" value={provider} onChange={event => chooseProvider(event.target.value)} title="The same choice as Settings, AI">
        <option value="local">On-device model</option>
        {AGENTS.filter(agent => preferences.aiConsent[agent.id]).map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        <option value={SETUP}>Set up an assistant…</option>
      </select>
    </header>

    <div className="edit-chat" role="log" aria-live="polite">
      <details open={!visible.length} className="studio-tools"><summary>AI tools</summary>
        <input type="search" placeholder="Search AI tools" value={query} onChange={e=>setQuery(e.target.value)}/>
        <div className="studio-pills">{['Popular','Video','Audio','Text'].map(c=><button key={c} aria-pressed={category===c} onClick={()=>setCategory(c)}>{c}</button>)}</div>
        {tools.filter(t=>(category==='Popular'||category===t.group)&&t.name.toLowerCase().includes(query.toLowerCase())).map(t=><button key={t.name} onClick={()=>quick(t.name)}><Sparkles size={16}/><span>{t.name}<small>{t.hint}</small></span></button>)}
      </details>
      {visible.map(entry => 'job' in entry
        ? (() => { const job = here.find(item => item.id === entry.job); return job ? card(job) : null })()
        : <p key={entry.id} className={`edit-line ${entry.who}`}>{entry.text}</p>)}
      <div ref={chatEnd} />
    </div>

    <div className="edit-quick">
      <button type="button" className="button outline small" onClick={tighten}><Scissors size={13} aria-hidden="true" /> Tighten</button>
      <button type="button" className="button outline small" onClick={() => preset('cleanup')}><Wand2 size={13} aria-hidden="true" /> Remove retakes</button>
      <button type="button" className="button outline small" onClick={() => preset('hook')}><Film size={13} aria-hidden="true" /> Best opening line</button>
    </div>

    <form className="edit-ask" onSubmit={event => { event.preventDefault(); send() }}>
      {selection && <div className="edit-context" title={selection.text}>
        <span>Selected: “{selection.text.length > 60 ? `${selection.text.slice(0, 57)}…` : selection.text}”</span>
        <button type="button" className="icon-button compact" aria-label="Clear the selection" onClick={onClearSelection}><X size={11} aria-hidden="true" /></button>
      </div>}
      <div className="edit-ask-row">
        <textarea ref={input} rows={2} value={text} maxLength={MAX_REQUEST} aria-label="Ask the AI"
          placeholder={selection ? 'What should I do with the selected words?' : 'Ask the AI to edit… for example “cut the part where I stumble”'}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }} />
        <button type="submit" className="button primary small" disabled={!text.trim()} aria-label="Send" title="Send (Enter)"><Send size={14} aria-hidden="true" /></button>
      </div>
    </form>
  </aside>
}
