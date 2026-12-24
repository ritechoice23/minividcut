// One free-form request, from the words the person typed to a finished draft. The answer is
// read while it is still being written: each complete operation is checked and shown on the
// timeline straight away, and nothing is ever applied to the saved edit.

import type { Range } from './clip'
import { AgentFormatError } from './agents.ts'
import { applyChanges, parseAssist, type AssistLine, type Change } from './edit-ai.ts'
import type { EditDocument } from './edit-doc.ts'
import type { MadeVideo } from './agent-tools/videos.ts'
import type { LogEntry } from './agent-tools/log.ts'
import { validate, type Pin } from './edit-director.ts'

export type AgentEvent = { kind: 'thinking' } | { kind: 'thought'; text: string } | { kind: 'restart' } | { kind: 'text'; text: string }
  /** It uses one of the editor's tools and waits for the answer. */
  | { kind: 'tool'; call: number; name: string; args: unknown }

/** What can be read so far from an answer that is still being written. */
export function readPartial(raw: string): { reply: string; ops: unknown[] } {
  const said = raw.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)/s)
  let reply = ''
  if (said) {
    try { reply = JSON.parse(`"${said[1].replace(/\\u[0-9a-fA-F]{0,3}$/, '')}"`) } catch { /* not readable yet */ }
  }
  const ops: unknown[] = []
  const list = raw.slice(said ? said.index! + said[0].length : 0).match(/"ops"\s*:\s*\[/)
  if (!list) return { reply, ops }
  const from = (said ? said.index! + said[0].length : 0) + list.index! + list[0].length
  let depth = 0
  let start = -1
  let quoted = false
  for (let at = from; at < raw.length; at++) {
    const char = raw[at]
    if (quoted) {
      if (char === '\\') at++
      else if (char === '"') quoted = false
    } else if (char === '"') quoted = true
    else if (char === '{' || char === '[') { if (depth++ === 0) start = at }
    else if (char === '}' || char === ']') {
      if (depth === 0) break
      if (--depth === 0) { try { ops.push(JSON.parse(raw.slice(start, at + 1))) } catch { /* dropped, as an unreadable operation is */ } }
    }
  }
  return { reply, ops }
}

export type Settled = {
  draft: EditDocument; kept: Change[]
  /** What could not be done, and why. */
  skipped: string[]
  /** How many asked for what is already there. */
  same: number
}

/** Adds changes one at a time and leaves out any that cannot be done, or that touch something locked. */
export function settleChanges(base: EditDocument, changes: readonly Change[], pins: readonly Pin[] = []): Settled {
  let draft = base
  const kept: Change[] = []
  const skipped: string[] = []
  let same = 0
  for (const change of changes) {
    let reason = ''
    const next = applyChanges(base, [...kept, change], (failed, why) => { if (failed.id === change.id) reason = why })
    if (!reason) {
      try {
        // Against what is there so far, a change that does nothing is not worth listing.
        if (!validate(draft, next, [])) { same++; continue }
        validate(base, next, [...pins])
      } catch (error) { reason = error instanceof Error ? error.message : 'not possible' }
    }
    if (reason) { skipped.push(`${change.label}: ${reason}`); continue }
    kept.push(change)
    draft = next
  }
  return { draft, kept, skipped, same }
}

/** `missed` means changes are ready but could not be put on the timeline; it lists the ones that got there before. */
/** `videos` are those saved next to the edit while the request ran. */
export type AskResult = { reply: string; changes: Change[]; note?: string; missed?: string[]; videos?: readonly MadeVideo[]; /** Seconds before and after the work. */ length?: readonly [number, number]; log?: readonly LogEntry[] }
/** `thought` is what the assistant says it is working out, while it has nothing to show yet. */
export type AskProgress = { reply: string; steps: string[]; thinking: boolean; thought?: string; /** What it said and did, in order, when it works step by step. */ log?: readonly LogEntry[] }

