import type { CaptionCue } from '../captions.ts'
import type { Media } from '../edit-doc.ts'

export type Transcribe = {
  run: (file: Media, progress: (fraction: number) => void, job: { canceled: boolean }) => Promise<CaptionCue[] | null>
  cancel: () => void
}
export type Heard = { cues: CaptionCue[] | null } | { fraction: number }

/** An answer to the assistant has to come back within about three minutes, and a long recording takes longer. */
const WAIT = 150_000

/**
 * Transcribes files for one request. Words that are ready between two calls are kept until they are asked for. Asking again about a file that is still being listened to waits for the same work.
 * Stopping the request stops the listening.
 */
export function createHearing(transcribe: Transcribe, stopped: () => boolean, wait = WAIT) {
  const working = new Map<string, { fraction: number; done: Promise<CaptionCue[] | null> }>()
  return async (file: Media): Promise<Heard> => {
    let entry = working.get(file.id)
    if (!entry) {
      const job = { canceled: false }
      const fresh = { fraction: 0, done: Promise.resolve<CaptionCue[] | null>(null) }
      const watch = setInterval(() => { if (stopped() && !job.canceled) { job.canceled = true; transcribe.cancel() } }, 300)
      fresh.done = transcribe.run(file, fraction => { fresh.fraction = fraction }, job).finally(() => clearInterval(watch))
      fresh.done.catch(() => {})
      working.set(file.id, fresh)
      entry = fresh
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'late'>(done => { timer = setTimeout(() => done('late'), wait) })
    const answer = await Promise.race([entry.done, late]).catch(error => { working.delete(file.id); throw error }).finally(() => clearTimeout(timer))
    if (answer === 'late') return { fraction: entry.fraction }
    working.delete(file.id)
    return { cues: answer }
  }
}
