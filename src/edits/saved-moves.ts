// The moves a person saved for later, kept on this device.

import type { Item } from '../edit-doc.ts'
import { MAX_SAVED, provideMoves, readSavedMove, saveMove, type SavedMove } from '../edit-motion.ts'

const KEY = 'minividcut.moves.v1'
export function savedMoves(): SavedMove[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(list) ? list.flatMap(raw => readSavedMove(raw) ?? []).slice(0, MAX_SAVED) : []
  } catch { return [] }
}
provideMoves(savedMoves)
/** The movement copied last, to give to other items while the app is open. */
let copied: SavedMove | undefined
export const copiedMove = () => copied
export const copyMove = (item: Item) => { copied = saveMove(item, 'Copied movement') }
/** False when the device refuses. */
export function keepMoves(list: readonly SavedMove[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_SAVED))); return true } catch { return false }
}
