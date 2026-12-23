// Joins the Edits chat to an assistant that works with tools: where its pictures and sounds come
// from, what it is told, and how each step reaches the preview.

import { Channel, invoke } from '@tauri-apps/api/core'
import { answerTool, askEditor, type AgentLine } from '../edit-agent'
import { askHistory, type AskProgress, type AskResult } from '../edit-ask.ts'
import { mediaById, type ClipItem, type EditDocument } from '../edit-doc.ts'
import type { Pin } from '../edit-director.ts'
import { analyzeShots } from '../edit-analysis.ts'
import { onlyFile, sampleFrames, storyboard } from '../edit-frames'
import { fingerprint } from '../edit-cache.ts'
import { addNote, forgetRun, notesFor, saveRun } from './keep.ts'
import { aboutPlan, FINISH_PLAN, FINISH_STEPS, REVIEW_PLAN, REVIEW_STEPS, SERIES_PLAN, SERIES_STEPS, WORK_INTRO, workTurn } from './prompt.ts'
import { runWork } from './run.ts'
import type { Reading } from './speech.ts'
import { createWorker, MAX_SERIES_CALLS } from './worker.ts'

const measured = new Map<string, Promise<Uint8Array | undefined>>()
/** Loudness of a file every 20 ms. Measured once while the app is open. */
function soundOf(doc: EditDocument, id: string): Promise<Uint8Array | undefined> {
  const media = mediaById(doc, id)
  if (!media || media.kind === 'image') return Promise.resolve(undefined)
  const key = fingerprint(media)
  let steps = measured.get(key)
  if (!steps) {
    steps = invoke<ArrayBuffer>('sound_steps', { path: media.path, duration: media.duration }).then(bytes => new Uint8Array(bytes), () => { measured.delete(key); return undefined })
    if (measured.size >= 24) measured.delete(measured.keys().next().value!)
    measured.set(key, steps)
  }
  return steps
}

/** At most this much of a clip is measured; the rest of a shot looks much the same. */
const MEASURED_SECONDS = 60
const spanOf = (clip: ClipItem) => ({ start: clip.sourceStart, seconds: Math.min(MEASURED_SECONDS, Math.max(0.5, clip.length * (clip.props?.rate ?? 1))) })

async function colourOf(doc: EditDocument, clip: ClipItem) {
  const { start, seconds } = spanOf(clip)
  const bytes = await invoke<ArrayBuffer>('edit_samples', { path: mediaById(doc, clip.media)!.path, start, seconds, count: 8 })
  return analyzeShots(new Uint8Array(bytes), seconds)
}
async function faceOf(doc: EditDocument, clip: ClipItem) {
  const { start, seconds } = spanOf(clip)
  const face = await invoke<{ x: number; y: number; seen: number; looked: number } | null>('find_speaker', {
    path: mediaById(doc, clip.media)!.path, span: { start, end: start + seconds }, jobId: crypto.randomUUID(), progress: new Channel<number>(),
  })
  return face && face.seen >= face.looked * 0.25 ? { x: face.x, y: face.y } : null
}
/** Measured over the part of the file the edit uses, up to fifteen minutes of it. */
async function loudnessOf(doc: EditDocument, id: string) {
  const used = doc.items.flatMap(item => (item.kind === 'clip' || item.kind === 'audio') && item.media === id ? [{ start: item.sourceStart, end: item.sourceStart + item.length * (item.props?.rate ?? 1) }] : [])
  const start = Math.min(...used.map(part => part.start))
  const seconds = Math.min(900, Math.max(0.5, Math.max(...used.map(part => part.end)) - start))
  return invoke<number | null>('edit_loudness', { path: mediaById(doc, id)!.path, start, seconds })
}

/** The words each edit's assistant read last, so “go” can start from the plan at once. */
let lastRead: { edit: string; reading?: Reading } | undefined

/** The jobs that begin with a plan: finishing this video, or making several from it. `plan` asks for a plan and changes nothing; `finish` carries out the plan shown before; `about-plan` answers whatever else the person says to it. */
export type Job = 'finish' | 'several' | 'review'
export type Stage = { job: Job; part: 'plan' | 'go' | 'answer' } | undefined
const STEPS = { finish: FINISH_STEPS, several: SERIES_STEPS, review: REVIEW_STEPS }
const PLANS = { finish: FINISH_PLAN, several: SERIES_PLAN, review: REVIEW_PLAN }
const extraFor = ({ job, part }: NonNullable<Stage>) => part === 'plan' ? PLANS[job] : part === 'go' ? STEPS[job] : aboutPlan(STEPS[job])

export async function workOn({ line, request, stage: phase, words, time, selection, pins, locks, missing, pictures, turns, current, show, save, progress, label }: {
  line: AgentLine
  request: string
  stage: Stage
  words?: string
  time: number
  selection: readonly string[]
  pins: readonly Pin[]
  locks: readonly string[]
  /** Media ids whose file is gone from the disk. */
  missing: readonly string[]
  pictures: boolean
  turns: Parameters<typeof askHistory>[0]
  current: () => EditDocument
  show: (draft: EditDocument, live: boolean) => boolean
  /** Saves a draft as an edit of its own. */
  save: (draft: EditDocument, name: string) => Promise<{ id: string; name: string }>
  progress: (state: AskProgress) => void
  label: string
}): Promise<AskResult> {
  const doc = current()
  const worker = createWorker({
    base: current, time, selection, pins, planning: phase?.part === 'plan', most: phase?.job === 'several' ? MAX_SERIES_CALLS : undefined, missing, known: lastRead?.edit === doc.id ? lastRead.reading : undefined,
    helpers: {
      sound: media => soundOf(doc, media),
      look: pictures ? (doc, times) => sampleFrames(doc, line.stopped, times) : undefined,
      show: draft => show(draft, true),
      stopped: line.stopped,
      board: pictures ? (doc, media, times) => storyboard(media ? onlyFile(doc, media) : doc, line.stopped, times) : undefined,
      colour: colourOf, face: faceOf, loudness: loudnessOf,
      save,
      remember: note => addNote(localStorage, doc.id, note),
    },
  })
  const history = askHistory(turns)
  const first = workTurn({ request, doc, time, selection, words, locks, missing: missing.map(id => mediaById(doc, id)?.name ?? id), notes: notesFor(localStorage, doc.id), pictures, extra: phase ? extraFor(phase) : '' })
  try {
    const result = await runWork({
      worker, progress, reply: answerTool,
      first,
      // One that starts afresh for each message has to be told what it was working on.
      send: (turn, report) => askEditor(line, { intro: WORK_INTRO, history: turn === first ? history : [history, `What you were asked, and have been working on:\n${request}`].filter(Boolean).join('\n\n'), images: [], turn, tools: worker.tools }, report),
      saved: () => { if (worker.start) saveRun(localStorage, worker.start, label, worker.steps); else forgetRun(localStorage) },
      failed: line.stopped,
    })
    if (worker.steps.length) show(worker.steps.at(-1)!.doc, false)
    return result
  } finally { lastRead = { edit: doc.id, reading: worker.reading }; forgetRun(localStorage) }
}
