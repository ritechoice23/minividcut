// Joins the Edits chat to an assistant that works with tools: where its pictures and sounds come
// from, what it is told, and how each step reaches the preview.

import { Channel, invoke } from '@tauri-apps/api/core'
import { brandFiles, findMusic, getMusic, relisten } from './sources.ts'
import { answerTool, askEditor, type AgentLine } from '../edit-agent'
import { askHistory, type AskProgress, type AskResult } from '../edit-ask.ts'
import { sourceLength, sourceRange } from '../edit-time.ts'
import { mediaById, type ClipItem, type EditDocument } from '../edit-doc.ts'
import type { Pin } from '../edit-director.ts'
import { onlyFile, sampleFrames, storyboard } from '../edit-frames'
import { fingerprint } from '../edit-cache.ts'
import { measureMaster } from '../edit-master-measure.ts'
import { measureBalance } from '../edit-balance-measure.ts'
import { awaitOutlines } from '../edit-outline.ts'
import { thumbPicture } from '../edit-thumbnail.ts'
import { openColorFile } from '../grade/color-file.ts'
import { matchShots, measureLook } from '../grade/sample.ts'
import { keepEditAsStyle } from '../styles/keep-edit.ts'
import { heldNotes, loudnessSteps } from '../hearing.ts'
import { addNote, addPast, ALL_VIDEOS, briefFor, forgetNotes, forgetRun, notesFor, pastFor, saveRun } from './keep.ts'
import { aboutPlan, CRITIC_INTRO, CRITIC_TURN, FINISH_NOW, FINISH_PLAN, FINISH_STEPS, REVIEW_PLAN, REVIEW_STEPS, SERIES_PLAN, SERIES_STEPS, WORK_INTRO, workTurn } from './prompt.ts'
import { createHearing, type Transcribe } from './hear.ts'
import { runWork } from './run.ts'
import { describeScreen, type Screen } from './screen.ts'
import { measurePicture, type Colour } from './picture.ts'
import type { Reading } from './speech.ts'
import { shotSearch } from '../shot-search.ts'
import { writeShots } from '../shots.ts'
import { createWorker, MAX_LOOKS, MAX_SERIES_CALLS, type Helpers } from './worker.ts'

/** Measures one thing about the sound of a file that has any. */
function soundOf(doc: EditDocument, id: string, measure: typeof loudnessSteps): Promise<Uint8Array | undefined> {
  const media = mediaById(doc, id)
  return !media || media.kind === 'image' ? Promise.resolve(undefined) : measure(media)
}

/** At most this much of a clip is measured; the rest of a shot looks much the same. */
const MEASURED_SECONDS = 60
const spanOf = (clip: ClipItem) => ({ start: clip.sourceStart, seconds: Math.min(MEASURED_SECONDS, Math.max(0.5, sourceLength(clip))) })

const pictures = new Map<string, Promise<Colour>>()
/** Checks look at the same clips again and again, so what was measured is kept while the app is open. */
function colourOf(doc: EditDocument, clip: ClipItem): Promise<Colour> {
  const { start, seconds } = spanOf(clip)
  const key = [fingerprint(mediaById(doc, clip.media)!), start.toFixed(1), seconds.toFixed(1)].join()
  let known = pictures.get(key)
  if (!known) {
    known = sampleColour(doc, clip)
    known.catch(() => pictures.delete(key))
    if (pictures.size >= 200) pictures.delete(pictures.keys().next().value!)
    pictures.set(key, known)
  }
  return known
}
async function sampleColour(doc: EditDocument, clip: ClipItem) {
  const { start, seconds } = spanOf(clip)
  const bytes = await invoke<ArrayBuffer>('edit_samples', { path: mediaById(doc, clip.media)!.path, start, seconds, count: 8 })
  return measurePicture(new Uint8Array(bytes), seconds)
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
  const used = doc.items.flatMap(item => (item.kind === 'clip' || item.kind === 'audio') && item.media === id ? [sourceRange(item)] : [])
  const start = Math.min(...used.map(part => part.start))
  const seconds = Math.min(900, Math.max(0.5, Math.max(...used.map(part => part.end)) - start))
  return invoke<number | null>('edit_loudness', { path: mediaById(doc, id)!.path, start, seconds })
}

/** Of the pictures one request may send, those kept for the second look. */
const CRITIC_LOOKS = 16

/** The words each edit's assistant read last, so “go” can start from the plan at once. */
let lastRead: { edit: string; reading?: Reading } | undefined

/**
 * The jobs that begin with a plan; `thorough` is finishing with a second look at the end. `plan` asks for the plan and
 * changes nothing, `go` carries it out, `answer` is whatever else they say to it, and `now` finishes without asking.
 */
export type Job = 'finish' | 'thorough' | 'several' | 'review'
export type Stage = { job: Job; part: 'plan' | 'go' | 'answer' | 'now' } | undefined
const STEPS = { finish: FINISH_STEPS, thorough: FINISH_STEPS, several: SERIES_STEPS, review: REVIEW_STEPS }
const PLANS = { finish: FINISH_PLAN, thorough: FINISH_PLAN, several: SERIES_PLAN, review: REVIEW_PLAN }
const extraFor = ({ job, part }: NonNullable<Stage>) => part === 'plan' ? PLANS[job] : part === 'now' ? FINISH_NOW : part === 'go' ? STEPS[job] : aboutPlan(STEPS[job])

