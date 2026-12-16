// The AI's jobs in the Edits tab. Pressing a preset or sending a request never waits
// for another one: it adds a card at once. The assistant program on this PC answers
// one request at a time, so those jobs take turns in the order they were asked;
// work that needs no assistant (tightening) finishes on the spot and never waits.

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'stopped'

export type Job<R = unknown, P = unknown> = {
  id: number
  /** The edit this job was asked for; its result only applies there. */
  edit: string
  label: string
  /** What was asked, with the transcript and pointers as they were at that moment. */
  payload: P
  status: JobStatus
  result?: R
  error?: string
}

type Run<R, P> = (job: Job<R, P>, signal: { stopped: boolean }) => Promise<R>

/**
 * A list of jobs that run one after another. `run` does the work and may be slow;
 * `onChange` receives the whole list whenever anything in it changes, newest last.
 */
export class JobQueue<R, P = undefined> {
  private jobs: Job<R, P>[] = []
  private next = 1
  private working = false
  private signals = new Map<number, { stopped: boolean }>()

  private run: Run<R, P>
  private onChange: (jobs: readonly Job<R, P>[]) => void
  private onStop: (job: Job<R, P>) => void

  constructor(run: Run<R, P>, onChange: (jobs: readonly Job<R, P>[]) => void, onStop: (job: Job<R, P>) => void = () => {}) {
    this.run = run
    this.onChange = onChange
    this.onStop = onStop
  }

  get list(): readonly Job<R, P>[] { return this.jobs }

  private update(id: number, patch: Partial<Job<R, P>>) {
    this.jobs = this.jobs.map(job => job.id === id ? { ...job, ...patch } : job)
    this.onChange(this.jobs)
  }

  /** Adds a job that needs the assistant; it starts when the ones before it are finished. */
  add(edit: string, label: string, payload?: P): number {
    const id = this.next++
    this.jobs = [...this.jobs, { id, edit, label, payload: payload as P, status: 'queued' }]
    this.signals.set(id, { stopped: false })
    this.onChange(this.jobs)
    void this.pump()
    return id
  }

  /** Records work that has already been done and needs no turn. */
  record(edit: string, label: string, result: R, payload?: P): number {
    const id = this.next++
    this.jobs = [...this.jobs, { id, edit, label, payload: payload as P, status: 'done', result }]
    this.onChange(this.jobs)
    return id
  }

  /** Stops a job: one waiting is dropped, one running is asked to stop. */
  stop(id: number) {
    const job = this.jobs.find(item => item.id === id)
    const signal = this.signals.get(id)
    if (!job || !signal || (job.status !== 'queued' && job.status !== 'running')) return
    signal.stopped = true
    if (job.status === 'running') this.onStop(job)
    this.update(id, { status: 'stopped' })
  }

  dismiss(id: number) {
    this.jobs = this.jobs.filter(job => job.id !== id)
    this.signals.delete(id)
    this.onChange(this.jobs)
  }

  private async pump() {
    if (this.working) return
    this.working = true
    try {
      for (;;) {
        const job = this.jobs.find(item => item.status === 'queued')
        if (!job) return
        const signal = this.signals.get(job.id)!
        this.update(job.id, { status: 'running' })
        try {
          const result = await this.run({ ...job, status: 'running' }, signal)
          if (!signal.stopped) this.update(job.id, { status: 'done', result })
        } catch (error) {
          if (!signal.stopped) this.update(job.id, { status: 'failed', error: typeof error === 'string' ? error : error instanceof Error ? error.message : 'Something went wrong.' })
        }
      }
    } finally {
      this.working = false
    }
  }
}
