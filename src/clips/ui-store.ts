// What the Clips screen shows around the project: notices, which panel and menu are open,
// the timeline's zoom and scroll, and the preview's sound. None of it is saved in a project.
import type { SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { MenuState } from '../ContextMenu.tsx'
import { GUIDES, type Guide } from '../edit-guides.ts'
import type { Clip, Range } from '../clip.ts'
import type { FramePosition } from '../framing.ts'
import type { EditorStep } from '../preferences.ts'
import type { Panel } from './editor-shared.tsx'

const GUIDE_KEY = 'minividcut.clip-guide'

export type UiState = {
  /** A short message in the status bar. */
  notice: string
  /** What the last edit did, read out to screen readers. */
  editStatus: string
  /** The tools column always shows one panel, chosen from the left rail. */
  panel: Exclude<Panel, null>
  momentsOpen: boolean
  paletteOpen: boolean
  shortcuts: boolean
  contextMenu: MenuState
  toolbarMenu: 'clips' | 'timeline' | null
  /** The clip whose actions menu is open. */
  clipActions: number | null
  /** The clip whose name is being edited. */
  renaming: number | null
  clipReviewOpen: boolean
  splitMode: 'mark' | 'add'
  /** Picture guides on the preview. A view setting, kept between sessions but never in a project. */
  guide: Guide
  visibleHint: EditorStep | null
  /** The step the editor suggests next, shown on the top bar's step button. */
  nextStep: EditorStep
  timelineZoom: number
  timelineStart: number
  grabbingTimeline: boolean
  panning: boolean
  /** null follows the default for the open video. */
  showGaps: boolean | null
  /** The saved clip playing in the preview, and the clips still to play after it. */
  clipPreview: { id: number; remaining: number[] } | null
  dragRanges: Range[] | null
  snapAt: number | null
  playing: boolean
  muted: boolean
  previewVolume: number
}

function savedGuide(): Guide {
  try { const saved = localStorage.getItem(GUIDE_KEY); return GUIDES.find(item => item === saved) ?? 'off' } catch { return 'off' }
}

export const initialUi = (): UiState => ({
  notice: '', editStatus: '', panel: 'captions', momentsOpen: false, paletteOpen: false, shortcuts: false,
  contextMenu: null, toolbarMenu: null, clipActions: null, renaming: null, clipReviewOpen: false, splitMode: 'mark',
  guide: savedGuide(), visibleHint: null, nextStep: 'import', timelineZoom: 1, timelineStart: 0, grabbingTimeline: false, panning: false,
  showGaps: null, clipPreview: null, dragRanges: null, snapAt: null, playing: false, muted: false, previewVolume: 100,
})

export const ui = createStore<UiState>(initialUi)

/** Reads the screen state in a component; it redraws only when the selected value changes. */
export const useUi = <T,>(select: (state: UiState) => T) => useStore(ui, select)

/** A setter shaped like React's, so `setMuted(value => !value)` keeps working. */
function field<K extends keyof UiState>(key: K) {
  return (next: SetStateAction<UiState[K]>) => ui.setState(state => {
    const value = typeof next === 'function' ? (next as (current: UiState[K]) => UiState[K])(state[key]) : next
    return Object.is(value, state[key]) ? state : { [key]: value } as Partial<UiState>
  })
}

export const setNotice = field('notice')
export const setEditStatus = field('editStatus')
export const setMomentsOpen = field('momentsOpen')
export const setPaletteOpen = field('paletteOpen')
export const setShortcuts = field('shortcuts')
export const setContextMenu = field('contextMenu')
export const setToolbarMenu = field('toolbarMenu')
export const setClipActions = field('clipActions')
export const setClipPreview = field('clipPreview')
export const setRenaming = field('renaming')
export const setClipReviewOpen = field('clipReviewOpen')
export const setSplitMode = field('splitMode')
export const setVisibleHint = field('visibleHint')
export const setNextStep = field('nextStep')
export const setTimelineZoom = field('timelineZoom')
export const setTimelineStart = field('timelineStart')
export const setGrabbingTimeline = field('grabbingTimeline')
export const setPanning = field('panning')
export const setShowGaps = field('showGaps')
export const setDragRanges = field('dragRanges')
export const setSnapAt = field('snapAt')
export const setPlaying = field('playing')
export const setMuted = field('muted')
export const setPreviewVolume = field('previewVolume')

const setPanelState = field('panel')
/** Closing a panel (null) falls back to Captions, so one panel is always open. */
export const setPanel = (next: Panel | ((current: Panel) => Panel)) =>
  setPanelState(current => (typeof next === 'function' ? next(current) : next) ?? 'captions')

export const closeContextMenu = () => setContextMenu(null)
export const closeClipActions = () => setClipActions(null)
export const closeToolbarMenu = () => setToolbarMenu(null)

export const selectCaptionsOpen = (state: UiState) => state.panel === 'captions'
export const setCaptionsOpen = (open: boolean) =>
  setPanel(current => open ? 'captions' : current === 'captions' ? null : current)

export function setGuide(next: Guide) {
  ui.setState({ guide: next })
  try { localStorage.setItem(GUIDE_KEY, next) } catch { /* the guide still shows for this session */ }
}

// Timeline elements and the gesture in progress. These never redraw anything, so they stay outside the store.
export const timelineScroll: { current: HTMLDivElement | null } = { current: null }
export const timelineBody: { current: HTMLDivElement | null } = { current: null }
export const timelineTrack: { current: HTMLDivElement | null } = { current: null }
/** The scroll position the timeline set itself, so its scroll event isn't taken as the person panning. */
export const scrollEcho: { current: number | null } = { current: null }
/** The person panned the timeline away from the playhead, so it stops following playback. */
export const timelinePanned = { current: false }
export const timelineDrag: { current: { x: number; start: number; width: number; moved: boolean } | null } = { current: null }
export const trimDrag: { current: { range: Range; offset: number } | null } = { current: null }
export const clipEdgeDrag: { current: { clip: Clip; side: 'start' | 'end'; axisPointer: number; value: number; recorded: boolean } | null } = { current: null }
/** How far from the playhead the pointer grabbed it, so dragging doesn't make it jump. */
export const playheadOffset = { current: 0 }
export const frameDrag: { current: { x: number; y: number; travel: FramePosition; position: FramePosition } | null } = { current: null }
/** The clip whose name was clicked last, so a second click renames it. */
export const renameClick: { current: number | null } = { current: null }
