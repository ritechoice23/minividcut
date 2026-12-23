// Captions in the Clips editor: the speech model, the job writing captions, its progress and the
// message for each caption track. They outlive the Captions panel, so a job keeps running when it closes.
import { invoke } from '@tauri-apps/api/core'
import { useMemo, type SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { CaptionModel } from '../CaptionEditor.tsx'
import { captionSlice, type CaptionProgress, type CaptionStyle, type CaptionTrack } from '../captions.ts'
import type { Clip, Range } from '../clip.ts'
import type { CaptionJob, CaptionStatus } from './caption-job.ts'
import type { CaptionTab } from './CaptionsSheet.tsx'
import { clipDocument, selectSelectedClip, useClipDocument, type ClipDocumentState } from './document-store.ts'

export type CaptionStoreState = {
  /** The Captions panel has two tabs: the words themselves, and how they look. */
  captionTab: CaptionTab
  /** Whether the speech model is installed and how big it is, once asked. */
  captionModel: CaptionModel | null
  /** The running caption job's progress, or null when none runs. */
  captionProgress: CaptionProgress | null
  /** A message for one caption track, such as an error writing it. */
  captionStatus: CaptionStatus | null
}

export const initialCaptions = (): CaptionStoreState => ({
  captionTab: 'captions', captionModel: null, captionProgress: null, captionStatus: null,
})

export const captionStore = createStore<CaptionStoreState>(initialCaptions)

/** Reads the captions state in a component; it redraws only when the selected value changes. */
export const useCaptionState = <T,>(select: (state: CaptionStoreState) => T) => useStore(captionStore, select)

/** A setter shaped like React's, so `setCaptionProgress(current => ...)` keeps working. */
function field<K extends keyof CaptionStoreState>(key: K) {
  return (next: SetStateAction<CaptionStoreState[K]>) => captionStore.setState(state => {
    const value = typeof next === 'function' ? (next as (current: CaptionStoreState[K]) => CaptionStoreState[K])(state[key]) : next
    return Object.is(value, state[key]) ? state : { [key]: value } as Partial<CaptionStoreState>
  })
}

export const setCaptionTab = field('captionTab')
export const setCaptionModel = field('captionModel')
export const setCaptionProgress = field('captionProgress')
export const setCaptionStatus = field('captionStatus')

/** The job writing captions now; its keys name the tracks it writes. */
export const captionJob: { current: CaptionJob | null } = { current: null }
/** The style captions were last restyled to, so newly written captions match. */
export const sharedCaptionStyle: { current: CaptionStyle | null } = { current: null }

/** Asks the app whether the speech model is installed, and keeps the answer. */
export async function refreshCaptionModel() {
  const info = await invoke<CaptionModel>('caption_model')
  setCaptionModel(info)
  return info
}

type CaptionInput = Pick<ClipDocumentState, 'clips' | 'selectedId' | 'sections' | 'reviewIndex' | 'draftCaptions' | 'range'>

/** The track the editor shows: the selected clip's, a reviewed section's draft, or the range's draft. */
export function captionKeyFor(selected: Clip | undefined, reviewed: Range | undefined) {
  return selected ? `clip-${selected.id}` : reviewed ? `section-${reviewed.start}-${reviewed.end}` : 'range'
}

export function captionTargetFor(state: CaptionInput) {
  const selected = state.clips.find(clip => clip.id === state.selectedId)
  const reviewed = state.reviewIndex === null ? undefined : state.sections[state.reviewIndex]
  const key = captionKeyFor(selected, reviewed)
  const captions: CaptionTrack | undefined = selected ? selected.captions : state.draftCaptions[key]
  return { selected, reviewed, key, captions }
}

/** The caption track the editor works on right now, read outside React. */
export const captionTargetNow = () => captionTargetFor(clipDocument.getState())

/** The section being reviewed, if any. */
export function useReviewed() {
  const sections = useClipDocument(state => state.sections)
  const reviewIndex = useClipDocument(state => state.reviewIndex)
  return reviewIndex === null ? undefined : sections[reviewIndex]
}

/** Names the caption track the editor works on. */
export function useCaptionKey() {
  const selected = useClipDocument(selectSelectedClip)
  return captionKeyFor(selected, useReviewed())
}

/** The whole caption track the editor works on. */
export function useCurrentCaptions() {
  const selected = useClipDocument(selectSelectedClip)
  const key = useCaptionKey()
  const draft = useClipDocument(state => state.draftCaptions[key])
  return selected ? selected.captions : draft
}

/** The captions inside the In/Out range, as the preview shows them. */
export function useActiveCaptions() {
  const current = useCurrentCaptions()
  const range = useClipDocument(state => state.range)
  return useMemo(() => captionSlice(current, range), [current, range])
}

export const useCaptionsRunning = () => useCaptionState(state => state.captionProgress !== null)

/** The running job is writing the track the editor shows, so it can't be edited yet. */
export function useEditingCaptionJob() {
  const running = useCaptionsRunning()
  const key = useCaptionKey()
  return running && Boolean(captionJob.current?.keys.has(key))
}
