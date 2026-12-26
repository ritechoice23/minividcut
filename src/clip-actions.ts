// The keyboard actions of the Clips tab. Each has default keys a person can change in Settings.
// What an action does lives in the tab; this list is what the key handler, the shortcut help, the
// command palette and the Settings remap screen all read, so they cannot disagree about the keys.

import { MOD, keyOf, type KeyAction, type KeyMap } from './shared/keys.ts'

/** What an action needs before its key does anything: nothing, a loaded video, or a loaded video that is ready to edit. */
export type ClipKeyAction = KeyAction & { needs: 'none' | 'source' | 'ready' }

export const CLIP_ACTIONS: readonly ClipKeyAction[] = [
  { id: 'open', label: 'Open video', group: 'Video', keys: ['ctrl+o'], needs: 'none' },
  { id: 'export', label: 'Export', group: 'Video', keys: ['ctrl+e'], needs: 'source' },
  { id: 'seek-back', label: 'Seek back 1 second', group: 'Video', keys: ['arrowleft'], needs: 'ready' },
  { id: 'seek-forward', label: 'Seek forward 1 second', group: 'Video', keys: ['arrowright'], needs: 'ready' },
  { id: 'seek-back-5', label: 'Seek back 5 seconds', group: 'Video', keys: ['shift+arrowleft'], needs: 'ready' },
  { id: 'seek-forward-5', label: 'Seek forward 5 seconds', group: 'Video', keys: ['shift+arrowright'], needs: 'ready' },
  { id: 'go-start', label: 'Go to the start', group: 'Video', keys: ['home'], needs: 'ready' },
  { id: 'go-end', label: 'Go to the end', group: 'Video', keys: ['end'], needs: 'ready' },
  { id: 'frame-back', label: 'Back one frame', group: 'Video', keys: [','], needs: 'ready' },
  { id: 'frame-forward', label: 'Forward one frame', group: 'Video', keys: ['.'], needs: 'ready' },
  { id: 'cut-back', label: 'Previous clip edge', group: 'Video', keys: ['arrowup'], needs: 'ready' },
  { id: 'cut-forward', label: 'Next clip edge', group: 'Video', keys: ['arrowdown'], needs: 'ready' },
  { id: 'marker-back', label: 'Previous marker', group: 'Markers', keys: ['pageup'], needs: 'ready' },
  { id: 'marker-forward', label: 'Next marker', group: 'Markers', keys: ['pagedown'], needs: 'ready' },
  { id: 'find', label: 'Find clips with AI', group: 'Find', keys: ['/'], needs: 'source' },
  { id: 'mark-in', label: 'Mark In', group: 'Edit', keys: ['i'], needs: 'ready' },
  { id: 'mark-out', label: 'Mark Out', group: 'Edit', keys: ['o'], needs: 'ready' },
  { id: 'add-clip', label: 'Add clip', group: 'Edit', keys: ['enter'], needs: 'ready' },
  { id: 'add-marker', label: 'Add marker', group: 'Markers', keys: ['m'], needs: 'ready' },
  { id: 'zoom-in', label: 'Zoom in', group: 'Timeline', keys: ['ctrl+='], needs: 'ready' },
  { id: 'zoom-out', label: 'Zoom out', group: 'Timeline', keys: ['ctrl+-'], needs: 'ready' },
  { id: 'zoom-fit', label: 'Fit timeline', group: 'Timeline', keys: ['ctrl+0'], needs: 'ready' },
]

/** Keys the tab handles itself. No action may take them. */
export const CLIP_FIXED_KEYS: readonly string[] = ['space', 'escape', 'ctrl+k', 'ctrl+z', 'ctrl+y', 'ctrl+shift+z', 'alt+arrowup', 'alt+arrowdown', 'f2']

/** Shortcuts that cannot be changed, for the help list. */
export const CLIP_FIXED_SHORTCUTS: readonly (readonly [string, string])[] = [
  ['All actions', `${MOD} K`],
  ['Play / pause', 'Space'],
  ['Rename clip', 'F2'],
  ['Move clip up / down', 'Alt ↑ / ↓'],
  ['Undo', `${MOD} Z`],
  ['Redo', `${MOD} Shift Z`],
  ['Pan timeline', 'Shift + scroll'],
  ['Zoom with the wheel', `${MOD} + scroll`],
  ['Close panel', 'Esc'],
]

type KeyEventLike = { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

/**
 * The key for a press, read the way Clips always has: the plus and minus keys and the number pad
 * zoom the same as = and -, so one binding covers them.
 */
export function clipKeyOf(event: KeyEventLike): string {
  const key = event.code === 'NumpadAdd' || event.key === '+' ? '='
    : event.code === 'NumpadSubtract' || event.key === '_' ? '-'
    : event.code === 'Numpad0' ? '0'
    : event.key
  // Named fields, not a spread: a browser's key event keeps Ctrl, Shift and the rest on its prototype.
  return keyOf({ key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey })
}

/** "I", "Ctrl E" or "Ctrl + / Ctrl =": the keys an action answers to, for menus and help. */
export const clipKeyLabel = (id: string, custom: KeyMap): string => {
  const keys = custom[id] ?? CLIP_ACTIONS.find(action => action.id === id)?.keys ?? []
  return keys.map(key => keyLabel(key)).join(' / ')
}

const keyLabel = (key: string) => key.split('+').map(part => part === 'ctrl' ? MOD : /^(arrow|page)/.test(part) ? ({ arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', pageup: 'Page Up', pagedown: 'Page Down' } as Record<string, string>)[part] : part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)).join(' ')
