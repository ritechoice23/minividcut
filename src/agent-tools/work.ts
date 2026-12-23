// Joins the Edits chat to an assistant that works with tools: where its pictures and sounds come
// from, what it is told, and how each step reaches the preview.

import { invoke } from '@tauri-apps/api/core'
import { answerTool, askEditor, type AgentLine } from '../edit-agent'
import { askHistory, type AskProgress, type AskResult } from '../edit-ask.ts'
import { mediaById, type EditDocument } from '../edit-doc.ts'
import type { Pin } from '../edit-director.ts'
import { sampleFrames } from '../edit-frames'
import { fingerprint } from '../edit-cache.ts'
import { addNote, forgetRun, notesFor, saveRun } from './keep.ts'
import { ABOUT_PLAN, FINISH_PLAN, FINISH_STEPS, WORK_INTRO, workTurn } from './prompt.ts'
import { runWork } from './run.ts'
import type { Reading } from './speech.ts'
import { createWorker } from './worker.ts'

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

/** The words each edit's assistant read last, so “go” can start from the plan at once. */
let lastRead: { edit: string; reading?: Reading } | undefined

/** `plan` asks for a plan and changes nothing; `finish` carries out the plan shown before; `about-plan` answers whatever else the person says to it. */
export type Stage = 'plan' | 'finish' | 'about-plan' | undefined
const EXTRA = { plan: FINISH_PLAN, finish: FINISH_STEPS, 'about-plan': ABOUT_PLAN }

export async function workOn({ line, request, stage: phase, words, time, selection, pins, locks, pictures, turns, current, show, progress, label }: {
  line: AgentLine
  request: string
  stage: Stage
  words?: string
  time: number
  selection: readonly string[]
  pins: readonly Pin[]
  locks: readonly string[]
  pictures: boolean
  turns: Parameters<typeof askHistory>[0]
  current: () => EditDocument
  show: (draft: EditDocument, live: boolean) => boolean
  progress: (state: AskProgress) => void
  label: string
}): Promise<AskResult> {
  const doc = current()
  const worker = createWorker({
    base: current, time, selection, pins, planning: phase === 'plan', known: lastRead?.edit === doc.id ? lastRead.reading : undefined,
    helpers: {
      sound: media => soundOf(doc, media),
      look: pictures ? (doc, times) => sampleFrames(doc, line.stopped, times) : undefined,
      show: draft => show(draft, true),
      stopped: line.stopped,
      remember: note => addNote(localStorage, doc.id, note),
    },
  })
  const history = askHistory(turns)
  try {
    const result = await runWork({
      worker, progress, reply: answerTool,
      first: workTurn({ request, doc, time, selection, words, locks, notes: notesFor(localStorage, doc.id), pictures, extra: phase ? EXTRA[phase] : '' }),
      send: (turn, report) => askEditor(line, { intro: WORK_INTRO, history, images: [], turn, tools: worker.tools }, report),
      saved: () => { if (worker.start) saveRun(localStorage, worker.start, label, worker.steps) },
      failed: line.stopped,
    })
    if (worker.steps.length) show(worker.steps.at(-1)!.doc, false)
    return result
  } finally { lastRead = { edit: doc.id, reading: worker.reading }; forgetRun(localStorage) }
}
