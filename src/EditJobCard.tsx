import { Check, LoaderCircle, Sparkles, Square, X } from 'lucide-react'
import { AGENT_SIGNED_OUT, agentMessage } from './agents.ts'
import { changeEffect, type Change } from './edit-ai.ts'
import type { AskProgress } from './edit-ask.ts'
import type { Job } from './edit-jobs.ts'

export type JobResult = { reply: string; changes: Change[]; note?: string }

/** One request in the chat: what the assistant says and does while it works, then what it changed. */
export function EditJobCard({ job, agentName, progress, picks, editable, onToggle, onStop, onDismiss }: {
  job: Job<JobResult, unknown>
  agentName: string
  progress?: AskProgress
  /** Ids of the changes that are in the preview. */
  picks?: ReadonlySet<string>
  /** Whether ticking a change still updates the preview. */
  editable: boolean
  onToggle: (change: string) => void
  onStop: () => void
  onDismiss: () => void
}) {
  const active = job.status === 'queued' || job.status === 'running'
  const { result } = job
  const state = job.status === 'queued' ? 'Waiting for its turn'
    : job.status === 'running' ? (!progress || progress.thinking ? `${agentName || 'AI'} is ${progress?.steps.length ? 'checking the result' : 'thinking'}…` : 'Editing…')
      : job.status === 'failed' ? 'Could not finish' : job.status === 'stopped' ? 'Stopped' : ''
  const reply = result?.reply || (job.status !== 'done' ? progress?.reply : '')
  const steps = result ? [] : progress?.steps ?? []
  return <div className={`edit-job ${job.status}`}>
    <header>
      <span className="edit-job-title">{job.status === 'running' ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}{job.label}</span>
      <span className="edit-job-state" role="status">{state}</span>
      {active
        ? <button type="button" className="icon-button compact" aria-label={`Stop ${job.label}`} title="Stop" onClick={onStop}><Square size={11} aria-hidden="true" /></button>
        : <button type="button" className="icon-button compact" aria-label={`Dismiss ${job.label}`} title="Dismiss" onClick={onDismiss}><X size={12} aria-hidden="true" /></button>}
    </header>
    {job.status === 'failed' && <p className="edit-job-error">{job.error === AGENT_SIGNED_OUT ? `Sign in to ${agentName || 'the assistant'} again in Settings, AI.` : agentMessage(job.error, agentName || 'The assistant') || job.error}</p>}
    {reply && <p className="edit-job-reply">{reply}</p>}
    {steps.length > 0 && <ul className="edit-steps">{steps.map((step, at) => <li key={at}><Check size={12} aria-hidden="true" />{step}</li>)}</ul>}
    {result && <>
      {result.note && <p className="edit-hint">{result.note}</p>}
      {!result.changes.length && !result.reply && <p className="edit-job-reply">Nothing to change.</p>}
      {result.changes.length > 0 && (editable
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
