import { Activity } from 'lucide-react'

export const EDITOR_ACTIVITY_ID = 'editor-activity'

export type ActivityJob = {
  id: string
  label: string
  detail: string
  percent?: number
  cancel?: () => void
  canceling?: boolean
}

export function ActivityPanel({ jobs }: { jobs: readonly ActivityJob[] }) {
  const id = EDITOR_ACTIVITY_ID
  const count = jobs.length
  return <>
    <button type="button" className="status-action activity-trigger" popoverTarget={id}
      aria-label={`Activity, ${count} active ${count === 1 ? 'job' : 'jobs'}`}>
      <Activity size={14} aria-hidden="true" /> Activity
      {count > 0 && <span className="activity-count" aria-hidden="true">{count}</span>}
    </button>
    <section id={id} popover="auto" className="activity-panel" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Activity</h2>
      {count === 0 ? <p className="activity-empty">No jobs running.</p> : <ul>
        {jobs.map(job => <li key={job.id}>
          <div className="activity-job-heading">
            <strong>{job.label}</strong>
            {job.cancel && <button type="button" className="status-action" aria-label={`Cancel ${job.label.toLowerCase()}`}
              disabled={job.canceling} onClick={job.cancel}>{job.canceling ? 'Canceling…' : 'Cancel'}</button>}
          </div>
          <div className="activity-job-detail">
            <span>{job.detail}</span>
            {job.percent !== undefined && <span aria-hidden="true">{job.percent}%</span>}
          </div>
          {!job.canceling && <progress className="activity-progress" aria-label={`${job.label} progress`} max={100} value={job.percent} />}
        </li>)}
      </ul>}
    </section>
  </>
}
