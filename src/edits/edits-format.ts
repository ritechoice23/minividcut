import type { MediaKind } from '../edit-doc.ts'

export const VIDEO_TYPES = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mts', 'm2ts', 'wmv', 'mpg', 'mpeg', 'ts', '3gp']
export const SOUND_TYPES = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus']
export const PICTURE_TYPES = ['png', 'jpg', 'jpeg', 'webp']
/** Every file kind an edit can take in, for the file picker. */
export const MEDIA_TYPES = [...VIDEO_TYPES, ...SOUND_TYPES, ...PICTURE_TYPES]

/** Whole minutes and seconds, as the review and the inspector show a time. */
export const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** The transport's own clock: minutes, seconds and hundredths, as the design reads. */
export const preciseClock = (seconds: number) => {
  const safe = Math.max(0, seconds)
  const minutes = Math.floor(safe / 60)
  const rest = safe - minutes * 60
  return `${String(minutes).padStart(2, '0')}:${rest < 10 ? '0' : ''}${rest.toFixed(2)}`
}

/** What to tell the person about a failure, whatever was thrown. */
export const message = (error: unknown) => typeof error === 'string' ? error : error instanceof Error ? error.message : 'Something went wrong.'

/** The kind of media a file is, from its extension, or null when an edit cannot use it. */
export const mediaKindOf = (path: string): MediaKind | null => {
  const extension = path.split('.').pop()?.toLowerCase() ?? ''
  return VIDEO_TYPES.includes(extension) ? 'video' : SOUND_TYPES.includes(extension) ? 'audio' : PICTURE_TYPES.includes(extension) ? 'image' : null
}

/** The file name at the end of a Windows or POSIX path. */
export const fileName = (path: string) => path.split(/[\\/]/).pop()
