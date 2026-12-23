// A folder of videos open in Clips: how many it holds, whether Find Clips searches all of them, and
// where its list and results show on screen.
import type { SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'

export type FolderState = {
  /** How many videos the open folder holds. */
  folderCount: number
  /** Find Clips searches every video in the folder, not only the open one. */
  wholeFolder: boolean
  /** Where the folder's search results show, once that element is on screen. */
  folderResults: HTMLDivElement | null
  /** Where the folder's video list docks, once that element is on screen. */
  folderDock: HTMLDivElement | null
}

export const folderStore = createStore<FolderState>(() => ({
  folderCount: 0, wholeFolder: true, folderResults: null, folderDock: null,
}))

/** Reads the folder state in a component; it redraws only when the selected value changes. */
export const useFolder = <T,>(select: (state: FolderState) => T) => useStore(folderStore, select)

function field<K extends keyof FolderState>(key: K) {
  return (next: SetStateAction<FolderState[K]>) => folderStore.setState(state => {
    const value = typeof next === 'function' ? (next as (current: FolderState[K]) => FolderState[K])(state[key]) : next
    return Object.is(value, state[key]) ? state : { [key]: value } as Partial<FolderState>
  })
}

export const setFolderCount = field('folderCount')
export const setWholeFolder = field('wholeFolder')
export const setFolderResults = field('folderResults')
export const setFolderDock = field('folderDock')