/** The latest of the thoughts received so far. */
export const latestThought = (thoughts: string) => {
  const last = thoughts.trim().split(/\n{2,}/).at(-1)!
  return last.length > 400 ? `…${last.slice(-400)}` : last
}

const FRAMES = 8
/** The middle of each shot, or evenly spread moments when there are more shots than pictures to send. */
export function frameTimes(items: EditDocument['items'], length: number, most = FRAMES): number[] {
  if (!(length > 0)) return []
  const shots = items.filter(item => item.kind === 'clip' || item.kind === 'image').map(item => item.start + item.length / 2)
  const even = Array.from({ length: most }, (_, at) => (at + 0.5) * length / most)
  const times = shots.length > most || shots.length < 3 ? even : shots
  return [...new Set(times.map(time => Math.round(time * 100) / 100))].sort((a, b) => a - b)
}

export async function runAsk({ base, lines, time, selection, pins, send, stage, progress, again }: {
  /** The edit to work on. Until something is shown this is the edit as it is now, which may have changed during a long think. */
  base: () => EditDocument
  lines: readonly AssistLine[]
  time: number
  selection: readonly string[]
  pins: readonly Pin[]
  /** Sends the request; a problem asks for a corrected answer. Reports what is written as it arrives. */
  send: (problem: string, report: (event: AgentEvent) => void) => Promise<string>
  /** Shows a draft. False means it may no longer be shown. */
  stage: (draft: EditDocument, live: boolean) => boolean
  progress: (state: AskProgress) => void
  /** Asks for one look at the result, given what could not be done; null skips it. */
  again?: (draft: EditDocument, skipped: readonly string[], report: (event: AgentEvent) => void) => Promise<{ raw: string } | null>
}): Promise<AskResult> {
  const read = (raw: string, from: EditDocument) => {
    const answer = parseAssist(raw, lines, { doc: from, time, selection })
    const settled = settleChanges(from, answer.changes, pins)
    return { reply: answer.reply, ...settled, skipped: [...answer.skipped, ...settled.skipped] }
  }

  let first: ReturnType<typeof read> | undefined
  let landed: string[] = []
  let problem = ''
  for (let attempt = 0; !first; attempt++) {
    let raw = ''
    let thoughts = ''
    let seen = 0
    /** The preview is the person's now, so nothing more is shown; the answer is still worth finishing. */
    let held = false
    let steps: string[] = []
    const answer = await send(problem, event => {
      if (event.kind === 'restart') { raw = ''; seen = 0; steps = [] }
      if (event.kind === 'thought') thoughts += event.text
      if (event.kind === 'text') raw += event.text
      const partial = readPartial(raw)
      if (partial.ops.length > seen) {
        seen = partial.ops.length
        try {
          const from = base()
          const soFar = read(JSON.stringify(partial), from)
          if (!held && soFar.draft !== from && !stage(soFar.draft, true)) held = true
          // Only what is on the timeline is ticked off.
          if (!held) landed = steps = soFar.kept.map(change => change.label)
        } catch { /* judged once the whole answer is in */ }
      }
      progress({ reply: partial.reply, steps, thinking: !raw, thought: raw ? '' : latestThought(thoughts) })
    })
    try { first = read(answer, base()) } catch (error) {
      if (!held && stage(base(), true)) landed = []
      if (!(error instanceof AgentFormatError) || attempt) throw error
      problem = error.message
    }
  }
  const missed = !stage(first.draft, false) && first.kept.length > 0
  let { reply, kept, skipped } = first
  const already = !kept.length && first.same ? 'It is already like that, so there was nothing to change.' : ''

  if (again && kept.length && !missed) {
    const done = { reply, steps: kept.map(change => change.label), thinking: true }
    let thoughts = ''
    progress(done)
    // A look at the result is a bonus: whatever goes wrong with it, the first answer stands.
    try {
      const look = await again(first.draft, skipped, event => {
        if (event.kind !== 'thought') return
        thoughts += event.text
        progress({ ...done, thought: latestThought(thoughts) })
      })
      if (look) {
        const fixed = read(look.raw, first.draft)
        // The same edit again is the assistant repeating itself, not a correction.
        const fresh = fixed.kept.filter(change => !kept.some(done => done.label === change.label))
        if (fresh.length) {
          const more = fresh.map((change): Change => ({ ...change, id: `again-${change.id}`, later: true }))
          const both = settleChanges(base(), [...kept, ...more], pins)
          if (both.kept.length > kept.length) {
            // Kept, changed or discarded in the meantime: then it is the person's, and stays as it is.
            if (stage(both.draft, false)) {
              kept = both.kept
              // What was refused the first time stays listed, unless it has been done since.
              const refused = skipped.filter(line => !both.kept.some(change => line.startsWith(`${change.label}: `)))
              skipped = [...new Set([...refused, ...fixed.skipped, ...both.skipped])]
              if (fixed.reply) reply = `${reply} ${fixed.reply}`
            }
          }
        }
      }
    } catch { /* keep the first answer */ }
  }
  const left = skipped.length ? `Left out: ${skipped.slice(0, 3).map(line => line.replace(/\.$/, '')).join('; ')}${skipped.length > 3 ? ` and ${skipped.length - 3} more` : ''}.` : ''
  const note = [already, left].filter(Boolean).join(' ')
  return { reply, changes: kept, ...(note ? { note } : {}), ...(missed ? { missed: landed } : {}) }
}

