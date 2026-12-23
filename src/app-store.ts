// Settings and navigation the whole window shares: the person's preferences, the format new work
// starts in, which tab shows and whether Settings is open. Home, Clips, Edits and Record all read it.
import type { SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { readPreferences, writePreferences, type Format, type Preferences, type Quality } from './preferences.ts'
import type { Section } from './Settings.tsx'
import type { AppTab } from './workspace.ts'

export type AppState = {
  preferences: Preferences
  /** The shape and quality Clips uses until changed; they start from the person's defaults. */
  draftFormat: Format
  draftQuality: Quality
  appTab: AppTab
  settingsOpen: boolean
  /** The Settings page to open on, when something asks for one. */
  settingsSection: Section | undefined
  /** Record is capturing, so leaving it needs care. */
  recordingNow: boolean
}

function storage(): Storage | undefined {
  try { return localStorage } catch { return undefined }
}

export const initialApp = (): AppState => {
  const saved = storage()
  const preferences = readPreferences(saved ?? { getItem: () => null })
  return {
    preferences, draftFormat: preferences.defaultFormat, draftQuality: preferences.defaultQuality,
    appTab: 'projects', settingsOpen: false, settingsSection: undefined, recordingNow: false,
  }
}

export const app = createStore<AppState>(initialApp)

/** Reads app state in a component; it redraws only when the selected value changes. */
export const useApp = <T,>(select: (state: AppState) => T) => useStore(app, select)

/** A setter shaped like React's, so `setAppTab(tab => ...)` keeps working. */
function field<K extends keyof AppState>(key: K) {
  return (next: SetStateAction<AppState[K]>) => app.setState(state => {
    const value = typeof next === 'function' ? (next as (current: AppState[K]) => AppState[K])(state[key]) : next
    return Object.is(value, state[key]) ? state : { [key]: value } as Partial<AppState>
  })
}

export const setFormat = field('draftFormat')
export const setQuality = field('draftQuality')
export const setAppTab = field('appTab')
export const setSettingsOpen = field('settingsOpen')
export const setSettingsSection = field('settingsSection')
export const setRecordingNow = field('recordingNow')

/** Changes the preferences and saves them for next time. */
export function setPreferences(next: Preferences) {
  app.setState({ preferences: next })
  const saved = storage()
  if (saved) writePreferences(saved, next)
}
