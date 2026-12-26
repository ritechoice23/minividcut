// Keyboard shortcuts shared by the Clips and Edits tabs: reading a key press, naming it, remapping it
// and refusing clashes. Each tab owns its own list of actions and passes it in, so a key can mean
// different things in different tabs but never two things in one.

/** What the remapping needs to know about an action. Edits actions and Clips actions both fit. */
export type KeyAction = { id: string; label: string; group: string; keys?: readonly string[] }

/** Custom bindings: action id to the keys that now run it. A missing id keeps the action's defaults. */
export type KeyMap = Record<string, readonly string[]>

/** What the main shortcut key is called here. Both Ctrl and Command work on a Mac, where people look for Command. */
export const MOD = typeof navigator !== 'undefined' && /Macintosh/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

type KeyEvent = { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

/** The canonical key string for a keyboard event, such as "s", "ctrl+d" or "ctrl+shift+z". */
export function keyOf(event: KeyEvent): string {
  const key = event.key.toLowerCase()
  if (['control', 'shift', 'alt', 'meta'].includes(key)) return ''
  const parts: string[] = []
  if (event.ctrlKey || event.metaKey) parts.push('ctrl')
  if (event.altKey) parts.push('alt')
  if (event.shiftKey && key.length > 1) parts.push('shift')
  else if (event.shiftKey && /[a-z]/.test(key)) parts.push('shift')
  parts.push(key === ' ' ? 'space' : key)
  return parts.join('+')
}

const KEY_LABELS: Readonly<Record<string, string>> = { arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', pageup: 'Page Up', pagedown: 'Page Down' }

export function keysLabel(keys: readonly string[] | undefined): string {
  if (!keys?.length) return ''
  return keys[0].split('+').map(part => part === 'ctrl' ? MOD : KEY_LABELS[part] ?? (part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1))).join(' ')
}

/** The keys an action answers to now: the person's own, or its defaults. */
export const keysFor = (actions: readonly KeyAction[], id: string, custom: KeyMap): readonly string[] => custom[id] ?? actions.find(action => action.id === id)?.keys ?? []

/** The action a key press runs, honouring a person's own bindings over the defaults. */
export function actionForKey<T extends KeyAction>(actions: readonly T[], key: string, custom: KeyMap = {}): T | undefined {
  if (!key) return undefined
  return actions.find(action => keysFor(actions, action.id, custom).includes(key))
}

/** A key typed into a text box would also type a letter, so it only counts as a shortcut when held with Ctrl or Alt. */
export const needsFreeTyping = (key: string) => !/^(?:.*\+)?(?:ctrl|alt)\+/.test(key)

/** Keys that stay with the editor and cannot be given to an action: undo, redo, copy and paste, select all, save. */
export const RESERVED_KEYS: readonly string[] = ['ctrl+z', 'ctrl+y', 'ctrl+shift+z', 'ctrl+c', 'ctrl+v', 'ctrl+x', 'ctrl+a', 'ctrl+s', 'escape']

type Custom = Record<string, string[]>
const copy = (custom: KeyMap): Custom => Object.fromEntries(Object.entries(custom).map(([id, keys]) => [id, [...keys]]))

export type Binding = { ok: true; custom: Custom } | { ok: false; reason: string }

/**
 * Gives `key` to an action. Refuses a key that belongs to the editor or to another action, saying which.
 * `fixed` names keys a tab handles itself, such as Space for play, which no action may take.
 */
export function bindKey(actions: readonly KeyAction[], custom: KeyMap, id: string, key: string, fixed: readonly string[] = []): Binding {
  if (!key) return { ok: false, reason: 'That key cannot be used on its own.' }
  if (RESERVED_KEYS.includes(key)) return { ok: false, reason: 'That key is kept for undo, copy, paste and saving.' }
  if (fixed.includes(key)) return { ok: false, reason: 'That key is kept for something that cannot be changed here.' }
  const taken = actions.find(action => action.id !== id && keysFor(actions, action.id, custom).includes(key))
  if (taken) return { ok: false, reason: `That key already runs “${taken.label}”. Change that one first.` }
  const current = keysFor(actions, id, custom)
  if (current.includes(key)) return { ok: true, custom: { ...copy(custom), [id]: [...current] } }
  return { ok: true, custom: { ...copy(custom), [id]: [...current, key].slice(-3) } }
}

export const unbindKey = (actions: readonly KeyAction[], custom: KeyMap, id: string, key: string): Custom => ({ ...copy(custom), [id]: keysFor(actions, id, custom).filter(entry => entry !== key) })

/** Back to the built-in keys for one action. */
export function resetKeys(custom: KeyMap, id: string): Custom {
  const { [id]: _removed, ...rest } = copy(custom)
  return rest
}

const KEY_NAME = /^(?:(?:ctrl|alt|shift)\+){0,3}(?:[a-z0-9`\-=\[\]\\;',./]|f\d{1,2}|space|enter|tab|delete|backspace|home|end|pageup|pagedown|arrow(?:up|down|left|right))$/

/** Reads saved bindings. Anything that is not a plain key name, or an id that is not an action id, is dropped. */
export function parseKeyMap(value: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  for (const [id, keys] of Object.entries(value).slice(0, 200)) {
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(id) || !Array.isArray(keys)) continue
    out[id] = [...new Set(keys.filter((key): key is string => typeof key === 'string' && KEY_NAME.test(key)))].slice(0, 3)
  }
  return out
}
