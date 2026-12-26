import { Choice } from './ui/controls'
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { ArrowDown, ArrowUp, AtSign, AudioLines, Captions, Clapperboard, Images, Music2, Palette, Scan, Scissors, Slash, Sparkles, Type, X } from 'lucide-react'
import { AGENT_CANCELED, AGENT_CHUNK_SECONDS, AgentFormatError, agentMeta, AGENTS, windowCues } from './agents.ts'
import {
  applyChanges, assistIntro, assistLines, assistTimeline, assistTurn, buildEditPrompt, mergePlans, MAX_REQUEST, parseEditPlan, planToChanges,
  targetMedia, sparingSongs, tightenChanges, type AssistContext, type EditFocus, type EditPlan,
} from './edit-ai.ts'
import { matchedTime, whereChanged } from './edit-director.ts'
import { askHistory, runAsk, settleChanges, soundNote, type AskProgress } from './edit-ask.ts'
import { askEditor, askOnce, cancelAgent, endEditor, withoutTools, type AgentLine } from './edit-agent'
import type { Transcribe } from './agent-tools/hear'
import { workOn, type Job as Work, type Stage } from './agent-tools/work'
import { cutOffRun, forgetRun, saveDraft } from './agent-tools/keep.ts'
import { asksForSeveral, asksToFinish, finishesAtOnce, FINISH_REQUEST, MARKER_REQUEST, REVIEW_REQUEST, saysGo, SERIES_REQUEST } from './agent-tools/prompt.ts'
import type { MadeVideo } from './agent-tools/videos.ts'
import { addWords } from './dictation'
import { recallMessage, sentMessages, type Recall } from './sent-messages'
import { PictureNotice } from './PictureNotice'
import { useDictation } from './useDictation'
import { sampleFrames } from './edit-frames'
import { AgentChoice } from './AgentChoice'
import { EditJobCard, failureText, PastJobCard, type JobResult } from './EditJobCard'
import { ChatStart, STARTER_ICONS, type Starter } from './edits/ChatStart'
import { useChat, useStickToEnd } from './edits/useChat'
import { applyFix, namesIn, nameFixes } from './dictation-names.ts'
import { tidyLog } from './agent-tools/log.ts'
import type { Screen } from './agent-tools/screen.ts'
import { ContextMenu, type MenuState } from './ContextMenu'
import { chatMenu } from './edits/chat-menu'
import type { PastCard } from './edit-chat.ts'
import { pinName } from './EditDirector'
import type { Director } from './useDirector'
import {bRoll} from './edit-sequence'
import {shotSearch} from './shot-search.ts'
import { explainMentions, mentionMatches, mentionQuery } from './edit-mentions.ts'
import { slashMatches, slashQuery, translateLanguage } from './edit-slash.ts'
import {translatedCues,translationPrompt,withTranslation} from './edit-translation'
import {recipes,type Recipe} from './edit-styles'
import {tools,toolDraft,type Tool} from './edit-tools'
import { hearEdit, hearFile } from './hearing'
import { JobQueue, type Job } from './edit-jobs.ts'
import { isClip, type EditDocument } from './edit-doc.ts'
import type { CaptionCue } from './captions'
import { sourceAt, sourceRange } from './edit-time.ts'
import type { Range } from './clip'
import { seesEdit } from './preferences'
import type { AgentId, Preferences } from './preferences'
import { isTightenRequest, songsKept } from './tighten'
import { capabilityHint } from './edit-shotops'

/** At most this many stretches of ten minutes are read, so a very long talk cannot run for ever. */
const MAX_WINDOWS = 8
const SETUP = '__setup'

const TOOL_ICON: Record<string, ReactElement> = {
  scissors: <Scissors size={16} aria-hidden="true" />,
  clapper: <Clapperboard size={16} aria-hidden="true" />,
  frame: <Scan size={16} aria-hidden="true" />,
  waves: <AudioLines size={16} aria-hidden="true" />,
  captions: <Captions size={16} aria-hidden="true" />,
  type: <Type size={16} aria-hidden="true" />,
  music: <Music2 size={16} aria-hidden="true" />,
  palette: <Palette size={16} aria-hidden="true" />,
  images: <Images size={16} aria-hidden="true" />,
  finish: <Sparkles size={16} aria-hidden="true" />,
}

/** Everything "/" brings up: the whole job, the quick tools, then the two that need more than a draft. */
const SLASH_TOOLS = [
  { name: 'Finish this video', icon: 'finish', hint: 'A plan first, then cuts, captions and checks until it is ready to export' },
  { name: 'Finish with a second look', icon: 'finish', hint: 'The same, then someone who did not make the edit checks it. Uses more of your plan' },
  { name: 'Make several videos', icon: 'clapper', hint: 'One recording into a set of finished videos, each saved on its own' },
  { name: 'Review this edit', icon: 'frame', hint: 'A strict second look: what to fix, and why. Changes nothing' },
  { name: 'Do my markers', icon: 'clapper', hint: 'Works through the changes you asked for on the timeline' },
  ...tools,
  { name: 'Find B-roll', icon: 'images', hint: 'Match footage to the transcript' },
  { name: 'Translate captions', icon: 'captions', hint: 'Then type a language' },
] as const
const JOB_NAME: Record<Work, SlashName> = { finish: 'Finish this video', thorough: 'Finish with a second look', several: 'Make several videos', review: 'Review this edit' }
type SlashName = (typeof SLASH_TOOLS)[number]['name']

export type AssistSelection = { media: string; range: Range; text: string }

