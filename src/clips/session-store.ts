// The video open in Clips: what it is, how it is shown, and whether it is still loading.
// The Clips hooks and components read it here instead of being handed it by App.
import type { SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { VideoInfo } from '../clip-draft'
import type { VoiceSource } from '../recording/StudioVoice'
import type { LinkProgress } from './editor-shared'

export type PreviewMode = 'direct' | 'preparing' | 'proxy' | 'unavailable'

export type SessionState = {
  source: VideoInfo | null
  /** The recording Studio Voice is cleaning up, when it is open. */
  voiceSource: VoiceSource | null
  /** What the player shows: the source itself or a preview copy of it. */
  previewPath: string
  preview: PreviewMode
  loading: boolean
  /** A video still downloading from a link. */
  linkProgress: LinkProgress | null
  /** A linked video's full download, ready to swap in for the part being edited. */
  pendingLinkSource: { path: string; first: string } | null
  /** A file is being dragged over the window. */
  dragging: boolean
  sourceHasNoAudio: boolean
  projectName: string
  /** The player's picture shape (width / height), or 0 before it is known. */
  previewAspect: number
}

export const emptySession = (): SessionState => ({
  source: null, voiceSource: null, previewPath: '', preview: 'direct', loading: false, linkProgress: null, pendingLinkSource: null,
  dragging: false, sourceHasNoAudio: false, projectName: '', previewAspect: 0,
})

export const session = createStore<SessionState>(emptySession)

/** Reads the session in a component; it redraws only when the selected value changes. */
export const useSession = <T,>(select: (state: SessionState) => T) => useStore(session, select)

/** A setter shaped like React's, so `setLoading(value => ...)` keeps working. */
function field<K extends keyof SessionState>(key: K) {
  return (next: SetStateAction<SessionState[K]>) => session.setState(state => {
    const value = typeof next === 'function' ? (next as (current: SessionState[K]) => SessionState[K])(state[key]) : next
    return Object.is(value, state[key]) ? state : { [key]: value } as Partial<SessionState>
  })
}

export const setSource = field('source')
export const setVoiceSource = field('voiceSource')
export const setPreviewPath = field('previewPath')
export const setPreview = field('preview')
export const setLoading = field('loading')
export const setLinkProgress = field('linkProgress')
export const setPendingLinkSource = field('pendingLinkSource')
export const setDragging = field('dragging')
export const setSourceHasNoAudio = field('sourceHasNoAudio')
export const setProjectName = field('projectName')
export const setPreviewAspect = field('previewAspect')

export const selectDuration = (state: SessionState) => state.source?.duration ?? 0
export const selectHasSource = (state: SessionState) => Boolean(state.source)
/** The video's file name without its extension, used to name exports and titles. */
export const selectBaseName = (state: SessionState) => state.source ? state.source.name.replace(/\.[^.]+$/, '') : ''
/** How much of a linked video has downloaded, as a whole percent short of 100, while its size is known. */
export const selectLinkPercent = (state: SessionState) => {
  const progress = state.linkProgress
  return progress?.total ? Math.min(99, Math.floor(progress.received / progress.total * 100)) : undefined
}
/** How much of the timeline to draw: a video still downloading shows its full expected length. */
export const selectSourceSpan = (state: SessionState) => {
  const duration = selectDuration(state)
  return state.source?.partial ? Math.max(duration, state.linkProgress?.duration ?? 0) : duration
}

// Read only by handlers, never drawn, so they stay outside React like refs.
/** Counts opened videos; work started for an older one checks it and stops. */
export const sourceRequest = { current: 0 }
/** Play again once a linked video swaps to its full download, if it was playing before. */
export const resumeAfterSourceSwap = { current: false }
/** The linked video being edited: the first part opened and the file shown now. */
export const linkSource: { current: { first: string; current: string } | null } = { current: null }
/** A link is downloading, so opening another video waits or asks first. */
export const linkImportActive = { current: false }
/** Set while a video or project is being opened. */
export const importLock = { current: false }
/** Set while a file dialog is open, so a second one does not open. */
export const fileDialog = { current: false }
/** The next clip id. */
export const nextId = { current: 1 }
/** The player in the Clips preview. */
export const videoElement: { current: HTMLVideoElement | null } = { current: null }
/** The project file open now, if any. */
export const activeProjectId: { current: string | null } = { current: null }
/** Where playback stops by itself, when playing one clip or range. */
export const playUntil: { current: number | null } = { current: null }
/** Time updates before this moment are ignored, while the video swaps to a new file. */
export const ignoreTimeUpdateUntil = { current: 0 }
