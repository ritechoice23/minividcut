/** Generates captions for clips or ranges, one at a time, on the shared speech engine. */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import type { CaptionModel, CaptionProgress } from '../CaptionEditor'
import { DEFAULT_CAPTION_STYLE, offsetCaption } from '../captions'
import type { CaptionCue, CaptionStyle, CaptionTrack } from '../captions'
import { validRange } from '../clip'
import type { Clip, Range } from '../clip'
import { documentSetters } from './document-store'
import type { SpeechQueue } from './speech-queue'

export type CaptionTarget = { key: string; range: Range; clip?: Clip; track?: CaptionTrack }
export type CaptionAction = 'editor' | 'clip' | 'stack'
export type CaptionJob = { keys: Set<string>; cancelled: boolean }
export type CaptionStatus = { key: string; text: string }

export type CaptionJobContext = {
  source: { path: string; duration: number } | null
  duration: number
  sourceRequest: MutableRefObject<number>
  importLock: MutableRefObject<boolean>
  captionJob: MutableRefObject<CaptionJob | null>
  captionModel: CaptionModel | null
  refreshCaptionModel: () => Promise<CaptionModel>
  sharedCaptionStyle: MutableRefObject<CaptionStyle | null>
  withSpeech: SpeechQueue['run']
  setCaptionStatus: Dispatch<SetStateAction<CaptionStatus | null>>
  setCaptionProgress: Dispatch<SetStateAction<CaptionProgress | null>>
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export async function runCaptionJob(ctx: CaptionJobContext, targets: CaptionTarget[], action: CaptionAction) {
  const {
    source, duration, sourceRequest, importLock, captionJob, captionModel, refreshCaptionModel, sharedCaptionStyle, withSpeech,
    setCaptionStatus, setCaptionProgress,
  } = ctx
  if (!source || !targets.length || importLock.current) return
  if (!targets.every(target => validRange(target.range, duration))) return
  // A second caption request waits for the first instead of being ignored.
  const waitRevision = sourceRequest.current
  while (captionJob.current) {
    await new Promise(resolve => setTimeout(resolve, 200))
    if (waitRevision !== sourceRequest.current) return
  }
  const job = { keys: new Set(targets.map(target => target.key)), cancelled: false }
  captionJob.current = job
  const request = sourceRequest.current
  const batch = action === 'stack'
  const statusKey = batch ? 'batch' : targets[0].key
  const stale = () => job.cancelled || request !== sourceRequest.current
  let saved = 0
  let empty = 0
  let noAudio = false
  const failures: string[] = []
  try {
    const model = captionModel ?? await refreshCaptionModel()
    if (stale()) return
    if (action !== 'editor' && !model.installed && !await confirm(
      `Download the ${Math.round(model.bytes / 1_000_000)} MB speech model to generate captions on this device?`,
      { title: 'Download caption model?', okLabel: 'Download & generate' },
    )) return
    if (action === 'editor' && targets[0].track?.cues.some(cue => cue.text.trim()) &&
      !await confirm('Generate a new transcript and replace the captions for this shot?', {
        title: 'Regenerate captions?', okLabel: 'Regenerate',
      })) return
    if (stale()) return
    setCaptionStatus(null)
    for (const [index, target] of targets.entries()) {
      if (stale()) break
      const position = { index, total: targets.length }
      setCaptionProgress({ stage: 'starting', ...position })
      const progress = new Channel<CaptionProgress>()
      progress.onmessage = update => {
        if (captionJob.current === job && !stale()) setCaptionProgress({ ...update, ...position })
      }
      try {
        const { start, end } = target.range
        const cues = await withSpeech('captions', () => stale() ? Promise.resolve([] as CaptionCue[])
          : invoke<CaptionCue[]>('generate_captions', {
            request: { path: source.path, range: { start, end }, duration: source.duration, allowDownload: !model.installed },
            progress,
          }))
        if (stale()) break
        if (!cues.length) { empty++; continue }
        const track: CaptionTrack = {
          style: target.track?.style ?? sharedCaptionStyle.current ?? { ...DEFAULT_CAPTION_STYLE, mode: 'highlight', font: 'Segoe UI' },
          cues: cues.map(cue => offsetCaption(cue, start)),
        }
        if (target.clip) {
          documentSetters.setClips(items => items.map(clip => clip.id === target.clip?.id ? { ...clip, captions: track } : clip))
        } else {
          documentSetters.setDraftCaptions(items => ({ ...items, [target.key]: track }))
        }
        saved++
      } catch (error) {
        if (stale()) break
        if (message(error) === 'This video has no audio track to caption.') {
          noAudio = true
          empty += targets.length - index
          break
        }
        failures.push(message(error))
        if (!model.installed && !await refreshCaptionModel().then(info => info.installed).catch(() => false)) break
      }
    }
    if (request !== sourceRequest.current) return
    if (batch) {
      const details = [`${saved} captioned`, empty ? `${empty} with no speech` : '', failures.length ? `${failures.length} failed` : '',
        job.cancelled ? 'Canceled' : saved + empty + failures.length < targets.length ? 'Batch stopped' : ''].filter(Boolean)
      setCaptionStatus({ key: statusKey, text: details.join(' · ') + (failures.length ? `. ${failures[0]}` : '') })
    } else if (failures.length || empty) {
      setCaptionStatus({ key: statusKey, text: failures[0] ?? (noAudio ? 'This video has no audio track to caption.' : 'No speech detected in this clip.') })
    }
  } catch (error) {
    if (!stale()) setCaptionStatus({ key: statusKey, text: message(error) })
  } finally {
    captionJob.current = null
    setCaptionProgress(null)
    if (request === sourceRequest.current) void refreshCaptionModel().catch(() => {})
  }
}
