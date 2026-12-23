import { Check, LoaderCircle, Sparkles, Square, X } from 'lucide-react'
import { AGENT_SIGNED_OUT, agentMessage } from './agents.ts'
import { changeEffect, type Change } from './edit-ai.ts'
import type { AskProgress } from './edit-ask.ts'
import type { Job } from './edit-jobs.ts'
import { durationText } from './agent-tools/videos.ts'
import { useEffect, useState } from 'react'

export type JobResult = { reply: string; changes: Change[]; note?: string; length?: readonly [number, number] }

/** Seconds since the work began, so a long think never looks stuck. */
function Elapsed() {
  const [seconds, count] = useState(0)
  useEffect(() => {
    const began = Date.now()
    const timer = window.setInterval(() => count(Math.round((Date.now() - began) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])
  return seconds > 0 ? <span className="edit-job-state" aria-hidden="true">{seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`}</span> : null
}

/** One request in the chat: what the assistant says and does while it works, then what it changed. */
export function EditJobCard({ job, agentName, progress, picks, editable, onToggle, onPlace, onStop, onDismiss }: {
  job: Job<JobResult, unknown>
  agentName: string
  progress?: AskProgress
  /** Ids of the changes that are in the preview. */
  picks?: ReadonlySet<string>
  /** Whether ticking a change still updates the preview. */
  editable: boolean
  onToggle: (change: string) => void
  /** Set when the changes are ready but not on the timeline. */
  onPlace?: () => void
  onStop: () => void
  onDismiss: () => void
}) {
  const active = job.status === 'queued' || job.status === 'running'
  const { result } = job
  const who = agentName || 'MiniVidCut'
  const checking = !!progress?.thinking && progress.steps.length > 0
  const state = job.status === 'queued' ? 'Waiting for its turn'
    : job.status === 'running' ? (checking ? `${who} is checking the result` : !progress || progress.thinking ? `${who} is thinking` : `${who} is editing`)
      : job.status === 'failed' ? 'Could not finish' : job.status === 'stopped' ? 'Stopped' : who
  // The request itself is in the chat right above, so the card says what is happening to it.
  const thought = job.status !== 'running' ? '' : progress?.thought || (progress && !progress.steps.length && progress.thinking ? 'Reading what is said and what is on the timeline…' : '')
  const reply = result?.reply || (job.status !== 'done' ? progress?.reply : '')
  const steps = result ? [] : progress?.steps ?? []
  return <div className={`edit-job ${job.status}`}>
    <header>
      <span className="edit-job-title">{job.status === 'running' ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}<span role="status">{state}</span></span>
      {job.status === 'running' && <Elapsed />}
      {active
        ? <button type="button" className="icon-button compact" aria-label={`Stop ${job.label}`} title="Stop" onClick={onStop}><Square size={11} aria-hidden="true" /></button>
        : <button type="button" className="icon-button compact" aria-label={`Dismiss ${job.label}`} title="Dismiss" onClick={onDismiss}><X size={12} aria-hidden="true" /></button>}
    </header>
    {job.status === 'failed' && <p className="edit-job-error">{job.error === AGENT_SIGNED_OUT ? `Sign in to ${agentName || 'the assistant'} again in Settings, AI.` : agentMessage(job.error, agentName || 'The assistant') || job.error}</p>}
    {result?.length && durationText(result.length[0]) !== durationText(result.length[1]) && <p className="edit-job-length"><span>{durationText(result.length[0])}</span> → <b>{durationText(result.length[1])}</b></p>}
    {reply && <p className="edit-job-reply">{reply}</p>}
    {steps.length > 0 && <ul className="edit-steps">{steps.map((step, at) => <li key={at}><Check size={12} aria-hidden="true" />{step}</li>)}</ul>}
    {thought && <p className="edit-job-thought" aria-live="off">{thought}</p>}
    {result && <>
      {result.note && <p className="edit-hint">{result.note}</p>}
      {!result.changes.length && !result.reply && <p className="edit-job-reply">Nothing to change.</p>}
      {onPlace && <>
        <p className="edit-job-error">These changes are ready but not on your video yet.</p>
        <ul className="edit-steps">{result.changes.map(change => <li key={change.id}>{change.label}</li>)}</ul>
        <button type="button" className="button primary small" onClick={onPlace}>Show on my video</button>
      </>}
      {!onPlace && result.changes.length > 0 && (editable
        ? <ul className="edit-changes-list">
          {result.changes.map(change => <li key={change.id}><label>
            <input type="checkbox" className="check" checked={!!picks?.has(change.id)} onChange={() => onToggle(change.id)} />
            <span><b>{change.label}</b><small>{changeEffect(change)} {change.detail}</small></span>
          </label></li>)}
        </ul>
        : <ul className="edit-steps">{result.changes.filter(change => picks?.has(change.id)).map(change => <li key={change.id}><Check size={12} aria-hidden="true" />{change.label}</li>)}</ul>)}
    </>}
  </div>
}
