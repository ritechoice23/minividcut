// Recording, undoing and redoing edits to the Clips project, with the status line each one leaves.
import { recordStep, redoStep, undoStep } from './document-store.ts'
import { setEditStatus, setNotice } from './ui-store.ts'

/** The design text being typed into, so a run of keystrokes makes one undo step. */
export const designTextEdit: { current: { id: string; at: number } | null } = { current: null }
/** When a caption was last typed into, for the same reason. */
export const captionEditAt = { current: 0 }

/** Typing that pauses this long starts a new undo step. */
const TYPING_PAUSE_MS = 800

/** Saves an undo step for the project as it is now. Edits that move the picture keep the frame too. */
export function recordEdit(includeFrame = false) {
  designTextEdit.current = null
  recordStep(includeFrame)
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
  if (!undoStep()) return
  setNotice('')
  setEditStatus('Undone.')
}

export function redoEdit() {
  designTextEdit.current = null
  if (!redoStep()) return
  setNotice('')
  setEditStatus('Redone.')
}
