// The Clips export: the window's choices, the run in progress and the hand-off of one clip to Edits.
import { useMemo, type SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { ExportBatch } from './editor-shared.tsx'

export const EXPORT_FOLDER_KEY = 'minividcut.export-folder'

export type Handoff = { name: string; jobId: string; percent?: number; stopping?: boolean }

export type ExportStoreState = {
  exportOpen: boolean
  /** The clips ticked in the export window; null means all of them. */
  exportChecked: Set<number> | null
  /** The folder exports are saved to; empty asks each time. Kept between sessions. */
  exportFolder: string
  /** The run in progress or the last one, with each clip's progress. */
  exportBatch: ExportBatch | null
  cancelingExport: boolean
  preparingExportArtwork: boolean
  /** A clip being saved as a separate video to open in Edits. */
  handoff: Handoff | null
}

function savedFolder() {
  try { return localStorage.getItem(EXPORT_FOLDER_KEY) ?? '' } catch { return '' }
}

export const initialExport = (): ExportStoreState => ({
  exportOpen: false, exportChecked: null, exportFolder: savedFolder(), exportBatch: null, cancelingExport: false,
  preparingExportArtwork: false, handoff: null,
})

export const exportStore = createStore<ExportStoreState>(initialExport)

/** Reads the export in a component; it redraws only when the selected value changes. */
export const useExportState = <T,>(select: (state: ExportStoreState) => T) => useStore(exportStore, select)

/** A setter shaped like React's, so `setExportBatch(batch => ...)` keeps working. */
function field<K extends keyof ExportStoreState>(key: K) {
  return (next: SetStateAction<ExportStoreState[K]>) => exportStore.setState(state => {
    const value = typeof next === 'function' ? (next as (current: ExportStoreState[K]) => ExportStoreState[K])(state[key]) : next
    return Object.is(value, state[key]) ? state : { [key]: value } as Partial<ExportStoreState>
  })
}

export const setExportOpen = field('exportOpen')
export const setExportChecked = field('exportChecked')
export const setExportFolder = field('exportFolder')

/** Forgets the chosen export folder, so exports ask where to save again. */
export function clearExportFolder() {
  setExportFolder('')
  try { localStorage.removeItem(EXPORT_FOLDER_KEY) } catch { /* storage is unavailable */ }
}
export const setExportBatch = field('exportBatch')
export const setCancelingExport = field('cancelingExport')
export const setPreparingExportArtwork = field('preparingExportArtwork')
export const setHandoff = field('handoff')

/** An export is running. */
export const selectBusy = (state: ExportStoreState) => state.exportBatch?.running ?? false

/** The clips in a running export, which can't be edited until it ends. */
export function lockedClips(batch: ExportBatch | null): ReadonlySet<number> {
  return new Set(batch?.running ? batch.ranges.map(clip => clip.id) : [])
}

/** Whether a clip is part of the running export; changes only when the export does. */
export function useClipLocked() {
  const batch = useExportState(state => state.exportBatch)
  return useMemo(() => {
    const locked = lockedClips(batch)
    return (id: number) => locked.has(id)
  }, [batch])
}

// Read only by handlers, never drawn, so they stay outside React like refs.
/** Set while an export or another job that writes files is starting. */
export const exportLock = { current: false }
/** Counts export runs; an older run checks it and stops. */
export const exportRequest = { current: 0 }
export const cancelRequested = { current: false }
/** The id of the export job once the backend has started it. */
export const exportReady: { current: string | null } = { current: null }
/** For canceling single clips: which clip each exported file belongs to, and the clips' ids. */
export const exportOwners: { current: number[] } = { current: [] }
export const exportClipIds: { current: number[] } = { current: [] }
/** Files to stop as soon as the export has started, when asked for before it was ready. */
export const pendingFileCancels: { current: number[] } = { current: [] }
