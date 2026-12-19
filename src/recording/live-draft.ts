// The "Add destination" form lives outside the Live tab so leaving the tab does not throw
// away what was typed. It is kept in memory only: the stream key is a secret and is never
// written to storage. It is cleared when the destination is added and when the person cancels.

export type LiveDraft = { open: boolean; url: string; key: string; wrong: string | null }

const empty: LiveDraft = { open: false, url: '', key: '', wrong: null }
let draft: LiveDraft = empty
const listeners = new Set<() => void>()

export const liveDraft = {
  get: (): LiveDraft => draft,
  set(change: Partial<LiveDraft>) {
    draft = { ...draft, ...change }
    listeners.forEach(listener => listener())
  },
  /** Closes the form and forgets everything typed, key included. */
  clear() {
    draft = empty
    listeners.forEach(listener => listener())
  },
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
}
