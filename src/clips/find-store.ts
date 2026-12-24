// Find Clips: what the search asks for, whether it runs, its progress and the moments it found.
// They outlive the Find Clips panel, so a search keeps running when it closes.
import { invoke } from '@tauri-apps/api/core'
import type { SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { Range } from '../clip.ts'
import { momentStatusText, type Moment, type MomentSearchStatus } from '../moments.ts'
import type { FindTab } from './FindPanel.tsx'
import type { MomentJob } from './moment-search.ts'
import { useClipDocument } from './document-store.ts'
import { cancelSpeech } from './speech-queue.ts'

/** A search the assistant runs over every video in a folder. */
export type FolderSearch = { request: string; limit: number; total: number }

export type FindState = {
  findTab: FindTab
  momentQuery: string
  momentLength: number
  momentCount: number
  moments: Moment[]
  /** The found moments ticked to become clips, by key. */
  momentPicks: Set<string>
  momentStatus: MomentSearchStatus
  momentRunning: boolean
  momentProgress: number | null
  momentStopping: boolean
  folderSearch: FolderSearch | null
}

export const initialFind = (): FindState => ({
  findTab: 'find', momentQuery: '', momentLength: 30, momentCount: 5, moments: [], momentPicks: new Set(),
  momentStatus: '', momentRunning: false, momentProgress: null, momentStopping: false, folderSearch: null,
})

export const findStore = createStore<FindState>(initialFind)

/** Reads Find Clips in a component; it redraws only when the selected value changes. */
export const useFind = <T,>(select: (state: FindState) => T) => useStore(findStore, select)

/** A setter shaped like React's, so `setMoments(current => ...)` keeps working. */
function field<K extends keyof FindState>(key: K) {
  return (next: SetStateAction<FindState[K]>) => findStore.setState(state => {
    const value = typeof next === 'function' ? (next as (current: FindState[K]) => FindState[K])(state[key]) : next
    return Object.is(value, state[key]) ? state : { [key]: value } as Partial<FindState>
  })
}

export const setFindTab = field('findTab')
export const setMomentQuery = field('momentQuery')
export const setMomentLength = field('momentLength')
export const setMomentCount = field('momentCount')
export const setMoments = field('moments')
export const setMomentPicks = field('momentPicks')
export const setMomentStatus = field('momentStatus')
export const setMomentRunning = field('momentRunning')
export const setMomentProgress = field('momentProgress')
export const setMomentStopping = field('momentStopping')
export const setFolderSearch = field('folderSearch')

/** Names a moment or clip by where it starts and ends, so a found moment matches the clip made from it. */
export const momentKey = (moment: Range) => `${moment.start}:${moment.end}`

/** What Find Clips says about the search, such as how many moments it found. */
export function useMomentMessage() {
  const status = useFind(state => state.momentStatus)
  const found = useFind(state => state.moments.length)
  return momentStatusText(status, found)
}

/** How many ticked moments are not clips yet. */
export function usePickedCount() {
  const picks = useFind(state => state.momentPicks)
  const clips = useClipDocument(state => state.clips)
  return [...picks].filter(key => !clips.some(clip => momentKey(clip) === key)).length
}

/** The search running now. */
export const momentJob: { current: MomentJob | null } = { current: null }
/** The Find Clips request box, focused when the panel opens. */
export const askInput: { current: HTMLTextAreaElement | null } = { current: null }

/** Stops the running search: its speech request, its assistant request and any step waiting its turn. */
export function stopMomentSearch() {
  const job = momentJob.current
  if (!job || job.canceled) return
  job.canceled = true
  setMomentStopping(true)
  setMomentStatus('Stopping clip search…')
  if (job.transcribing) cancelSpeech('moments')
  if (job.agent) void invoke('cancel_agent_job').catch(() => {})
  // Wake any step still waiting in line for the speech engine.
  job.stop()
}
