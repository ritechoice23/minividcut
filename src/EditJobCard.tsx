import { Check, ChevronRight, Eye, LoaderCircle, RotateCcw, Sparkles, Square } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AGENT_SIGNED_OUT, agentMessage } from './agents.ts'
import { splitLog, type LogEntry } from './agent-tools/log.ts'
import { durationText } from './agent-tools/videos.ts'
import { changeEffect, type Change } from './edit-ai.ts'
import type { AskProgress } from './edit-ask.ts'
import type { PastCard } from './edit-chat.ts'
import type { Job } from './edit-jobs.ts'
import { StreamText } from './edits/StreamText'

export type JobResult = { reply: string; changes: Change[]; note?: string; length?: readonly [number, number]; log?: readonly LogEntry[]; seconds?: number }

const spent = (seconds: number) => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`

/** Seconds since the work began, so a long think never looks stuck. */
function Elapsed() {
  const [seconds, count] = useState(0)
  useEffect(() => {
    const began = Date.now()
    const timer = window.setInterval(() => count(Math.round((Date.now() - began) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  return seconds > 0 ? <span className="edit-job-state" aria-hidden="true">{spent(seconds)}</span> : null
}

/** What was said and done, in the order it happened. */
function WorkLog({ entries }: { entries: readonly LogEntry[] }) {
  return <ol className="work-log">{entries.map((entry, at) => entry.kind === 'say'
    ? <li key={at} className="said"><StreamText text={entry.text} /></li>
    : <li key={at} className={entry.now ? 'now' : `did-${entry.kind}`}>
      {entry.now ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : entry.kind === 'change' ? <Check size={13} aria-hidden="true" /> : <Eye size={13} aria-hidden="true" />}
      <span>{entry.text}{entry.now ? '…' : ''}</span></li>)}</ol>
}

/** The work behind an answer, folded away once it is done. */
function Behind({ log, seconds }: { log?: readonly LogEntry[]; seconds?: number }) {
  const { before } = splitLog(log ?? [])
  if (!before.length) return null
  const steps = before.filter(entry => entry.kind !== 'say').length
  return <details className="work-behind"><summary><ChevronRight size={13} aria-hidden="true" />
    {seconds ? `Worked for ${spent(seconds)}` : 'How it was done'}{steps ? ` · ${steps} step${steps === 1 ? '' : 's'}` : ''}</summary>
    <WorkLog entries={before} /></details>
}

const Length = ({ length }: { length?: readonly [number, number] }) => length && durationText(length[0]) !== durationText(length[1])
  ? <p className="edit-job-length"><span>{durationText(length[0])}</span> → <b>{durationText(length[1])}</b></p> : null

/** Who a reply is from. Which assistant it was is only named when there is something to do about it. */
const speaker = (agent: string) => agent ? 'AI assistant' : 'MiniVidCut'

export const failureText = (error: string | undefined, who: string) => error === AGENT_SIGNED_OUT ? `Sign in to ${who || 'the assistant'} again in Settings, AI.` : agentMessage(error, who || 'The assistant') || error || 'Something went wrong.'

/** A request from before the app was closed, or one that was cleared from the queue. */
export function PastJobCard({ card }: { card: PastCard }) {
  return <div className={`edit-job ${card.status}`} data-message>
    <header><span className="edit-job-title"><Sparkles size={13} aria-hidden="true" />{speaker(card.who)}</span>
      {card.status !== 'done' && <span className="edit-job-state">{card.status === 'failed' ? 'Could not finish' : 'Stopped'}</span>}</header>
    <Behind log={card.log} seconds={card.seconds} />
    {card.error && <p className="edit-job-error">{card.error}</p>}
    <Length length={card.length} />
    {card.reply && <StreamText text={card.reply} />}
    {card.note && <p className="edit-hint">{card.note}</p>}
    {card.changes.length > 0 && <details className="work-behind"><summary><ChevronRight size={13} aria-hidden="true" />{card.changes.length} change{card.changes.length === 1 ? '' : 's'}</summary>
      <ul className="edit-steps">{card.changes.map((change, at) => <li key={at}><Check size={12} aria-hidden="true" /><span>{change.label}</span></li>)}</ul></details>}
  </div>
}

/** One request in the chat: what the assistant says and does while it works, then what it changed. */
export function EditJobCard({ job, agentName, progress, picks, editable, onToggle, onShow, onPlace, onStop, onRetry }: {
  job: Job<JobResult, unknown>
  agentName: string
  progress?: AskProgress
  /** Ids of the changes that are in the preview. */
  picks?: ReadonlySet<string>
  /** Whether ticking a change still updates the preview. */
  editable: boolean
  onToggle: (change: string) => void
  /** Brings the playhead to where a change is. */
  onShow: (change: string) => void
  /** Set when the changes are ready but not on the timeline. */
  onPlace?: () => void
  onStop: () => void
  /** Asks for the same once more. */
  onRetry?: () => void
}) {
  const [live] = useState(job.status === 'queued' || job.status === 'running')
  const active = job.status === 'queued' || job.status === 'running'
  const { result } = job
  const who = speaker(agentName)
  const log = result?.log ?? progress?.log ?? []
  const { before, saying } = splitLog(log)
  const checking = !!progress?.thinking && progress.steps.length > 0
  const state = job.status === 'queued' ? 'Waiting for its turn'
    : job.status === 'running' ? (checking ? `${who} is checking the result` : !progress || progress.thinking ? `${who} is thinking` : `${who} is working`)
      : who
  const busy = before.some(entry => entry.kind !== 'say' && entry.now)
  // The request itself is in the chat right above, so the card says what is happening to it.
  const thought = job.status !== 'running' || busy || saying ? '' : progress?.thought || (progress && !progress.steps.length && progress.thinking ? 'Reading what is said and what is on the timeline…' : '')
  const reply = result ? result.reply : saying || (log.length ? '' : progress?.reply ?? '')
  // An assistant that answers in one go has no story, only the changes that are ready so far.
  const steps = result || log.length ? [] : progress?.steps ?? []
  const all = result?.changes ?? []
  return <div className={`edit-job ${job.status}`} data-message>
    <header>
      <span className="edit-job-title">{job.status === 'running' ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}<span role="status" className={job.status === 'running' ? 'shimmer' : undefined}>{state}</span></span>
      {job.status === 'running' && <Elapsed />}
      {job.status === 'failed' && <span className="edit-job-state">Could not finish</span>}
      {job.status === 'stopped' && <span className="edit-job-state">Stopped</span>}
      {active && <button type="button" className="edit-job-stop" aria-label={`Stop ${job.label}`} title="Stop. What is done so far stays" onClick={onStop}><Square size={10} aria-hidden="true" /> Stop</button>}
    </header>
    {active || !result ? before.length > 0 && <WorkLog entries={before} /> : <Behind log={result.log} seconds={result.seconds} />}
    {job.status === 'failed' && <p className="edit-job-error">{failureText(job.error, agentName)}</p>}
    <Length length={result?.length} />
    {reply && <StreamText key="reply" text={reply} live={live} />}
    {steps.length > 0 && <ul className="edit-steps">{steps.map((step, at) => <li key={at}><Check size={12} aria-hidden="true" /><span>{step}</span></li>)}</ul>}
    {thought && <p className="edit-job-thought" aria-live="off">{thought}</p>}
    {result && <>
      {result.note && <p className="edit-hint">{result.note}</p>}
      {!all.length && !result.reply && <p className="edit-job-reply">Nothing to change.</p>}
      {onPlace && <>
        <p className="edit-job-error">These changes are ready but not on your video yet.</p>
        <ul className="edit-steps">{all.map(change => <li key={change.id}><span>{change.label}</span></li>)}</ul>
        <button type="button" className="button primary small" onClick={onPlace}>Show on my video</button>
      </>}
      {!onPlace && all.length > 0 && (editable
        ? <div className="change-list" role="group" aria-label="What changed">
          <p>{all.length === 1 ? 'What changed' : `${all.length} changes`}<small>Untick what you don’t want</small></p>
          <ul>{all.map(change => { const on = !!picks?.has(change.id); return <li key={change.id} className={on ? undefined : 'off'}>
            <input type="checkbox" className="check" checked={on} aria-label={change.label} onChange={() => onToggle(change.id)} />
            <button type="button" title="Show this moment" onClick={() => onShow(change.id)}><b>{change.label}</b><small>{`${changeEffect(change)} ${change.detail}`.trim()}</small></button>
          </li> })}</ul>
        </div>
        : <ul className="edit-steps">{all.filter(change => picks?.has(change.id)).map(change => <li key={change.id}><Check size={12} aria-hidden="true" /><span>{change.label}</span></li>)}</ul>)}
    </>}
    {(job.status === 'failed' || job.status === 'stopped') && onRetry && <button type="button" className="edit-job-retry" onClick={onRetry}><RotateCcw size={12} aria-hidden="true" /> Try again</button>}
  </div>
}