type MenuRow = { name: string; hint: string; icon: ReactElement; pick: () => void }

type Payload =
  | {kind:'translate';agent:AgentId;media:string;cues:CaptionCue[];language:string}
  | { kind: 'cleanup' | 'hook'; agent: AgentId; media: string; cues: CaptionCue[] }
  | { kind: 'ask'; agent: AgentId; request: string; context: AssistContext; near?: { media: string; time: number }; time: number; selection: string[]; stage?: Stage }
type Result = JobResult & { translation?: { media: string; language: string; cues: CaptionCue[] } }
/** First passes already asked for, so opening the panel again does not ask twice. */
const passed = new WeakSet<object>()

/** A request as it is kept for later. */
function cardOf(job: Job<Result, Payload>, progress?: AskProgress, picks?: ReadonlySet<string>): PastCard {
  const who = job.payload ? agentMeta(job.payload.agent).name : ''
  const unfinished = job.status === 'queued' || job.status === 'running'
  const log = job.result?.log ?? progress?.log
  return {
    label: job.label, who, status: job.status === 'done' ? 'done' : job.status === 'failed' ? 'failed' : 'stopped',
    reply: job.result?.reply ?? '',
    changes: (job.result?.changes ?? []).filter(change => !picks || picks.has(change.id)).map(({ label, detail }) => ({ label, detail })),
    ...(log?.length ? { log: tidyLog(log).map(({ kind, text }) => ({ kind, text })) } : {}),
    ...(job.result?.note ? { note: job.result.note } : unfinished ? { note: 'The app was closed before this was finished.' } : {}),
    ...(job.status === 'failed' ? { error: failureText(job.error, who) } : {}),
    ...(job.result?.length ? { length: job.result.length } : {}), ...(job.result?.seconds ? { seconds: job.result.seconds } : {}),
  }
}