export async function workOn({ line, request, stage: phase, words, time, selection, pins, locks, missing, pictures, turns, current, show, save, onExport, transcribe, screen, seesWindow, progress, label }: {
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
  /** Exports a finished draft to a place the person picks. */
  onExport?: (draft: EditDocument) => void
  transcribe?: Transcribe
  /** What the window shows at this moment. */
  screen: () => Screen
  /** Whether it may take a picture of this window. */
  seesWindow: boolean
  progress: (state: AskProgress) => void
  label: string
}): Promise<AskResult> {
  const doc = current()
  /** The review and the second look are made by someone new, who only knows the edit. */
  const reviewing = phase?.job === 'review' && phase.part === 'plan'
  const helpers: Helpers = {
      sound: media => soundOf(doc, media, loudnessSteps), notes: media => soundOf(doc, media, heldNotes),
      look: pictures ? (doc, times) => sampleFrames(doc, line.stopped, times) : undefined,
      show: draft => show(draft, true),
      stopped: line.stopped,
      board: pictures ? (doc, media, times, loud) => storyboard(media ? onlyFile(doc, media) : doc, line.stopped, times, loud) : undefined,
      colorFile: openColorFile,
      match: async (doc, items, target) => matchShots(doc, items, typeof target === 'string' ? await measureLook(doc, target) : target),
      saveStyle: async (doc, name) => { const { recipe, unmatched } = await keepEditAsStyle(doc, name); return `Saved as the style ${recipe.name}.${unmatched ? ' It has no approved look for faces: ' + unmatched : ''}` },
      colour: colourOf, face: faceOf, loudness: loudnessOf, balance: measureBalance, master: measureMaster, outline: doc => awaitOutlines(doc, line.stopped), thumbnail: (doc, id) => thumbPicture(doc, id, line.stopped), screen: () => describeScreen(screen()),
      window: seesWindow ? async () => `data:image/jpeg;base64,${await invoke<string>('look_at_window')}` : undefined,
      save, canExport: !!onExport, brand: brandFiles, findMusic, getMusic, relisten,
      shots: shotSearch.get().models?.inUse ? async (media, what, most) => {
        const here = media.filter(file => !missing.includes(file.id))
        return writeShots(await shotSearch.find(what, here, most), here, shotSearch.get())
      } : undefined,
      pairings: shotSearch.pairings,
      hear: transcribe && createHearing(transcribe, line.stopped),
      remember: (note, everywhere) => addNote(localStorage, everywhere ? ALL_VIDEOS : doc.id, note),
      forget: everywhere => forgetNotes(localStorage, everywhere ? ALL_VIDEOS : doc.id),
  }
  const worker = createWorker({
    base: current, time, selection, pins, planning: phase?.part === 'plan', most: phase?.job === 'several' ? MAX_SERIES_CALLS : undefined, missing, stills: phase?.job === 'thorough' ? MAX_LOOKS - CRITIC_LOOKS : undefined, known: lastRead?.edit === doc.id ? lastRead.reading : undefined,
    helpers,
  })
  const history = reviewing ? '' : askHistory(turns)
  const about = { time, selection, locks, missing: missing.map(id => mediaById(doc, id)?.name ?? id), pictures, brief: briefFor(localStorage, doc.id) }
  const first = workTurn({ ...about, request, doc, words, notes: notesFor(localStorage, doc.id), always: notesFor(localStorage, ALL_VIDEOS), past: turns.length || reviewing ? [] : pastFor(localStorage, doc.id), extra: phase ? extraFor(phase) : '' })
  const critic = async () => {
    const draft = worker.steps.at(-1)!.doc
    const looking = createWorker({ base: () => draft, time: 0, selection: [], pins: [], planning: true, missing, stills: CRITIC_LOOKS, helpers: { ...helpers, show: () => false, save: undefined, remember() {}, forget() {} } })
    return askEditor(line, {
      intro: CRITIC_INTRO, history: '', images: [], tools: looking.tools,
      turn: workTurn({ ...about, time: 0, selection: [], request: 'Take a second look at this edit.', doc: draft, extra: CRITIC_TURN }),
    }, event => { if (event.kind === 'tool') void looking.run(event.name, event.args).then(answer => answerTool(event.call, answer)) })
  }
  try {
    const result = await runWork({
      worker, progress, critic: phase?.job === 'thorough' && phase.part !== 'plan' ? critic : undefined, reply: answerTool,
      first,
      // One that starts afresh for each message has to be told what it was working on.
      send: (turn, report) => askEditor(line, { intro: reviewing ? CRITIC_INTRO : WORK_INTRO, history: turn === first ? history : [history, `What you were asked, and have been working on:\n${request}`].filter(Boolean).join('\n\n'), images: [], turn, tools: worker.tools }, report),
      saved: () => { if (worker.start) saveRun(localStorage, worker.start, label, worker.steps); else forgetRun(localStorage) },
      failed: line.stopped,
    })
    if (worker.steps.length) {
      show(worker.steps.at(-1)!.doc, false)
      addPast(localStorage, doc.id, label, worker.steps.map(step => step.label))
    }
    const finished = worker.toExport
    if (finished && !line.stopped()) onExport?.(finished)
    return result
  } finally { lastRead = { edit: doc.id, reading: worker.reading }; forgetRun(localStorage) }
}
