import { ACTIONS, type KeyMap } from './edit-actions.ts'

/** The keys an action answers to now: the person's own, or the defaults. */
export const keysFor = (id: string, custom: KeyMap): readonly string[] => custom[id] ?? ACTIONS.find(action => action.id === id)?.keys ?? []

/** Keys that stay with the editor and cannot be given to an action: undo, redo, copy and paste, select all, save. */
export const RESERVED_KEYS: readonly string[] = ['ctrl+z', 'ctrl+y', 'ctrl+shift+z', 'ctrl+c', 'ctrl+v', 'ctrl+x', 'ctrl+a', 'ctrl+s', 'escape']

type Custom = Record<string, string[]>
const copy = (custom: KeyMap): Custom => Object.fromEntries(Object.entries(custom).map(([id, keys]) => [id, [...keys]]))

export type Binding = { ok: true; custom: Custom } | { ok: false; reason: string }

/** Gives `key` to an action. Refuses a key that belongs to the editor or to another action, saying which. */
export function bindKey(custom: KeyMap, id: string, key: string): Binding {
  if (!key) return { ok: false, reason: 'That key cannot be used on its own.' }
  if (RESERVED_KEYS.includes(key)) return { ok: false, reason: 'That key is kept for undo, copy, paste and saving.' }
  const taken = ACTIONS.find(action => action.id !== id && keysFor(action.id, custom).includes(key))
  if (taken) return { ok: false, reason: `That key already runs “${taken.label}”. Change that one first.` }
  const current = keysFor(id, custom)
  if (current.includes(key)) return { ok: true, custom: { ...copy(custom), [id]: [...current] } }
  return { ok: true, custom: { ...copy(custom), [id]: [...current, key].slice(-3) } }
}

export const unbindKey = (custom: KeyMap, id: string, key: string): Custom => ({ ...copy(custom), [id]: keysFor(id, custom).filter(entry => entry !== key) })

/** Back to the built-in keys for one action. */
export function resetKeys(custom: KeyMap, id: string): Custom {
  const { [id]: _removed, ...rest } = copy(custom)
  return rest
}