const clock = (seconds: number) => {
  const whole = Math.round(Math.abs(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export function EditAssistant({ director,seed,onPreview,onStyle,doc, selected, time, selection, focusSignal, preferences, onPreferences, onOpenAiSettings, peaks, onClearSelection, transcribe, onExportDraft, onSaveVideo, videos, missing, screen }: {
  director:{view:Director;pass?:{text:string}|null;panel?:ReactElement;ask:(text:string)=>boolean;chat:ReactElement;review:ReactElement;add:()=>void;scope:ReactElement}
  seed:string
  onPreview:(draft:EditDocument,label:string)=>void
  onStyle:(recipe:Recipe)=>void
  /** What the timeline shows: the open preview, or else the saved edit. */
  doc: EditDocument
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
  /** Lets the assistant find out what is said in a file. */
  transcribe: Transcribe
  /** Exports a finished draft, when the assistant was asked to. */
  onExportDraft?: (draft: EditDocument) => void
  /** Saves a finished draft as an edit of its own. */
  onSaveVideo: (draft: EditDocument, name: string) => Promise<{ id: string; name: string }>
  /** What the window shows, for when the assistant is asked about it. */
  screen: () => Screen
  /** The videos made from this recording; `working` while a request still runs. */
  videos: (working: boolean) => ReactElement
  /** Media whose file is gone from the disk. */
  missing: ReadonlySet<string>
  /** Loudness of each media, as the timeline draws it. */
  peaks: Record<string, readonly number[] | undefined>
}) {
  const [pointed, point] = useState(0)
  const [dismissed, dismiss] = useState('')
  /** The document each job's changes were worked out on. */
  const bases=useRef(new Map<number, EditDocument>())
  const [progress, setProgress] = useState<Record<number, AskProgress>>({})
  /** Finished requests whose changes did not reach the timeline. */
  const [missed, setMissed] = useState<ReadonlyMap<number, readonly string[]>>(new Map())
  const [jobs, setJobs] = useState<readonly Job<Result, Payload>[]>([])
  const [picks, setPicks] = useState<Record<number, Set<string>>>({})
  const [text, setText] = useState('')
  const [caret, setCaret] = useState(0)
  const input = useRef<HTMLTextAreaElement>(null)
  const chatBox = useRef<HTMLDivElement>(null)
  const chatLines = useRef<HTMLDivElement>(null)
  const { away, toEnd } = useStickToEnd(chatBox, chatLines)
  const [owner]=useState(()=>crypto.randomUUID())

  const provider = preferences.aiProvider
  const agentId: AgentId | null = provider !== 'local' && preferences.aiConsent[provider] ? provider : null
  const agentName = agentId ? agentMeta(agentId).name : ''

  // The queue's work reads the latest preferences when it runs, not when it was asked.
  const view = director.view
  const latest = useRef({ preferences, doc, peaks, view, onSaveVideo, onExportDraft, missing, screen })
  latest.current = { preferences, doc, peaks, view, onSaveVideo, onExportDraft, missing, screen }

  const chat = useChat(doc.id, id => { const job = queue.current?.list.find(entry => entry.id === id); return job && cardOf(job, progress[id], picks[id]) }, useMemo(() => [jobs, progress, picks], [jobs, progress, picks]))
  const { feed, turns, planned } = chat
  const say = (who: 'me' | 'ai' | 'note', line: string) => { chat.say(who, line); if (who === 'me') toEnd() }
  const track = chat.track

  const shown = useRef(new Set<number>())
  /** Puts a finished job's result on the timeline as a preview. */
  const place = (job: Job<Result, Payload>) => {
    const { doc: base, view: now } = latest.current
    const { translation, changes = [] } = job.result!
    if (job.edit !== base.id || (!translation && !changes.length)) return
    const settled = settleChanges(base, changes, now.pins)
    const draft = translation ? withTranslation(base, translation.media, translation.language, translation.cues) : settled.draft
    bases.current.set(job.id, base)
    setPicks(current => ({ ...current, [job.id]: new Set(settled.kept.map(change => change.id)) }))
    if (settled.skipped.length) say('ai', `Left out: ${settled.skipped.slice(0, 3).join('; ')}.`)
    if (!now.stage(job.id, base, draft, job.label, 'done')) say('ai', 'It is ready, but the preview was busy. Ask again to see it.')
  }

  /** One free-form request. Every finished operation is on the timeline before the answer is complete. */
  const converse = async (job: Job<Result, Payload>, payload: Extract<Payload, { kind: 'ask' }>, line: AgentLine): Promise<Result> => {
    const { doc: base, view: { pins }, peaks: loud } = latest.current
    if (job.edit !== base.id) throw Error('The edit was closed before this could start.')
    const label = job.label
    let from = base
    let placed = false
    /** A transcript can finish or a clip can move during a long think. Until something is shown, the edit as it is now is what counts. */
    const current = () => {
      const now = latest.current.doc
      if (!placed && now.id === job.edit) from = now
      return from
    }
    const stage = (draft: EditDocument, live: boolean) => {
      if (line.stopped() || !latest.current.view.stage(job.id, from, draft, label, live ? 'live' : 'done')) return false
      placed = draft !== from
      bases.current.set(job.id, from)
      return true
    }
    if (!toolless.current.has(payload.agent)) {
      const saved: MadeVideo['name'][] = []
      try {
        const result = await workOn({
          line, request: [payload.request, explainMentions(base, payload.request)].filter(Boolean).join('\n'), stage: payload.stage, words: payload.context.selection?.text, time: payload.time, selection: payload.selection, pins,
          locks: pins.map(pin => pinName(base, pin)), missing: [...latest.current.missing], pictures: seesEdit(latest.current.preferences, payload.agent), turns: turns.current, current, label: job.label,
          show: stage, save: async (draft, name) => { const made = await latest.current.onSaveVideo(draft, name); saved.push(made.name); return made }, onExport: latest.current.onExportDraft, transcribe, screen: () => latest.current.screen(), seesWindow: latest.current.preferences.aiWindow, progress: state => setProgress(all => ({ ...all, [job.id]: state })),
        })
        if (line.stopped()) throw Error(AGENT_CANCELED)
        // Until something was done, the plan is still what is being talked about.
        planned.current = payload.stage?.part === 'plan' || (payload.stage?.part === 'answer' && !result.changes.length && !result.videos) ? payload.stage.job : undefined
        turns.current.push({ request: payload.request, reply: result.reply, steps: [...(result.videos ?? []).map(video => `Saved the video “${video.name}”`), ...result.changes.map(change => change.label)] })
        return result
      } catch (error) {
        if (saved.length) say('ai', `Saved before it stopped: ${saved.join(', ')}.`)
        if (!withoutTools(error)) throw error
        toolless.current.add(payload.agent)
      }
    }
    if (payload.stage?.job === 'several') throw Error('Making several videos needs an assistant that can work in the editor, and this one could not reach it. Update it, or choose another one, and try again.')
    const { lines, note } = assistLines(base, payload.near)
    const intro = assistIntro(lines, id => base.media.find(media => media.id === id)?.name ?? id)
    const seen = seesEdit(latest.current.preferences, payload.agent)
    const look = async (doc: EditDocument) => seen ? sampleFrames(doc, line.stopped) : { times: [], images: [] }
    const turnFor = (doc: EditDocument, request: string, frames: number[]) => assistTurn({ frames,
      request, lines, context: payload.context, timeline: assistTimeline(doc, payload.time, payload.selection),
      locks: pins.map(pin => pinName(doc, pin)), sound: soundNote(doc, loud, songs),
    })
    const songs = new Map([...await hearEdit(base)].map(([id, heard]) => [id, heard.songs]))
    const history = askHistory(turns.current)
    const before = await look(base)
    const result = await runAsk({
      base: current, lines, time: payload.time, selection: payload.selection, pins, stage,
      progress: state => setProgress(all => ({ ...all, [job.id]: state })),
      send: (problem, report) => askEditor(line, {
        intro, history, images: before.images,
        turn: turnFor(base, payload.request, before.times) + (problem ? `\nYour last answer could not be used: ${problem} Answer the request again in full.` : ''),
      }, report),
      // One look at the result, when something could not be done or the assistant may see it.
      again: async (draft, skipped, report) => {
        if (!skipped.length && !seen) return null
        const after = await look(draft)
        const missed = skipped.length ? `, except these, which could not be done: ${skipped.slice(0, 8).join('; ')}` : ''
        return { raw: await askEditor(line, {
          intro, history, images: after.images,
          turn: turnFor(draft, `Your changes are on the timeline above${missed}. The request was: ${payload.request}`.slice(0, MAX_REQUEST), after.times)
            + '\nCheck the result once. Return only operations that fix a clear mistake or do what could not be done in another way; otherwise none, with an empty reply.',
        }, report) }
      },
    })
    if (line.stopped()) throw Error(AGENT_CANCELED)
    if (result.missed) { const landed = result.missed; setMissed(all => new Map(all).set(job.id, landed)) }
    turns.current.push({ request: payload.request, reply: result.reply, steps: result.changes.map(change => change.label) })
    return { ...result, note: [note, result.note].filter(Boolean).join(' ') || undefined }
  }
  /** Set when the assistant could not reach the editor's tools, so it answers in one go from then on. */
  const toolless = useRef(new Set<AgentId>())

  const queue = useRef<JobQueue<Result, Payload> | null>(null)
  if (!queue.current) {
    queue.current = new JobQueue<Result, Payload>(async (job, signal) => {
      const payload = job.payload
      const line: AgentLine = { owner: owner + job.id, provider: payload.agent, preferences: () => latest.current.preferences, stopped: () => signal.stopped }
      const attempts = async <T,>(prompt: string, task: 'edit' | 'assist', read: (raw: string) => T): Promise<T> => {
        // An assistant that answers in the wrong shape gets one more try.
        for (let attempt = 0; ; attempt++) {
          const raw = await askOnce(line, prompt, task)
          if (signal.stopped) throw new Error(AGENT_CANCELED)
          try { return read(raw) } catch (error) { if (!(error instanceof AgentFormatError) || attempt) throw error }
        }
      }
      if (payload.kind === 'ask') {
        const began = Date.now()
        return { ...await converse(job, payload, line), seconds: Math.round((Date.now() - began) / 1000) }
      }
      // These read one video as it was when they were asked; what they find is placed on the timeline as it is when they finish.
      if(payload.kind==='translate'){
        const cues:CaptionCue[]=[]
        for(let j=0;j<payload.cues.length;j+=24){
          if(signal.stopped)throw Error('Cancelled')
          const batch=payload.cues.slice(j,j+24)
          cues.push(...await attempts(translationPrompt(batch,payload.language),'assist',raw=>translatedCues(batch,raw)))
        }
        return {changes:[],reply:'Translation ready. Word times are estimated.',translation:{media:payload.media,language:payload.language,cues}}
      }
      const focus: EditFocus = payload.kind
      const windows = windowCues(payload.cues, AGENT_CHUNK_SECONDS)
      const plans: EditPlan[] = []
      for (const part of windows.slice(0, MAX_WINDOWS)) {
        if (signal.stopped) throw new Error(AGENT_CANCELED)
        plans.push(await attempts(buildEditPrompt({ cues: part, focus }), 'edit', raw => parseEditPlan(raw, part, focus)))
      }
      const file = focus === 'cleanup' ? latest.current.doc.media.find(media => media.id === payload.media) : undefined
      const songs = file ? (await hearFile(file, payload.cues))?.songs ?? [] : []
      const changes = planToChanges(sparingSongs(mergePlans(plans), songs), payload.media)
      const reply = changes.length ? '' : focus === 'cleanup' ? 'I found nothing worth cutting.' : 'I didn’t find an opening line that beats yours.'
      return { reply, changes, ...(windows.length > MAX_WINDOWS ? { note: `It read the first ${Math.round(MAX_WINDOWS * AGENT_CHUNK_SECONDS / 60)} minutes of ${Math.round((payload.cues[payload.cues.length - 1]?.end ?? 0) / 60)}. To work on later parts, pick their words and ask again.` } : {}) }
    }, list => {
      setJobs(list)
      // Work that was not shown while it was written goes on the timeline as soon as it is ready.
      for (const job of list) if (job.status === 'done' && job.result && !shown.current.has(job.id)) {
        shown.current.add(job.id)
        if (job.payload?.kind !== 'ask') place(job)
      }
      // A finished job starts with every change ticked.
      setPicks(current => {
        let next = current
        for (const job of list) if (job.status === 'done' && job.result && !(job.id in next)) next = { ...next, [job.id]: new Set(job.result.changes.map(change => change.id)) }
        return next
      })
    }, job => { cancelAgent(owner + job.id); latest.current.view.rest(job.id) })
  }

  useEffect(()=>()=>{for(const job of queue.current?.list??[])queue.current?.stop(job.id)},[])
  useEffect(()=>{
    for(const job of queue.current?.list??[])if(job.payload&&job.payload.agent!==agentId)queue.current?.stop(job.id)
    return endEditor
  },[agentId])
  // Changes that were not kept when the app closed are offered once, not put back unasked.
  const [cutOff, setCutOff] = useState(() => cutOffRun(localStorage, doc))
  const letGo = () => { setCutOff(null); forgetRun(localStorage) }
  const pickUp = () => {
    if (!cutOff) return
    letGo()
    if (doc.updatedAt === cutOff.draft.updatedAt) onPreview(cutOff.draft, cutOff.label)
    else say('ai', 'The edit has changed since then, so I left it as it is. Ask again and I will work from what is there now.')
  }
  // What is on screen but not kept yet survives a reload; once it is kept or discarded there is nothing to save.
  const waiting = view.run && !view.run.stream && !view.run.ai?.live ? view.run : undefined
  const open = useRef(false)
  useEffect(() => {
    if (open.current && !view.run) forgetRun(localStorage)
    open.current = !!view.run
    if (!waiting) return
    setCutOff(null)
    const timer = window.setTimeout(() => saveDraft(localStorage, waiting.base, waiting.draft, waiting.label, waiting.step, true), 500)
    return () => clearTimeout(timer)
  }, [view.run, waiting?.draft])
  // What the preview reports belongs in the conversation, in the order it happened.
  const heard = useRef(view.log.at(-1)?.id ?? 0)
  const asked = useRef('')
  useEffect(() => {
    for (const { id, text } of view.log) if (id > heard.current) {
      heard.current = id
      if (text !== asked.current) say(/^(✓|Preview\b)/.test(text) ? 'note' : 'me', text.replace(/^✓ /, ''))
    }
  }, [view.log])
  useEffect(() => { if(focusSignal){if(seed)setText(seed);input.current?.focus()} }, [focusSignal])

  const quick=async(name:Tool)=>{
    if(name==='Tighten speech')return tighten()
    try{onPreview(toolDraft(doc,name,selected),name)}catch(error){say('ai',error instanceof Error?error.message:'No changes available.')}
  }

  const chooseProvider = (value: string) => {
    if (value === SETUP) { onOpenAiSettings(); return }
    onPreferences({ ...preferences, aiProvider: value as Preferences['aiProvider'] })
  }

  /** The video a request is about, or a note to the person saying why there is none. */
  const aim = () => {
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

  const tightening = useRef(false)
  const tighten = async () => {
    if (tightening.current) return
    say('me', 'Tighten pauses and filler words')
    if (!doc.media.some(media => media.kind === 'video' && media.transcript.length)) { say('ai', 'I need the words first. On the Media tab, press the microphone next to a video.'); return }
    tightening.current = true
    // Hours of sound take a while the first time.
    const slow = window.setTimeout(() => say('note', 'Listening for pauses and singing…'), 800)
    const heard = await hearEdit(doc).finally(() => { tightening.current = false; clearTimeout(slow) })
    // The edit may have changed or been closed while its sound was measured.
    const now = latest.current.doc
    if (now.id !== doc.id) return
    const changes = tightenChanges(now, heard)
    const said = now.items.filter(isClip).map(clip => songsKept(heard.get(clip.media), [sourceRange(clip)])).find(Boolean)
    const kept = said ? ` ${said}` : ''
    if (!changes.length) { say('ai', `Nothing to tighten. There are no long pauses or filler words.${kept}`); return }
    track(queue.current!.record(doc.id, 'Tighten pauses and filler words', { reply: `Found ${changes.map(change => change.detail).join('; ')}.${kept}`, changes }))
  }

  const preset = (focus: EditFocus) => {
    say('me', focus === 'cleanup' ? 'Remove retakes and mistakes' : 'Find the best opening line')
    const media = aim()
    if (!media || !needAgent()) return
    track(queue.current!.add(doc.id, focus === 'cleanup' ? 'Remove retakes and mistakes' : 'Find the best opening line',
      { kind: focus, agent: agentId!, media: media.id, cues: media.transcript }))
  }

  const translate=(language:string)=>{
    if(!needAgent())return
    const selectedItem=doc.items.find(i=>i.id===selected)
    const media=selectedItem&&'media' in selectedItem?doc.media.find(m=>m.id===selectedItem.media):aim()
    if(!media?.transcript.length){say('ai','Transcribe the selected media first.');return}
    track(queue.current!.add(doc.id,'Translate to '+language,{kind:'translate',agent:agentId!,media:media.id,cues:media.transcript,language:language.trim()}))
  }
  /** Asks for the same thing once more. */
  const retry = (job: Job<Result, Payload>) => job.payload?.kind === 'ask' ? () => { const { request, stage } = job.payload as Extract<Payload, { kind: 'ask' }>; ask(request, stage) } : undefined
  const send = () => {
    const request = text.trim().slice(0, MAX_REQUEST)
    if (!request) return
    if (cutOff && /^continue[.! ]*$/i.test(request)) {
      setText('')
      pickUp()
      return
    }
    const language = translateLanguage(request)
    if (language !== null) {
      if (!language) { say('ai', 'Type a language after /translate, for example /translate French.'); return }
      say('me', 'Translate to ' + language)
      setText('')
      translate(language)
      return
    }
    // Going ahead with a plan is for the assistant that made it.
    if (planned.current && agentId && !toolless.current.has(agentId)) { setText(''); ask(request, { job: planned.current, part: saysGo(request) ? 'go' : 'answer' }); return }
    if (finishesAtOnce(request)) { setText(''); ask(request, { job: 'finish', part: 'now' }); return }
    if (asksToFinish(request)) { setText(''); ask(FINISH_REQUEST, { job: 'finish', part: 'plan' }); return }
    if (agentId && !toolless.current.has(agentId) && asksForSeveral(request)) { setText(''); ask(request, { job: 'several', part: 'plan' }); return }
    if(director.ask(request)){asked.current=request;say('me',request);setText('');return}
    const exactStyle=recipes.find(r=>request.toLowerCase()===r.name.toLowerCase())
    if(exactStyle){onStyle(exactStyle);setText('');return}
    // Tightening is built in and needs no assistant, so it never takes the assistant route.
    if(isTightenRequest(request)){setText('');tighten();return}
    const tool=tools.find(t=>request.toLowerCase()===t.name.toLowerCase())
    if(tool){quick(tool.name);setText('');return}
    setText('')
    ask(request)
  }
  /** The notice about pictures shows until it is answered, or a request is sent with it on screen. */
  const telling = !!agentId && preferences.aiFrames[agentId] && !preferences.aiFramesTold
  /** `unasked` is work the app starts by itself, before anyone could have read the notice. */
  const ask = (request: string, stage?: Stage, unasked = false) => {
    if (telling && !unasked) {
      const told = { ...preferences, aiFramesTold: true }
      latest.current = { ...latest.current, preferences: told }
      onPreferences(told)
    }
    say('me', request)
    if (!doc.items.length) { say('ai', 'Add something to the timeline first. ' + capabilityHint); return }
    if (!needAgent()) return
    const words = targetMedia(doc, { time, selectedItem: selected ?? undefined, media: selection?.media })
    const media = words?.transcript.length ? words : undefined
    const item = doc.items.find(entry => entry.id === selected)
    const context: AssistContext = {
      media: media?.id,
      playhead: undefined,
      ...(media && selection && selection.media === media.id ? { selection: { ...selection.range, text: selection.text } } : {}),
      ...(item ? { item: `${item.kind === 'text' ? 'a text' : `a ${item.kind}`} from ${clock(item.start)} to ${clock(item.start + item.length)} on the timeline` } : {}),
    }
    const clip = media && doc.items.find(entry => entry.kind === 'clip' && entry.media === media.id && time >= entry.start && time < entry.start + entry.length)
    if (media && clip && clip.kind === 'clip') context.playhead = sourceAt(clip, time)
    // “go” says nothing about what was done once it is in the history.
    const label = stage && stage.part !== 'answer' ? JOB_NAME[stage.job] : request.length > 60 ? `${request.slice(0, 57)}…` : request
    track(queue.current!.add(doc.id, label,
      { kind: 'ask', agent: agentId!, request, context, near: media && { media: media.id, time: context.selection?.start ?? context.playhead ?? 0 }, time, selection: selected ? [selected] : [], stage }))
    planned.current = undefined
  }

  /** Ticking or unticking a change rebuilds the preview from what the job started with. */
  const toggle = (job: Job<Result, Payload>, id: string) => {
    const base = bases.current.get(job.id)
    if (!base || !job.result) return
    const next = new Set(picks[job.id] ?? [])
    const changes = job.result.changes
    const at = changes.findIndex(change => change.id === id)
    const on = !next.has(id)
    if (on) next.add(id); else next.delete(id)
    // Steps build on each other: without one, those after it go too, and with one, those before it come back.
    if (changes[at]?.kind === 'step') changes.forEach((change, place) => { if (on && place < at) next.add(change.id); else if (!on && place > at) next.delete(change.id) })
    const { draft } = settleChanges(base, job.result.changes.filter(change => next.has(change.id)), view.pins)
    if (view.stage(job.id, base, draft, job.label, 'pick')) setPicks(current => ({ ...current, [job.id]: next }))
  }
  /** Puts changes that never reached the timeline on it, as it is now. */
  const placeMissed = (job: Job<Result, Payload>) => {
    if (job.result!.changes.some(change => change.kind === 'step')) { say('ai', 'The edit has moved on. Ask again and I will work from what is there now.'); return }
    // Some may be on the timeline already, unless the person discarded them: doing a cut twice would remove too much.
    const there = doc === bases.current.get(job.id) ? [] : missed.get(job.id) ?? []
    const { draft, kept } = settleChanges(doc, job.result!.changes.filter(change => !there.includes(change.label)), view.pins)
    if (!kept.length) { say('ai', 'None of these fit the edit any more. Ask again and I will work from what is there now.'); return }
    if (!view.stage(job.id, doc, draft, job.label, 'pick')) { say('ai', 'Another preview is in the way. Keep or discard it, then try again.'); return }
    bases.current.set(job.id, doc)
    setPicks(current => ({ ...current, [job.id]: new Set(kept.map(change => change.id)) }))
    setMissed(all => new Map([...all].filter(([id]) => id !== job.id)))
  }
  /** Brings the playhead to the moment a change is about, in the version on screen now. */
  const showChange = (job: Job<Result, Payload>, id: string) => {
    const base = bases.current.get(job.id)
    const changes = job.result?.changes ?? []
    const at = changes.findIndex(change => change.id === id)
    if (!base || at < 0) return
    const [before, after] = [applyChanges(base, changes.slice(0, at)), applyChanges(base, changes.slice(0, at + 1))]
    view.playback.pause()
    view.playback.seek(matchedTime(after, doc, whereChanged(before, after)))
  }
  const editable = (job: Job<Result, Payload>) => view.run?.ai?.job === job.id || (!view.run?.before && bases.current.get(job.id) === doc)

  const slash = slashQuery(text)
  const pointing = slash === null && dismissed !== text ? mentionQuery(text, caret) : null
  const things = pointing ? mentionMatches(doc, pointing.query) : []
  const menu: readonly MenuRow[] | null = dismissed === text ? null
    : slash !== null ? slashMatches(SLASH_TOOLS, slash).map(tool => ({ name: tool.name, hint: tool.hint, icon: TOOL_ICON[tool.icon], pick: () => pickTool(tool.name) }))
      : things.length ? things.map(thing => ({ name: `@${thing.name}`, hint: thing.hint, icon: <AtSign size={16} aria-hidden="true" />, pick: () => pointAt(thing.name) })) : null
  const active = menu?.length ? Math.min(pointed, menu.length - 1) : 0
  /** Puts the chosen name where the “@” was typed. */
  const pointAt = (name: string) => {
    const before = `${text.slice(0, pointing!.from)}@${name} `
    const next = (before + text.slice(caret).trimStart()).slice(0, MAX_REQUEST)
    point(0)
    setText(next)
    setCaret(before.length)
    window.requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(before.length, before.length) })
  }
  const docNow = useRef(doc)
  docNow.current = doc
  const pickTool = (name: SlashName) => {
    point(0)
    if (name === 'Translate captions') { setText('/translate '); input.current?.focus(); return }
    setText('')
    if (name === 'Finish with a second look') { ask(FINISH_REQUEST, { job: 'thorough', part: 'plan' }); return }
    if (name === 'Finish this video') { ask(FINISH_REQUEST, { job: 'finish', part: 'plan' }); return }
    if (name === 'Review this edit') { ask(REVIEW_REQUEST, { job: 'review', part: 'plan' }); return }
    if (name === 'Do my markers') {
      if (!doc.markers?.some(marker => marker.state === 'todo')) { say('ai', 'No marker asks for anything yet. Press M to add one, then right click it and choose “Ask for a change here”.'); return }
      ask(MARKER_REQUEST)
      return
    }
    if (name === 'Make several videos') { ask(SERIES_REQUEST, { job: 'several', part: 'plan' }); return }
    if (name === 'Find B-roll') {
      void shotSearch.pairings(doc).then(pairings => {
        // The edit may have changed while the footage was compared.
        if (docNow.current !== doc) { say('ai', 'The edit changed while I was looking. Try again.'); return }
        const next = bRoll(doc, pairings)
        if (next === doc) say('ai', 'No unused footage matched the transcript.')
        else onPreview(next, 'B-roll')
      })
      return
    }
    // With a preview open the director amends it; otherwise the tool makes a fresh preview.
    if (view.run && director.ask(name)) { asked.current = name; say('me', name); return }
    quick(name)
  }
  useEffect(() => { document.getElementById(owner + '-tool-' + active)?.scrollIntoView({ block: 'nearest' }) }, [active, menu?.length])
  const menuKeys = (event: React.KeyboardEvent) => {
    if (menu === null) return false
    if (event.key === 'Escape') { dismiss(text); return true }
    if (!menu.length) return event.key === 'Enter' && !event.shiftKey
    if (event.key === 'ArrowDown') { point((active + 1) % menu.length); return true }
    if (event.key === 'ArrowUp') { point((active - 1 + menu.length) % menu.length); return true }
    if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) { menu[active].pick(); return true }
    return false
  }
  /** Up and Down bring back what was sent, ready to change or send again. */
  const recalled = useRef<Recall | null>(null)
  const recallKeys = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false
    const { selectionStart: start, selectionEnd: end } = event.currentTarget
    const next = recallMessage(sentMessages(chat.feed), recalled.current, text, { start, end }, event.key === 'ArrowUp' ? 'up' : 'down')
    if (!next) return false
    recalled.current = next
    setText(next.text)
    dismiss(next.text)
    requestAnimationFrame(() => { input.current?.setSelectionRange(next.text.length, next.text.length); if (input.current) input.current.scrollTop = input.current.scrollHeight })
    return true
  }
  // The first pass of a new edit, from what the person said about it before it opened.
  useEffect(() => {
    const pass = director.pass
    if (!pass || passed.has(pass)) return
    passed.add(pass)
    if (agentId) ask(pass.text, undefined, true); else director.ask(pass.text)
  }, [director.pass])
  const [dictated, setDictated] = useState('')
  const { button: microphone, notice: dictation } = useDictation({
    // The preview would be heard and written down too.
    onStart: () => view.playback.pause(),
    insert: words => {
      const added = addWords(text, words, MAX_REQUEST)
      setText(added.text)
      setDictated(words)
      if (added.cut) say('ai', 'That was more than one request can hold, so the end is missing. Send this part first, then say the rest.')
      input.current?.focus()
    },
  })

  /** Names of this edit that what was just said may have meant. Gone once it is sent or typed over. */
  const fixes = useMemo(() => dictated && text.includes(dictated) ? nameFixes(dictated, namesIn(doc)) : [], [dictated, text, doc])
  const here = jobs.filter(job => job.edit === doc.id)
  const starters: Starter[] = [
    { name: 'Finish this video', hint: 'A plan first, then cuts, captions and checks', icon: STARTER_ICONS.finish, run: () => pickTool('Finish this video') },
    { name: 'Tighten the talking', hint: 'Shorten pauses, cut ums and ahs', icon: STARTER_ICONS.tighten, run: tighten },
    { name: 'Make short videos from it', hint: 'Each one saved as an edit of its own', icon: STARTER_ICONS.several, run: () => pickTool('Make several videos') },
    { name: 'Open with the best line', hint: 'Find a hook and put it first', icon: STARTER_ICONS.opening, run: () => preset('hook') },
    { name: 'Tell me what to improve', hint: 'A strict look that changes nothing', icon: STARTER_ICONS.review, run: () => pickTool('Review this edit') },
  ]
  const [lineMenu, setLineMenu] = useState<MenuState>(null)
  const visible = feed.filter(entry => !('job' in entry) || here.some(job => job.id === entry.job))
  const working = here.filter(job => job.status === 'queued' || job.status === 'running').length

  return <aside className="edit-assistant" aria-label="AI">
    <ContextMenu menu={lineMenu} onClose={() => setLineMenu(null)} />

    {director.panel}
    <div className="edit-chat" hidden={!!director.panel} role="log" aria-live="polite" ref={chatBox}
      onContextMenu={event => { const next = chatMenu(event, { reuse: line => { setText(line.slice(0, MAX_REQUEST)); input.current?.focus() }, clear: chat.clear, empty: !visible.length || working > 0 }); event.stopPropagation(); if (next !== undefined) { event.preventDefault(); setLineMenu(next) } }}><div className="chat-lines" ref={chatLines}>
      {!visible.length && !view.run && !cutOff && <ChatStart empty={!doc.items.length} starters={starters} onAdd={director.add} />}
      {visible.map(entry => 'card' in entry ? <PastJobCard key={entry.id} card={entry.card} /> : 'job' in entry
        ? (() => { const job = here.find(item => item.id === entry.job); return job ? <EditJobCard key={entry.id} job={job} agentName={job.payload ? agentMeta(job.payload.agent).name : ''} progress={progress[job.id]} picks={picks[job.id]} editable={editable(job)}
          onToggle={id => toggle(job, id)} onShow={id => showChange(job, id)} onPlace={missed.has(job.id) ? () => placeMissed(job) : undefined} onStop={() => queue.current!.stop(job.id)} onRetry={retry(job)} /> : null })()
        : <div key={entry.id} className={`edit-line ${entry.who}`} data-message>{entry.text}</div>)}
      {videos(working > 0)}
      {director.chat}
      {cutOff && !view.run && <div className="edit-offer" role="status">
        <p>{cutOff.done ? <>“{cutOff.label}” was ready but not kept when the app closed.</> : <>The app closed while I was working on “{cutOff.label}”. {cutOff.steps} step{cutOff.steps === 1 ? ' was' : 's were'} done.</>}</p>
        <div><button type="button" className="button primary small" onClick={pickUp}>Show it again</button><button type="button" className="button outline small" onClick={letGo}>Leave it</button></div>
      </div>}
    </div></div>
    {away && !director.panel && <button type="button" className="chat-latest" onClick={toEnd}><ArrowDown size={13} aria-hidden="true" /> Latest</button>}
    {!director.panel && director.review}

    {!director.panel && <form className="edit-ask" onSubmit={event => { event.preventDefault(); if (menu === null) send() }}>
      {menu && <ul className="slash-menu" id={owner + '-tools'} role="listbox" aria-label={slash === null ? 'Things in this edit' : 'Tools'}>
        {menu.map((tool, at) => <li key={tool.name} id={owner + '-tool-' + at} role="option" aria-selected={at === active}
          onMouseEnter={() => point(at)} onMouseDown={event => event.preventDefault()} onClick={tool.pick}>
          <span className="tool-icon">{tool.icon}</span>
          <span className="tool-text"><b>{tool.name}</b><small>{tool.hint}</small></span>
        </li>)}
        {!menu.length && <li className="slash-none" role="presentation">No tool matches.</li>}
      </ul>}
      <div className="compose">
        {director.scope}
        {telling && <PictureNotice preferences={preferences} onPreferences={onPreferences} />}
        {dictation}
        {fixes.length > 0 && <div className="name-fixes" role="group" aria-label="Names you may have said">
          <span>Did you mean</span>
          {fixes.map(fix => <button key={fix.at} type="button" className="button small outline" title={`Replace “${fix.heard}”`}
            onClick={() => { const right = applyFix(dictated, fix); setText(text.replace(dictated, () => right)); setDictated(right); input.current?.focus() }}>{fix.name}</button>)}
          <button type="button" className="icon-button compact" aria-label="Leave the words as they are" onClick={() => setDictated('')}><X size={11} aria-hidden="true" /></button>
        </div>}
        <textarea ref={input} rows={2} value={text} maxLength={MAX_REQUEST} aria-label="Ask the AI"
          aria-controls={menu ? owner + '-tools' : undefined} aria-activedescendant={menu?.length ? owner + '-tool-' + active : undefined}
          placeholder={selection ? 'What should I do with the selected words?' : working ? 'Add to it, or ask for the next thing' : chat.feed.length ? 'Ask for an edit. / for tools, @ to point, ↑ for past messages' : 'Ask for an edit. / for tools, @ to point at something'}
          onChange={event => { setText(event.target.value); setCaret(event.target.selectionStart); point(0); dismiss('') }}
          onSelect={event => setCaret(event.currentTarget.selectionStart)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (menuKeys(event) || recallKeys(event)) { event.preventDefault(); event.stopPropagation(); return }
            if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send() }
          }} />
        <div className="compose-row">
          {selection&&<span className="compose-scope" title="Which assistant answers, and what it works on">
            <Sparkles size={15} aria-hidden="true" />
            <span title={selection.text}>“{selection.text.length > 24 ? `${selection.text.slice(0, 21)}…` : selection.text}”</span>
          </span>}
          <Choice inline label="AI assistant" value={provider} onChange={chooseProvider}
            options={[{ value: 'local', label: 'Built-in commands' },
              ...AGENTS.filter(agent => preferences.aiConsent[agent.id]).map(agent => ({ value: agent.id as string, label: agent.name })),
              { value: SETUP as string, label: 'Set up an assistant…' }]} />
          {agentId && <AgentChoice inline id={agentId} preferences={preferences} onPreferences={onPreferences} />}
          {selection && <button type="button" className="icon-button compact" aria-label="Clear the selection" onClick={onClearSelection}><X size={11} aria-hidden="true" /></button>}
          {working > 0 && <span className="edit-badge" title="Jobs waiting or running">{working}</span>}
          <div className="titlebar-space" />
          <button type="button" className="compose-mic" aria-label="Show the tools" title="Tools (/)" onMouseDown={event => event.preventDefault()} onClick={() => { setText(slash === null ? '/' : ''); dismiss(''); input.current?.focus() }}><Slash size={14} aria-hidden="true" /></button>
          {microphone}
          <button type="submit" className="compose-send" disabled={!text.trim()} aria-label="Send" title="Send (Enter)"><ArrowUp size={16} aria-hidden="true" /></button>
        </div>
      </div>
    </form>}
  </aside>
}
