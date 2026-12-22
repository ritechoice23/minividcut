import { useCapture } from './recording/capabilities'
import { CLIP_ACTIONS, CLIP_FIXED_SHORTCUTS, clipKeyLabel } from './clip-actions'
import type { KeyMap } from './shared/keys'

// Keyboard shortcuts, listed in the shortcuts dialog and on the Settings page.

/** The Record shortcuts that apply on this computer. */
export function useRecordShortcuts(): readonly (readonly [string, string])[] {
  const capture = useCapture()
  return capture?.globalKeys ? [
    ['Recording: mark a moment', 'M / Ctrl Shift F10'],
    ['Recording: stop and save', 'Ctrl Shift F9'],
  ] as const : capture?.phone || capture?.camera || capture?.screen ? [['Recording: mark a moment', 'M']] as const : []
}

/** Shortcuts that cannot be changed: the fixed Clips keys and the Record keys. */
export function useFixedShortcuts(): readonly (readonly [string, string])[] {
  return [...CLIP_FIXED_SHORTCUTS, ...useRecordShortcuts()]
}

/** Every shortcut, with the person's own Clips keys in place of the defaults. */
export function useShortcuts(clipKeys: KeyMap = {}): readonly (readonly [string, string])[] {
  const actions = CLIP_ACTIONS.map(action => [action.label, clipKeyLabel(action.id, clipKeys) || 'No key'] as const)
  return [...actions, ...useFixedShortcuts()]
}
