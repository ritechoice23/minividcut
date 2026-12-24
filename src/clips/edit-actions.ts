// Recording, undoing and redoing edits to the Clips project, with the status line each one leaves.
import { clipDocument, recordStep, redoStep, undoStep } from './document-store.ts'
import type { HeardBatch } from '../clip-history.ts'
import { sourceRequest } from './session-store.ts'
import { momentCache, setTranscriptRevision } from './speech-store.ts'
import { setEditStatus, setNotice } from './ui-store.ts'

/** The design text being typed into, so a run of keystrokes makes one undo step. */
export const designTextEdit: { current: { id: string; at: number } | null } = { current: null }
/** When a caption was last typed into, for the same reason. */
export const captionEditAt = { current: 0 }

/** Typing that pauses this long starts a new undo step. */
const TYPING_PAUSE_MS = 800

const heardNow = () => momentCache.current.revision === sourceRequest.current ? momentCache.current.batches : undefined
/** Puts back the wording an undo step kept. What was heard since then stays. */
function putHeard(kept?: HeardBatch[]) {
  const now = heardNow()
  if (!kept || !now) return
  const since = now.filter(batch => !kept.some(old => old.range.start === batch.range.start && old.range.end === batch.range.end))
  momentCache.current = { ...momentCache.current, batches: [...kept, ...since], matches: new Map() }
  setTranscriptRevision(revision => revision + 1)
}

/** Saves an undo step for the project as it is now. Edits that move the picture keep the frame too, and edits to the words said keep those. */
export function recordEdit(includeFrame = false, includeHeard = false) {
  designTextEdit.current = null
  recordStep(includeFrame, includeHeard ? heardNow() : undefined)
  setEditStatus('Edit applied.')
}

/** Saves an undo step for caption typing, at most one per run of keystrokes. */
export function recordRapidEdit() {
  const now = performance.now()
  if (now - captionEditAt.current > TYPING_PAUSE_MS) recordEdit()
  captionEditAt.current = now
}

export function undoEdit() {
  designTextEdit.current = null
  const step = clipDocument.getState().past.at(-1)
  if (!undoStep(heardNow())) return
  putHeard(step?.heard)
  setNotice('')
  setEditStatus('Undone.')
}

export function redoEdit() {
  designTextEdit.current = null
  const step = clipDocument.getState().future.at(-1)
  if (!redoStep(heardNow())) return
  putHeard(step?.heard)
  setNotice('')
  setEditStatus('Redone.')
}