/** Earlier turns in short, for an assistant that starts afresh. */
/** The last answer is kept whole: it may be the plan that “go” is about. */
export function askHistory(turns: readonly { request: string; reply: string; steps: readonly string[] }[]) {
  if (!turns.length) return ''
  const short = (text: string, max: number) => text.length > max ? `${text.slice(0, max)}…` : text
  return ['Earlier in this conversation (the timeline below shows what the person kept of it):',
    ...turns.slice(-6).map((turn, at, shown) => `- Person: ${short(turn.request, 300)}\n  You: ${short(turn.reply, at === shown.length - 1 ? 3000 : 300)}${turn.steps.length ? ` [${short(turn.steps.join('; '), 400)}]` : ''}`)].join('\n')
}

const QUIET = 0.08
const MIN_QUIET = 1.2
/** Long quiet stretches, measured from the loudness buckets the timeline draws. */
export function soundNote(doc: EditDocument, peaks: Record<string, readonly number[] | undefined>, songs: ReadonlyMap<string, readonly Range[]> = new Map()) {
  const used = new Set(doc.items.flatMap(item => 'media' in item ? [item.media] : []))
  const notes = doc.media.flatMap(media => {
    const buckets = peaks[media.id]
    if (!used.has(media.id) || !buckets?.length || !(media.duration > 0)) return []
    const step = media.duration / buckets.length
    const loud = [...buckets].sort((a, b) => a - b)[Math.floor(buckets.length * 0.9)]
    if (!loud) return [`${media.id} is silent.`]
    const quiet: string[] = []
    let from = -1
    for (let at = 0; at <= buckets.length; at++) {
      if (at < buckets.length && buckets[at] < loud * QUIET) { if (from < 0) from = at; continue }
      if (from >= 0 && (at - from) * step >= MIN_QUIET) quiet.push(`${(from * step).toFixed(1)}-${(at * step).toFixed(1)}`)
      from = -1
    }
    return quiet.length ? [`${media.id} is quiet at ${quiet.slice(0, 40).join(', ')} s of the footage.`] : []
  })
  for (const media of doc.media) {
    const sung = used.has(media.id) ? songs.get(media.id) ?? [] : []
    if (sung.length) notes.push(`${media.id} has singing or music at ${sung.slice(0, 40).map(song => `${song.start.toFixed(1)}-${song.end.toFixed(1)}`).join(', ')} s of the footage. Keep it whole.`)
  }
  return notes.length ? ['Measured sound:', ...notes].join('\n') : ''
}
