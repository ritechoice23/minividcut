// What Clips has heard in the open video and the speech jobs working on it: listening for the
// transcript, finding speakers and writing clip titles.
import type { SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { ListenJob } from './listen.ts'
import type { MomentCache } from './moment-search.ts'
import type { Moment } from '../moments.ts'

export const AUTO_TITLES_KEY = 'minividcut.auto-titles'

export type SpeechState = {
  /** Bumped whenever the heard transcript changes, so what shows it redraws. */
  transcriptRevision: number
  /** The clip being listened to for the transcript, or -1 for the whole video. */
  listening: number | null
  listeningCanceling: boolean
  speakerProgress: { percent: number; canceling: boolean } | null
  /** New clips get titles written for them. Kept between sessions. */
  autoTitles: boolean
  titleProgress: string
  titleError: string
  /** A clip whose title was asked for, remembered with the video it was asked for. */
  requestedTitle: { id: number; sourceRevision: number } | null
}

function savedAutoTitles() {
  try { return localStorage.getItem(AUTO_TITLES_KEY) === 'on' } catch { return false }
}

export const initialSpeech = (): SpeechState => ({
  transcriptRevision: 0, listening: null, listeningCanceling: false, speakerProgress: null,
  autoTitles: savedAutoTitles(), titleProgress: '', titleError: '', requestedTitle: null,
})

export const speech = createStore<SpeechState>(initialSpeech)

/** Reads speech state in a component; it redraws only when the selected value changes. */
export const useSpeech = <T,>(select: (state: SpeechState) => T) => useStore(speech, select)

/** A setter shaped like React's, so `setTranscriptRevision(value => value + 1)` keeps working. */
function field<K extends keyof SpeechState>(key: K) {
  return (next: SetStateAction<SpeechState[K]>) => speech.setState(state => {
    const value = typeof next === 'function' ? (next as (current: SpeechState[K]) => SpeechState[K])(state[key]) : next
    return Object.is(value, state[key]) ? state : { [key]: value } as Partial<SpeechState>
  })
}

export const setTranscriptRevision = field('transcriptRevision')
export const setListening = field('listening')
export const setListeningCanceling = field('listeningCanceling')
export const setSpeakerProgress = field('speakerProgress')
export const setAutoTitles = field('autoTitles')
export const setTitleProgress = field('titleProgress')
export const setTitleError = field('titleError')
export const setRequestedTitle = field('requestedTitle')

// Read only by handlers and searches, never drawn directly, so they stay outside React like refs.
/**
 * What has been heard and decided for the open video, kept for the next search, the Words lane,
 * captions and autosave. Its revision is the video it belongs to; `transcriptRevision` above
 * tells the screen when its batches change.
 */
export const momentCache: { current: MomentCache } = { current: { revision: 0, batches: [], matches: new Map() } }
export const listenJob: { current: ListenJob | null } = { current: null }
export const speakerJob: { current: { id: string; ready: boolean; canceled: boolean } | null } = { current: null }
/** Set while titles are being written. */
export const titleJob = { current: false }
/** Clips already given a title, and those whose description was already asked for, by content. */
export const titledClips = { current: new Set<string>() }
export const describedClips = { current: new Set<string>() }
/** The found moment playing in the viewer, so playback stops at its end. */
export const playingMoment: { current: Moment | null } = { current: null }
