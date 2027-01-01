// The "Add destination" form lives outside the Live tab so leaving the tab does not throw
// away what was typed. It is kept in memory only: the stream key is a secret and is never
// written to storage. It is cleared when the destination is added and when the person cancels.

import type { LivePrivacy } from './types'

export type LiveDraft = { open: boolean; url: string; key: string; wrong: string | null }

/** The form for connected YouTube channels. `editing` is the destination being changed, or null for a new one. */
export type ChannelDraft = {
  place: 'youtube' | 'link'; editing: string | null; channels: string[]
  title: string; description: string; privacy: LivePrivacy; madeForKids: boolean
}

function store<T extends object>(empty: T) {
  let draft = empty
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach(listener => listener())
  return {
    get: (): T => draft,
    set(change: Partial<T>) { draft = { ...draft, ...change }; tell() },
    /** Closes the form and forgets everything typed, key included. */
    clear() { draft = empty; tell() },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export const liveDraft = store<LiveDraft>({ open: false, url: '', key: '', wrong: null })
export const channelDraft = store<ChannelDraft>({
  place: 'youtube', editing: null, channels: [], title: '', description: '', privacy: 'public', madeForKids: false,
})
