export type KainoCollection = 'music' | 'sfx'
// The bundled library is no longer shipped; keep the kind so older drafts
// still load and can be switched to a Kaino track or local file.
export type MusicTrack = { kind: 'library'; id: string }
  | { kind: 'kaino'; id: string; name: string; collection?: KainoCollection }
  | { kind: 'file'; path: string; name: string }
export const kainoKey = (id: string, collection: KainoCollection = 'music') =>
  `kaino:${collection === 'sfx' ? 'sfx:' : ''}${id}`

/** Stable identity for a music track, independent of volume/fade/start. */
export function musicTrackKey(track: MusicTrack): string {
  if (track.kind === 'file') return `file:${track.path}`
  if (track.kind === 'kaino') return kainoKey(track.id, track.collection)
  return `library:${track.id}`
}

/** localStorage key under which a track's persisted mix settings are stored. */
export const mixStorageKey = (track: MusicTrack): string => 'minividcut:music-mix:' + musicTrackKey(track)

// `start` is seconds into the track; `fade` softens the clip's first and last
// moments. Both are optional so drafts saved before they existed still load.
export type Music = { track: MusicTrack; volume: number; start?: number; fade?: boolean }
export const DEFAULT_MUSIC_VOLUME = 15
export const DEFAULT_FADE_SECONDS = 0.8

export function effectiveMusic(project: Music | null, clip?: Music | null): Music | null {
  return clip === undefined ? project : clip
}

/** What undo or redo puts back. Volume, start and fade are not history steps, so they stay while the track does. */
export function restoreMusic(current: Music | null, saved: Music | null): Music | null {
  return current && saved && musicTrackKey(current.track) === musicTrackKey(saved.track) ? current : saved
}

export const MAX_MUSIC_START = 3600

/** A typed "start at" offset made safe: blank, negative and non-numbers mean none, and a huge one is capped. */
export function normalizeMusicStart(value: number): { start: number | undefined; capped: boolean } {
  if (!Number.isFinite(value) || value <= 0) return { start: undefined, capped: false }
  return value > MAX_MUSIC_START ? { start: MAX_MUSIC_START, capped: true } : { start: value, capped: false }
}

export function musicPosition(time: number, start: number, duration: number, offset = 0): number {
  const within = Math.max(0, time - start)
  const from = Math.max(0, offset)
  return Number.isFinite(duration) && duration > 0 ? (within + from) % duration : 0
}

/** Gain envelope for the clip's fade-in and fade-out, shared by both previews. */
export function musicGain(time: number, start: number, end: number, fade = false): number {
  if (!fade) return 1
  const length = end - start
  if (!(length > 0)) return 1
  const seconds = Math.min(DEFAULT_FADE_SECONDS, length / 3)
  // Linear ramps match ffmpeg's afade curve in the export exactly, so the
  // preview sounds like the file that will be written.
  return Math.max(0, Math.min(1, (time - start) / seconds, (end - time) / seconds))
}
