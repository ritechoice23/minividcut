// One request carried out with tools: passes calls to the worker, keeps the chat up to date, and
// makes sure the result was checked before it is called done.

import { latestThought, type AgentEvent, type AskProgress, type AskResult } from '../edit-ask.ts'
import { editDuration } from '../edit-doc.ts'
import { createLog } from './log.ts'
import { ACTIVITY, criticFound, criticTurn, fixTurn } from './prompt.ts'
import type { Answer, Worker } from './worker.ts'

/** Checks after the assistant says it is done, at most. */
const ROUNDS = 3

/** The chat shows plain text, so marks for bold, headings and code would only be in the way. */
const unmarked = (text: string) => text.replace(/\*\*|`/g, '').replace(/^#+ /gm, '')

export async function runWork({ worker, first, critic, send, reply, progress, saved, failed }: {
  worker: Worker
  first: string
  /** Sends one message and reports what happens until the assistant is done with it. */
  send: (turn: string, report: (event: AgentEvent) => void) => Promise<string>
  /** A second look by someone who did not make the edit: what they say needs fixing. */
  critic?: () => Promise<string>
  /** Gives the answer to a tool call back to the assistant. */
  reply: (call: number, answer: Answer) => void
  progress: (state: AskProgress) => void
  /** Called after every step, so the work can be picked up when the app closes. */
  saved: () => void
  /** Whether an error should end the request even though steps were done. */
  failed: (error: unknown) => boolean
}): Promise<AskResult> {
  let words = ''
  let said = ''
  let thoughts = ''
  let doing = ''
  const log = createLog()
  const tell = () => progress({
    log: log.entries.map(entry => entry.kind === 'say' ? { ...entry, text: unmarked(entry.text) } : entry),
    reply: unmarked(words), steps: [...worker.videos.map(video => `Saved “${video.name}”`), ...worker.steps.map(step => step.label)], thinking: !worker.steps.length && !worker.videos.length && !words,
    thought: doing || (words ? '' : latestThought(thoughts)),
  })
  const report = (event: AgentEvent) => {
    if (event.kind === 'restart') { words = ''; log.restart() }
    if (event.kind === 'text') { words += event.text; doing = ''; log.said(event.text) }
    if (event.kind === 'thought') { thoughts += event.text; doing = '' }
    if (event.kind === 'tool') {
      const before = worker.steps
      doing = ACTIVITY[event.name] ?? ''
      thoughts = ''
      log.began(event.call, ACTIVITY[event.name] ?? 'Editing')
      void worker.run(event.name, event.args).then(answer => {
        doing = ''
        if (worker.steps !== before) saved()
        const saving = event.name === 'save-video' && !answer.error
        log.ended(event.call, {
          failed: answer.error,
          change: saving ? `Saved “${worker.videos.at(-1)?.name}”` : event.name === 'step-back' ? 'Took back the last step' : worker.steps.length > before.length ? worker.steps.at(-1)!.label : undefined,
        })
        reply(event.call, answer)
        tell()
      })
    }
    tell()
  }

  let note = ''
  let missed = ''
  const settle = async () => {
    note = ''
    for (let round = 0; round < ROUNDS; round++) {
      const problems = await worker.unchecked()
      if (!problems.length) break
      words = ''
      doing = ACTIVITY['check-edit']
      tell()
      said = await send(fixTurn(problems), report) || said
      const left = round === ROUNDS - 1 ? await worker.unchecked() : []
      if (left.length) note = `Still to look at: ${left.slice(0, 3).join(' ')}`
    }
  }
  try {
    said = await send(first, report)
    await settle()
    if (critic && worker.steps.length && !worker.taken) {
      words = ''
      doing = 'Taking a second look with fresh eyes…'
      tell()
      // The work itself is done by now, so a second look that fails takes nothing away from it.
      const found = await critic().catch(error => { if (failed(error)) throw error; missed = 'The second look could not be made.'; return '' })
      if (criticFound(found)) {
        said = await send(criticTurn(found), report) || said
        await settle()
      }
    }
  } catch (error) {
    // What is on the timeline is real work; losing it because the last message failed would be worse.
    if ((!worker.steps.length && !worker.videos.length) || failed(error)) throw error
    note = worker.steps.length ? 'It stopped before it was finished. What it did so far is on your video; ask it to go on, or keep it as it is.' : 'It stopped before it was finished. The videos it saved are listed here.'
  }
  return {
    reply: unmarked(said) || (worker.steps.length || worker.videos.length ? 'Done.' : ''),
    log: log.entries.map(entry => entry.kind === 'say' ? { ...entry, text: unmarked(entry.text) } : entry),
    changes: worker.steps.map(step => ({ id: step.id, kind: 'step' as const, media: '', label: step.label, detail: step.detail, doc: step.doc })),
    ...(worker.steps.length ? { length: [editDuration(worker.start!), editDuration(worker.steps.at(-1)!.doc)] as const } : {}),
    ...(worker.videos.length ? { videos: worker.videos } : {}),
    ...(note || missed ? { note: [note, missed].filter(Boolean).join(' ') } : {}),
  }
}
