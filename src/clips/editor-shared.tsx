// Types, settings keys, small helpers and store setters shared by the Clips editor screen and its parts.
import type { ReactNode } from 'react'
import type { Clip, Range } from '../clip'
import type { ExportState } from '../export-progress'
import type { FramePosition, Framing } from '../framing'
import type { MusicTrack } from '../music'
import type { Format, Quality } from '../preferences'
import { documentSetters } from './document-store'

export type LinkProgress = { received: number; total: number | null; preview?: string; duration?: number }
export type Panel = 'videos' | 'captions' | 'transcript' | 'design' | 'music' | 'bookends' | 'frame' | 'color' | null
export type ExportSettings = { format: Format; framing: Framing; position: FramePosition; quality: Quality; height?: number; fps?: number; loudness?: number }
export { AUTO_TITLES_KEY } from './speech-store'
export const TITLE_DOWNLOAD_KEY = 'minividcut.title-download-allowed'
export { EXPORT_FOLDER_KEY } from './export-store'

export type ExportBatch = {
  ranges: readonly Clip[]; states: ExportState[]; weights: Range[]; running: boolean; options: ExportSettings
}

export const EXTENSIONS = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mts', 'm2ts', 'wmv', 'mpg', 'mpeg', 'ts', '3gp']
export const musicTrackName = (track: MusicTrack) => track.kind === 'library' ? track.id : track.name
export const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export function Key({ children }: { children: ReactNode }) {
  return <kbd>{children}</kbd>
}

export const {
  setRange, setClips, setSections, setKeptRanges, setDraftCaptions, setDraftDesign, setSharedDesign, setMarks,
  setProjectMusic, setProjectBookends, setSelectedDesignId, setSelectedId, setReviewIndex, setReviewClipId, setFraming, setPositions,
} = documentSetters
