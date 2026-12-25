// Undo for the Edits workspace. Every change — a handle dragged, a quick
// action, a whole style applied — arrives here as one transaction against the
// document it was computed from. The rules are all in this file so they can be
// tested without a browser: see tests/edit-history.test.mjs.

import type { EditDocument } from './edit-doc.ts'
import { lockedChange } from './edit-render.ts'
import { settleMotion } from './edit-motion.ts'
import { validLanes } from './edit-precision.ts'

/** How many steps back a person can go. Older steps fall off the end. */
export const MAX_HISTORY = 100

export type History = {
  past: readonly EditDocument[]
  future: readonly EditDocument[]
  /** The run a drag belongs to, so its many small changes undo as one step. */
  run: string | null
}

export const emptyHistory = (): History => ({ past: [], future: [], run: null })

/** Why a change was not taken. Each one is something to tell the person. */
export type Refusal = 'stale' | 'overlap' | 'locked'

export type Step = { history: History; doc: EditDocument } | { refused: Refusal } | null

/**
 * Takes one change. `run` joins a stream of changes into a single undo step: a
 * drag passes the same run for every pointer move, and ends the run when the
 * pointer goes up.
 *
 * Returns null when there is nothing to do, so an unchanged document never
 * fills the history with steps that undo to themselves.
 */
/** Two documents that differ only by their save time: a change that changed nothing. */
export function sameContent(a: EditDocument, b: EditDocument): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof EditDocument)[])
  keys.delete('updatedAt')
  for (const key of keys) {
    if (a[key] !== b[key] && JSON.stringify(a[key]) !== JSON.stringify(b[key])) return false
  }
  return true
}

export function commitStep(history: History, current: EditDocument, wanted: EditDocument, run?: string): Step {
  const next = wanted.id === current.id && wanted !== current ? settleMotion(current, wanted) : wanted
  if (next === current || (next.id === current.id && sameContent(current, next))) return null
  // A result computed against a different edit is stale: the person has moved
  // on, and applying it would write one edit's work into another.
  if (next.id !== current.id) return { refused: 'stale' }
  if (!validLanes(next.items)) return { refused: 'overlap' }
  if (lockedChange(current, next)) return { refused: 'locked' }
  const joined = !!run && history.run === run
  return {
    doc: next,
    history: {
      past: joined ? history.past : [...history.past.slice(-(MAX_HISTORY - 1)), current],
      future: [],
      run: run ?? null,
    },
  }
}

/** Ends an open run, so the next change starts its own undo step. */
export const closeRun = (history: History): History => (history.run === null ? history : { ...history, run: null })

export function stepBack(history: History, current: EditDocument): { history: History; doc: EditDocument } | null {
  const previous = history.past[history.past.length - 1]
  if (!previous) return null
  return { doc: previous, history: { past: history.past.slice(0, -1), future: [...history.future, current], run: null } }
}

export function stepForward(history: History, current: EditDocument): { history: History; doc: EditDocument } | null {
  const next = history.future[history.future.length - 1]
  if (!next) return null
  return { doc: next, history: { past: [...history.past, current], future: history.future.slice(0, -1), run: null } }
}
