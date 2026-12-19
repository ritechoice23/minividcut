import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { Session } from './types'
import type { ShareableWindow } from './windows'

export const windowsMode = {
  list: () => invoke<ShareableWindow[]>('recording_windows'),
  add: (keys: string[]) => invoke<Session>('recording_add_windows', { keys }),
}

/** The ticked window now in front, or null when the one in front was not ticked. */
export const onFocus = (run: (source: string | null) => void) =>
  listen<{ source: string | null }>('recording-focus', event => run(event.payload.source))
