/** Transcribes the parts of the video with no transcript yet, so its words show on the timeline. */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import type { CaptionModel, CaptionProgress } from '../CaptionEditor'
import { offsetCaption } from '../captions'
import type { CaptionCue } from '../captions'
import type { Range } from '../clip'
import { missingTranscriptRanges } from '../moments'
import type { MomentCache } from './moment-search'
import type { SpeechQueue } from './speech-queue'

export type ListenJob = { canceled: boolean }

export type ListenContext = {
  source: { path: string; duration: number } | null
  sourceRequest: MutableRefObject<number>
  importLock: MutableRefObject<boolean>
  listenJob: MutableRefObject<ListenJob | null>
  /** Speech heard so far, shared with Find Clips. */
  momentCache: MutableRefObject<MomentCache>
  /** The words already known: the timeline transcript. */
  transcript: readonly Range[]
  /** Set once the automatic listener has asked to download the speech model, so it asks only once. */
  autoListenAsked: MutableRefObject<boolean>
  refreshCaptionModel: () => Promise<CaptionModel>
  withSpeech: SpeechQueue['run']
  setNotice: (text: string) => void
  setListening: Dispatch<SetStateAction<number | null>>
  setListeningCanceling: Dispatch<SetStateAction<boolean>>
  setSourceHasNoAudio: Dispatch<SetStateAction<boolean>>
  setTranscriptRevision: Dispatch<SetStateAction<number>>
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export async function listenToVideo(ctx: ListenContext, auto = false) {
  const {
    source, sourceRequest, importLock, listenJob, momentCache, transcript, autoListenAsked, refreshCaptionModel, withSpeech,
    setNotice, setListening, setListeningCanceling, setSourceHasNoAudio, setTranscriptRevision,
  } = ctx
  if (!source || listenJob.current || importLock.current) return
  const revision = sourceRequest.current
  if (momentCache.current.revision !== revision) momentCache.current = { revision, batches: [], matches: new Map() }
  const known = transcript.map(cue => ({ start: cue.start, end: cue.end }))
  const missing = missingTranscriptRanges({ start: 0, end: source.duration },
    [...known, ...momentCache.current.batches.map(batch => batch.range)])
  if (!missing.length) return
  try {
    const model = await refreshCaptionModel()
    if (sourceRequest.current !== revision) return
    if (!model.installed) {
      if (auto) {
        if (autoListenAsked.current) return
        autoListenAsked.current = true
      }
      if (!await confirm(
        auto
          ? `Download the ${Math.round(model.bytes / 1_000_000)} MB speech model? MiniVidCut will then transcribe your videos automatically, on this PC. You can turn this off in Settings.`
          : `Download the ${Math.round(model.bytes / 1_000_000)} MB speech model to show the words on the timeline?`,
        { title: auto ? 'Transcribe videos automatically?' : 'Show words on the timeline?', okLabel: 'Download & listen', cancelLabel: 'Not now' })) return
    }
  } catch (error) {
    if (sourceRequest.current === revision) setNotice(message(error))
    return
  }
  if (listenJob.current || sourceRequest.current !== revision) return
  const job = { canceled: false }
  listenJob.current = job
  const total = missing.reduce((sum, gap) => sum + gap.end - gap.start, 0)
  let done = 0
  setListening(0)
  try {
    for (const gap of missing) {
      if (job.canceled || sourceRequest.current !== revision) break
      const progress = new Channel<CaptionProgress>()
      progress.onmessage = update => {
        if (!job.canceled && sourceRequest.current === revision && update.stage === 'transcribing') {
          setListening((done + (gap.end - gap.start) * update.fraction) / total)
        }
      }
      const result = await withSpeech('listen', () => job.canceled || sourceRequest.current !== revision
        ? Promise.resolve([] as CaptionCue[])
        : invoke<CaptionCue[]>('generate_captions', {
          request: { path: source.path, range: gap, duration: source.duration, allowDownload: true }, progress,
        }))
      if (job.canceled || sourceRequest.current !== revision) break
      momentCache.current.batches.push({ range: gap, cues: result.map(cue => offsetCaption(cue, gap.start)) })
      setTranscriptRevision(value => value + 1)
      done += gap.end - gap.start
    }
  } catch (error) {
    if (sourceRequest.current === revision && !job.canceled) {
      const detail = message(error)
      if (detail === 'This video has no audio track to caption.') setSourceHasNoAudio(true)
      setNotice(detail)
    }
  } finally {
    if (listenJob.current === job) listenJob.current = null
    setListening(null)
    setListeningCanceling(false)
    void refreshCaptionModel().catch(() => {})
  }
}
