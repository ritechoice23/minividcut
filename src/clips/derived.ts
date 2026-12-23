// Values the Clips screen works out from its stores: whether editing is possible, the shape the
// picture is shown in, and how clips are named. Pure rules first, then the hooks that read them.
import { useMemo } from 'react'
import { useApp } from '../app-store.ts'
import type { Clip, Range } from '../clip.ts'
import { summarizeExport } from '../export-progress.ts'
import type { FramePosition } from '../framing.ts'
import { useClipDocument } from './document-store.ts'
import type { ExportBatch } from './editor-shared.tsx'
import { useExportState } from './export-store.ts'
import { useSession } from './session-store.ts'

const EDGE = 0.000001

/** The running export's settings when the selected clip is part of it, since those can't change mid-export. */
export function lockedOptionsFor(batch: ExportBatch | null, selectedId: number | null) {
  if (!batch?.running || selectedId === null) return undefined
  return batch.ranges.some(clip => clip.id === selectedId) ? batch.options : undefined
}

/** Whether the kept parts of the video leave anything out. */
export function keptEditFor(keptRanges: readonly Range[], duration: number) {
  return keptRanges.length > 0 && (keptRanges.length > 1
    || keptRanges[0].start > EDGE || keptRanges[keptRanges.length - 1].end < duration - EDGE)
}

/** A clip's title, or "Clip 03" from its place in the list. */
export function clipNameFor(clips: readonly Clip[], clip: Clip) {
  return clip.title || `Clip ${String(clips.indexOf(clip) + 1).padStart(2, '0')}`
}

/** Nothing can be edited without a video, or while one is opening. */
export const useDisabled = () => useSession(state => !state.source || state.loading)
export const useCanOpenPanels = () => useSession(state => Boolean(state.source) && !state.loading)

function useLockedOptions() {
  const batch = useExportState(state => state.exportBatch)
  const selectedId = useClipDocument(state => state.selectedId)
  return lockedOptionsFor(batch, selectedId)
}

/** The selected clip is being exported and can't be edited until that ends. */
export const useSelectedLocked = () => useLockedOptions() !== undefined

export const useTrimDisabled = () => {
  const disabled = useDisabled()
  const locked = useSelectedLocked()
  return disabled || locked
}

export function useOutputFormat() {
  const draft = useApp(state => state.draftFormat)
  return useLockedOptions()?.format ?? draft
}

export function useOutputFraming() {
  const draft = useClipDocument(state => state.framing)
  return useLockedOptions()?.framing ?? draft
}

export function useOutputPosition(): FramePosition {
  const format = useOutputFormat()
  const positions = useClipDocument(state => state.positions)
  return useLockedOptions()?.position ?? positions[format]
}

export function useHasKeptEdit() {
  const keptRanges = useClipDocument(state => state.keptRanges)
  const duration = useSession(state => state.source?.duration ?? 0)
  return keptEditFor(keptRanges, duration)
}

/** Names a clip; changes only when the list does. */
export function useClipName() {
  const clips = useClipDocument(state => state.clips)
  return useMemo(() => (clip: Clip) => clipNameFor(clips, clip), [clips])
}

/** The running or last export's overall progress, or null before any export. */
export function useExportSummary() {
  const batch = useExportState(state => state.exportBatch)
  return useMemo(() => batch && summarizeExport(batch.weights, batch.states), [batch])
}
