// Lets the app-wide command palette run editor actions without owning the editor's state. The
// open editor registers itself here; the palette reads what it offers.

import { useSyncExternalStore } from 'react'
import type { ActionContext, Args } from './edit-actions.ts'

export type EditHost = {
  /** The context actions are checked against right now. */
  context: () => ActionContext
  /** Runs an action, asking for any missing required value. Returns whether it changed the edit. */
  run: (id: string, args?: Args) => boolean
  /** The person's own key bindings, over the defaults. */
  keymap: Record<string, readonly string[]>
}

let host: EditHost | null = null
let version = 0
const listeners = new Set<() => void>()

export function setEditHost(next: EditHost | null) {
  if (host === next) return
  host = next
  version++
  for (const listener of listeners) listener()
}

export const getEditHost = () => host

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useEditHost(): EditHost | null {
  useSyncExternalStore(subscribe, () => version)
  return host
}
