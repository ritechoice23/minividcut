// Why a part of the window cannot be used right now. The part that is blocked and the text that says
// why both come from here, so they cannot disagree.

import type { Shelf } from '../EditShelf'
import type { EditDocument, Item } from '../edit-doc.ts'

export type Showing = {
  /** A set of changes by the AI is open and waits for Keep or Discard. */
  preview: boolean
  /** The changes are still being shown one after the other. */
  arriving: boolean
  /** The person is looking at the edit as it was before the preview. */
  before: boolean
  /** A style or another proposal is waiting to be accepted. */
  proposal: boolean
  /** Parts the person locked against the AI. */
  locks: number
}

/** Why the library panel does not react, or nothing when it does. */
export function libraryBlock(state: Showing, library: Shelf | undefined): string {
  if (state.arriving) return 'The AI is still showing its changes.'
  if (state.before) return 'You are looking at the edit from before the preview. Go back to the preview first.'
  if ((state.preview || state.locks) && (library === 'Audio' || library === 'Media'))
    return state.preview ? 'A preview is open. Keep or discard it before adding files or sound.' : 'Something is locked in the AI panel. Remove the lock before adding files or sound.'
  if (!state.preview && state.locks && library !== 'Styles') return 'Something is locked in the AI panel. Remove the lock to use this library.'
  return ''
}

/** Why the timeline cannot be changed, or nothing when it can. */
export function timelineBlock(state: Showing): string {
  if (state.proposal) return 'A proposed change is waiting. Apply or dismiss it first.'
  if (state.before) return 'You are looking at the edit from before the preview. Go back to the preview to change it.'
  return ''
}

/** Why the edit cannot be exported now, or nothing when it can. */
export function exportBlock(state: Showing, empty: boolean): string {
  if (empty) return 'Add something to the timeline first.'
  return state.preview || state.proposal ? 'Keep or discard the preview first.' : ''
}

/** Why one item cannot be changed. */
export function itemBlock(doc: EditDocument, item: Item): string {
  const track = doc.tracks.find(entry => entry.id === item.track)
  return track?.locked ? `Track “${track.name}” is locked. The lock at the left of the track opens it.` : ''
}
