import { convertFileSrc, isTauri } from '@tauri-apps/api/core'

/** The address a player loads a file from. Outside the desktop app there is no file access, so a plain path is used. */
export function mediaUrl(path: string) {
  try { return isTauri() ? convertFileSrc(path) : path } catch { return path }
}

/** Dragging a file from the media list onto the timeline carries its id under this type. */
export const MEDIA_DRAG = 'application/x-minividcut-media'
