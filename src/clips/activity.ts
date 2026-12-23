// The Clips screen's running jobs, in the order the status line reports them, and the status line itself.
import type { ActivityJob } from '../ActivityPanel'
import { progressLabel, type CaptionProgress } from '../captions.ts'
import type { summarizeExport } from '../export-progress'
import type { PublishBatch } from '../publish'

type Job = { cancel: () => void; canceling: boolean }

export type ClipsActivity = {
  export: (Job & { preparingArtwork: boolean; percent: number | undefined }) | null
  uploads: { counts: { published: number; total: number; uploading: number }; batch: PublishBatch | null; cancel: () => void } | null
  loading: boolean
  link: (Job & { percent: number | undefined }) | null
  preparingPreview: boolean
  captions: { progress: CaptionProgress; cancel: () => void } | null
  listening: (Job & { fraction: number }) | null
  titles: string | null
  speaker: { percent: number; canceling: boolean; cancel: () => void } | null
  find: (Job & { message: string; progress: number | null }) | null
}

/** Every job that is running, most important first: the status line shows the first. */
export function clipsActivity(input: ClipsActivity): ActivityJob[] {
  const jobs: ActivityJob[] = []
  const exporting = input.export
  if (exporting) jobs.push({
    id: 'export', label: 'Export',
    detail: exporting.canceling ? 'Canceling export…' : exporting.preparingArtwork ? 'Preparing artwork…' : 'Exporting clips…',
    percent: exporting.preparingArtwork ? undefined : exporting.percent,
    cancel: exporting.cancel, canceling: exporting.canceling,
  })
  if (input.uploads) {
    const { published, total, uploading } = input.uploads.counts
    const sent = input.uploads.batch?.units.reduce((amount, unit) =>
      amount + (unit.state.status === 'uploading' ? unit.state.fraction : 0), 0) ?? 0
    jobs.push({ id: 'uploads', label: 'Uploads',
      detail: uploading ? `${published} of ${total} uploaded` : 'Waiting for clips…',
      percent: total ? Math.round((published + sent) * 100 / total) : undefined, cancel: input.uploads.cancel })
  }
  if (input.loading) jobs.push({ id: 'import', label: 'Import video', detail: 'Opening video…' })
  if (input.link) jobs.push({
    id: 'import-link', label: 'Import video link', detail: 'Preparing video…',
    percent: input.link.percent, canceling: input.link.canceling, cancel: input.link.cancel,
  })
  if (input.preparingPreview) jobs.push({ id: 'preview', label: 'Video preview', detail: 'Preparing video preview…' })
  if (input.captions) {
    const { progress, cancel } = input.captions
    const { index, total } = progress
    const clip = index !== undefined && total && total > 1 ? ` Clip ${index + 1} of ${total}.` : ''
    jobs.push({ id: 'captions', label: 'Caption transcription', detail: progressLabel(progress) + clip,
      percent: 'fraction' in progress ? Math.round(progress.fraction * 100) : undefined,
      cancel, canceling: progress.stage === 'canceling' })
  }
  const listening = input.listening
  if (listening) jobs.push({
    id: 'words', label: 'Timeline transcription', detail: listening.canceling ? 'Canceling…' : 'Listening to the video…',
    percent: Math.round(listening.fraction * 100), cancel: listening.cancel, canceling: listening.canceling,
  })
  if (input.titles) jobs.push({ id: 'titles', label: 'Clip titles', detail: input.titles })
  const speaker = input.speaker
  if (speaker) jobs.push({
    id: 'speaker', label: 'Speaker search',
    detail: speaker.canceling ? 'Canceling…' : speaker.percent ? 'Checking faces…' : 'Reading video frames…',
    percent: speaker.percent || undefined, cancel: speaker.cancel, canceling: speaker.canceling,
  })
  const find = input.find
  if (find) jobs.push({ id: 'split', label: 'Find Clips', detail: find.message || 'Preparing Find Clips…',
    percent: find.progress === null ? undefined : Math.round(find.progress * 100), cancel: find.cancel, canceling: find.canceling })
  return jobs
}

/** How the last export ended, once it has: how many clips were saved, failed or canceled. */
export function exportResultText(summary: ReturnType<typeof summarizeExport> | null) {
  if (!summary) return null
  if (summary.canceled === summary.total) return 'Export canceled.'
  return [`Saved ${summary.saved} of ${summary.total} clips`, summary.failed && `${summary.failed} failed`,
    summary.canceled && `${summary.canceled} canceled`].filter(Boolean).join(' · ')
}

/**
 * The footer's one line: what was just edited, else the first running job with its percent, else how the
 * last export ended, else the hint.
 */
export function clipsStatusLine(editStatus: string, jobs: readonly ActivityJob[], exportResult: string | null, hint: string) {
  const job = jobs[0]
  const jobStatus = job && `${job.detail}${job.percent === undefined || job.canceling ? '' : ` ${job.percent}%`}`
  return editStatus || jobStatus || exportResult || hint
}
