/**
 * The Clips project being edited: what is saved in a draft and what undo puts back.
 * One store holds it, so a new field is added in one place instead of six, and the
 * history is kept beside the state it records.
 */
import { createStore } from 'zustand/vanilla'
import { useStore } from 'zustand'
import type { SetStateAction } from 'react'
import { CENTER } from '../framing.ts'
import type { FramePosition, Framing } from '../framing.ts'
import { restoreMusic } from '../music.ts'
import type { Format } from '../preferences.ts'
import type { EditSnapshot, HeardBatch } from '../clip-history.ts'
import type { Clip } from '../clip.ts'
import type { Draft } from '../clip-draft.ts'
import { normalizeDesignLayers } from '../design-layers.ts'

export type ClipDocument = Omit<EditSnapshot, 'frame' | 'heard'> & {
  framing: Framing
  positions: Record<Format, FramePosition>
}
type History = { past: EditSnapshot[]; future: EditSnapshot[] }
export type ClipDocumentState = ClipDocument & History

/**
 * The project as it opens: from its saved draft, or a fresh one over the whole video.
 * Selection and review start empty. A video opened without a draft keeps the frame
 * setting already chosen, but centres the picture.
 */
export function openedDocument(duration: number, draft: Draft | undefined, clips: Clip[], framing: Framing): ClipDocument {
  return {
    range: draft?.range ?? { start: 0, end: duration },
    clips,
    sections: draft?.sections ?? [],
    keptRanges: draft?.keptRanges ?? [{ start: 0, end: duration }],
    draftCaptions: draft?.captions ?? {},
    draftDesign: normalizeDesignLayers(draft?.design, draft?.texts ?? draft?.text),
    sharedDesign: normalizeDesignLayers(draft?.sharedDesign),
    marks: draft?.marks ?? [],
    projectMusic: draft?.music ?? null,
    projectBookends: draft?.bookends ?? {},
    selectedDesignId: null, selectedId: null, reviewIndex: null,
    reviewClipId: draft?.reviewClipId ?? null,
    framing: draft ? draft.framing : framing,
    positions: draft?.positions ?? { landscape: CENTER, portrait: CENTER },
  }
}

/** Replaces the project and starts a new undo history. */
export function openDocument(document: ClipDocument) {
  clipDocument.setState({ ...document, past: [], future: [] })
}

/** Undo keeps this many steps. */
export const HISTORY_LIMIT = 100

export const emptyDocument = (): ClipDocument => ({
  range: { start: 0, end: 0 }, clips: [], sections: [], keptRanges: [],
  draftCaptions: {}, draftDesign: [], sharedDesign: [], marks: [],
  projectMusic: null, projectBookends: {},
  selectedDesignId: null, selectedId: null, reviewIndex: null, reviewClipId: null,
  framing: 'fill', positions: { landscape: CENTER, portrait: CENTER },
})

export const clipDocument = createStore<ClipDocumentState>(() => ({ ...emptyDocument(), past: [], future: [] }))

/** Reads the project in a component; the component redraws only when the selected value changes. */
export const useClipDocument = <T,>(select: (state: ClipDocumentState) => T) => useStore(clipDocument, select)

/** The selected clip, or undefined when none is selected. */
export const selectSelectedClip = (state: ClipDocumentState) => state.clips.find(clip => clip.id === state.selectedId)
export const selectCanUndo = (state: ClipDocumentState) => state.past.length > 0
export const selectCanRedo = (state: ClipDocumentState) => state.future.length > 0

/** A setter shaped like React's, so `setClips(items => ...)` keeps working. */
function field<K extends keyof ClipDocument>(key: K) {
  return (next: SetStateAction<ClipDocument[K]>) => clipDocument.setState(state => {
    const value = typeof next === 'function' ? (next as (current: ClipDocument[K]) => ClipDocument[K])(state[key]) : next
    return Object.is(value, state[key]) ? state : { [key]: value } as Partial<ClipDocumentState>
  })
}

export const documentSetters = {
  setRange: field('range'),
  setClips: field('clips'),
  setSections: field('sections'),
  setKeptRanges: field('keptRanges'),
  setDraftCaptions: field('draftCaptions'),
  setDraftDesign: field('draftDesign'),
  setSharedDesign: field('sharedDesign'),
  setMarks: field('marks'),
  setProjectMusic: field('projectMusic'),
  setProjectBookends: field('projectBookends'),
  setSelectedDesignId: field('selectedDesignId'),
  setSelectedId: field('selectedId'),
  setReviewIndex: field('reviewIndex'),
  setReviewClipId: field('reviewClipId'),
  setFraming: field('framing'),
  setPositions: field('positions'),
}

/** The undo step for the state as it is now. The frame is only kept for edits that move the picture. */
export function snapshot(state: ClipDocument, includeFrame: boolean, heard?: HeardBatch[]): EditSnapshot {
  return {
    range: state.range, clips: state.clips, sections: state.sections, keptRanges: state.keptRanges,
    draftCaptions: state.draftCaptions, draftDesign: state.draftDesign, sharedDesign: state.sharedDesign, marks: state.marks,
    projectMusic: state.projectMusic, projectBookends: state.projectBookends,
    selectedDesignId: state.selectedDesignId, selectedId: state.selectedId, reviewIndex: state.reviewIndex, reviewClipId: state.reviewClipId,
    frame: includeFrame ? { framing: state.framing, positions: state.positions } : undefined,
    ...(heard ? { heard } : {}),
  }
}

/** What applying an undo step changes. Music volume, start and fade stay while the track is the same. */
export function restored(state: ClipDocument, step: EditSnapshot): Partial<ClipDocument> {
  const { frame, heard: _heard, ...rest } = step
  return {
    ...rest,
    projectMusic: restoreMusic(state.projectMusic, step.projectMusic),
    ...(frame ? { framing: frame.framing, positions: frame.positions } : {}),
  }
}

/** Call before a change, so undo goes back to the state before it. */
export function recordStep(includeFrame = false, heard?: HeardBatch[]) {
  clipDocument.setState(state => ({
    past: [...state.past, snapshot(state, includeFrame, heard)].slice(-HISTORY_LIMIT),
    future: [],
  }))
}

/** `heard` is what the speech engine heard as it is now, so a step that changed its wording can be redone. */
export function undoStep(heard?: HeardBatch[]) {
  const state = clipDocument.getState()
  const previous = state.past.at(-1)
  if (!previous) return false
  clipDocument.setState({
    ...restored(state, previous),
    past: state.past.slice(0, -1),
    future: [...state.future, snapshot(state, Boolean(previous.frame), previous.heard && heard)],
  })
  return true
}

export function redoStep(heard?: HeardBatch[]) {
  const state = clipDocument.getState()
  const next = state.future.at(-1)
  if (!next) return false
  clipDocument.setState({
    ...restored(state, next),
    future: state.future.slice(0, -1),
    past: [...state.past, snapshot(state, Boolean(next.frame), next.heard && heard)],
  })
  return true
}

/** Rewrites every undo step, for when the source video grows under the edit. */
export function mapHistory(change: (step: EditSnapshot) => EditSnapshot) {
  clipDocument.setState(state => ({ past: state.past.map(change), future: state.future.map(change) }))
}

export function clearHistory() {
  clipDocument.setState({ past: [], future: [] })
}
