import { ACTIONS, type KeyMap } from './edit-actions.ts'
import { bindKey as bind, keysFor as keysOf, resetKeys, unbindKey as unbind, RESERVED_KEYS, type Binding } from './shared/keys.ts'

export { resetKeys, RESERVED_KEYS, type Binding }

/** The keys an action answers to now: the person's own, or the defaults. */
export const keysFor = (id: string, custom: KeyMap): readonly string[] => keysOf(ACTIONS, id, custom)

/** Gives `key` to an action. Refuses a key that belongs to the editor or to another action, saying which. */
export const bindKey = (custom: KeyMap, id: string, key: string): Binding => bind(ACTIONS, custom, id, key)

export const unbindKey = (custom: KeyMap, id: string, key: string) => unbind(ACTIONS, custom, id, key)
