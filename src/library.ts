// Libraries: a whole folder of videos that MiniVidCut gives permanent IDs to.
// The small list lives in localStorage; each library's full index is kept on
// disk by the app, like projects.

import type { Shot } from './folder-shots'

export type TranscriptState = 'done' | 'nospeech' | 'failed'

export type LibraryVideo = {
  /** Permanent ID. Everything saved about the video is filed under it. */
  uuid: string
  /** Path from the library folder, with forward slashes. Updated on rescan. */
  relPath: string
  originalName: string
  bytes: number
  modified: number
  duration: number
  width: number
  height: number
  /** Set once the video has been listened to. Missing means not yet. */
  transcript?: TranscriptState
  /** Shots the AI picked that the video's project has not received yet. */
  shots?: Shot[]
}

export type RenamePair = { from: string; to: string }

export type Library = {
  id: string
  name: string
  root: string
  /** "renamed" puts the ID in each file name; "indexed" leaves the files alone. */
  mode: 'renamed' | 'indexed'
  createdAt: number
  updatedAt: number
  videos: LibraryVideo[]
  /** Every rename made, oldest first, so they can be undone. */
  renameLog: RenamePair[]
}

export type LibraryMeta = {
  id: string
  name: string
  root: string
  videos: number
  duration: number
  updatedAt: number
}

/** What the folder scan reports for each video file. */
export type ScannedVideo = {
  relPath: string
  name: string
  bytes: number
  modified: number
  duration: number
  width: number
  height: number
}

export type ScanResult = { videos: ScannedVideo[]; skipped: { relPath: string; reason: string }[] }

export const LIBRARIES_KEY = 'minividcut.libraries'
export const MAX_LIBRARY_NAME = 80
const ID = /^[A-Za-z0-9-]{1,64}$/
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const NAME_UUID = new RegExp(`-(${UUID})$`, 'i')
/** Windows allows 255 characters in a file name. */
const MAX_FILE_NAME = 240

export const isLibraryId = (value: unknown): value is string => typeof value === 'string' && ID.test(value)
export const newLibraryId = () => crypto.randomUUID()

export function cleanLibraryName(value: string) {
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_LIBRARY_NAME)
}

/** The last piece of a path, whichever slash it uses. */
export function baseName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? ''
}

export function splitExtension(fileName: string) {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? { stem: fileName.slice(0, dot), ext: fileName.slice(dot) } : { stem: fileName, ext: '' }
}

/** The ID in a file name written by this app ("Interview-<uuid>.mp4"), or null. */
export function uuidFromName(fileName: string): string | null {
  const match = NAME_UUID.exec(splitExtension(fileName).stem)
  return match ? match[1].toLowerCase() : null
}

/** "Interview.mp4" becomes "Interview-<uuid>.mp4". Long names are shortened, never the ID or extension. */
export function nameWithId(fileName: string, uuid: string) {
  const { stem, ext } = splitExtension(fileName)
  const room = Math.max(1, MAX_FILE_NAME - uuid.length - 1 - ext.length)
  return `${stem.slice(0, room).trimEnd() || 'video'}-${uuid}${ext}`
}

const folderOf = (relPath: string) => relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/') + 1) : ''
const fileOf = (relPath: string) => relPath.slice(relPath.lastIndexOf('/') + 1)

export function matchesVideo(video: LibraryVideo, query: string) {
  const term = query.trim().toLowerCase()
  return [video.originalName, video.relPath, video.uuid].some(value => value.toLowerCase().includes(term))
}

export type RenamePlan = {
  /** Videos that already carry an ID, or are not being renamed. Kept as they are. */
  known: LibraryVideo[]
  /** Files that will be renamed (mode "renamed") or just indexed. */
  fresh: { video: LibraryVideo; rename: RenamePair | null }[]
}

const toVideo = (scanned: ScannedVideo, uuid: string, relPath = scanned.relPath, keep: Pick<LibraryVideo, 'transcript' | 'shots'> = {}): LibraryVideo => ({
  ...(keep.transcript ? { transcript: keep.transcript } : {}),
  ...(keep.shots?.length ? { shots: keep.shots } : {}),
  uuid, relPath, originalName: scanned.name, bytes: scanned.bytes, modified: scanned.modified,
  duration: scanned.duration, width: scanned.width, height: scanned.height,
})

/**
 * Works out what a scan means for a library. Files already carrying an ID, and
 * files already in the index, keep theirs. Everything else gets a new one, and
 * in "renamed" mode a new name. `makeId` is injected so tests can be exact.
 */
export function planLibrary(
  existing: readonly LibraryVideo[],
  scanned: readonly ScannedVideo[],
  mode: Library['mode'],
  makeId: () => string = () => crypto.randomUUID(),
): RenamePlan {
  const byPath = new Map(existing.map(video => [video.relPath.toLowerCase(), video]))
  const used = new Set(existing.map(video => video.uuid))
  const known: LibraryVideo[] = []
  const fresh: RenamePlan['fresh'] = []
  for (const item of scanned) {
    const indexed = byPath.get(item.relPath.toLowerCase())
    if (indexed) {
      const unchanged = indexed.modified === item.modified && indexed.bytes === item.bytes
      const video = toVideo(item, indexed.uuid, item.relPath, unchanged ? indexed : {})
      known.push({ ...video, originalName: indexed.originalName })
      continue
    }
    const embedded = uuidFromName(item.name)
    if (embedded && !used.has(embedded)) { used.add(embedded); known.push(toVideo(item, embedded)); continue }
    let uuid = makeId()
    while (used.has(uuid)) uuid = makeId()
    used.add(uuid)
    if (mode === 'indexed') { fresh.push({ video: toVideo(item, uuid), rename: null }); continue }
    const folder = folderOf(item.relPath)
    const to = folder + nameWithId(fileOf(item.relPath), uuid)
    fresh.push({ video: toVideo(item, uuid, to), rename: { from: item.relPath, to } })
  }
  return { known, fresh }
}

export const appliedVideos = (plan: RenamePlan) => [...plan.known, ...plan.fresh.map(entry => entry.video)]
export const plannedRenames = (plan: RenamePlan) => plan.fresh.flatMap(entry => entry.rename ? [entry.rename] : [])

/** Reverses a rename log, newest first, ready to hand to the app. */
export const undoPairs = (log: readonly RenamePair[]): RenamePair[] =>
  [...log].reverse().map(pair => ({ from: pair.to, to: pair.from }))

/** Puts the original names back in the index after an undo. */
export function afterUndo(videos: readonly LibraryVideo[], log: readonly RenamePair[]): LibraryVideo[] {
  const restored = new Map(log.map(pair => [pair.to.toLowerCase(), pair.from]))
  return videos.map(video => {
    const back = restored.get(video.relPath.toLowerCase())
    return back ? { ...video, relPath: back } : video
  })
}

export const totalDuration = (videos: readonly { duration: number }[]) =>
  videos.reduce((total, video) => total + video.duration, 0)

export const totalBytes = (videos: readonly { bytes: number }[]) =>
  videos.reduce((total, video) => total + video.bytes, 0)

export function formatBytes(bytes: number) {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`
  if (bytes < 1e9) return `${Math.round(bytes / 1e6)} MB`
  return `${(bytes / 1e9).toFixed(bytes < 1e10 ? 1 : 0)} GB`
}

/** "6h 41m", "48m", "35s". Library totals are read at a glance, so no seconds past an hour. */
export function longDuration(seconds: number) {
  const total = Math.max(0, Math.round(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  if (hours) return `${hours}h ${String(minutes).padStart(2, '0')}m`
  if (minutes) return `${minutes}m`
  return `${total}s`
}

export const joinPath = (root: string, relPath: string) => {
  const separator = root.includes('\\') ? '\\' : '/'
  return root.replace(/[\\/]+$/, '') + separator + relPath.split('/').join(separator)
}

function number(input: unknown) {
  return typeof input === 'number' && Number.isFinite(input) && input >= 0 ? input : 0
}

function parseVideo(value: unknown): LibraryVideo | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (typeof item.uuid !== 'string' || !new RegExp(`^${UUID}$`, 'i').test(item.uuid)) return null
  if (typeof item.relPath !== 'string' || !item.relPath) return null
  const parsedShots = parseShots(item.shots)
  return {
    uuid: item.uuid.toLowerCase(), relPath: item.relPath,
    originalName: typeof item.originalName === 'string' ? item.originalName : fileOf(item.relPath),
    bytes: number(item.bytes), modified: number(item.modified), duration: number(item.duration),
    width: number(item.width), height: number(item.height),
    ...(item.transcript === 'done' || item.transcript === 'nospeech' || item.transcript === 'failed' ? { transcript: item.transcript } : {}),
    ...(parsedShots.length ? { shots: parsedShots } : {}),
  }
}

function parseShots(value: unknown): Shot[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry): Shot[] => {
    if (!entry || typeof entry !== 'object') return []
    const { start, end, text, reason, score } = entry as Record<string, unknown>
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return []
    return [{
      start, end, text: typeof text === 'string' ? text : '',
      ...(typeof reason === 'string' && reason ? { reason } : {}),
      ...(typeof score === 'number' && Number.isFinite(score) ? { score } : {}),
    }]
  })
}

function parsePair(value: unknown): RenamePair | null {
  if (!value || typeof value !== 'object') return null
  const { from, to } = value as Record<string, unknown>
  return typeof from === 'string' && typeof to === 'string' && from && to ? { from, to } : null
}

export function parseLibrary(raw: string | null): Library | null {
  try {
    const data = JSON.parse(raw ?? 'null') as Record<string, unknown> | null
    if (!data || typeof data !== 'object' || !isLibraryId(data.id)) return null
    const name = typeof data.name === 'string' ? cleanLibraryName(data.name) : ''
    if (!name || typeof data.root !== 'string' || !data.root) return null
    const seen = new Set<string>()
    const videos = (Array.isArray(data.videos) ? data.videos : []).flatMap(entry => {
      const video = parseVideo(entry)
      if (!video || seen.has(video.uuid)) return []
      seen.add(video.uuid)
      return [video]
    })
    return {
      id: data.id, name, root: data.root, mode: data.mode === 'indexed' ? 'indexed' : 'renamed',
      createdAt: number(data.createdAt), updatedAt: number(data.updatedAt), videos,
      renameLog: (Array.isArray(data.renameLog) ? data.renameLog : []).flatMap(entry => parsePair(entry) ?? []),
    }
  } catch {
    return null
  }
}

export const metaOf = (library: Library): LibraryMeta => ({
  id: library.id, name: library.name, root: library.root, videos: library.videos.length,
  duration: totalDuration(library.videos), updatedAt: library.updatedAt,
})

export function parseLibraries(raw: string | null): LibraryMeta[] {
  try {
    const saved: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(saved)) return []
    const seen = new Set<string>()
    const list: LibraryMeta[] = []
    for (const entry of saved) {
      if (!entry || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      const name = typeof item.name === 'string' ? cleanLibraryName(item.name) : ''
      if (!isLibraryId(item.id) || seen.has(item.id) || !name || typeof item.root !== 'string') continue
      seen.add(item.id)
      list.push({
        id: item.id, name, root: item.root, videos: Math.floor(number(item.videos)),
        duration: number(item.duration), updatedAt: number(item.updatedAt),
      })
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
}

export function readLibraries(storage: Pick<Storage, 'getItem'>): LibraryMeta[] {
  try { return parseLibraries(storage.getItem(LIBRARIES_KEY)) } catch { return [] }
}

export function writeLibraries(storage: Pick<Storage, 'setItem'>, libraries: readonly LibraryMeta[]) {
  try { storage.setItem(LIBRARIES_KEY, JSON.stringify(libraries)); return true } catch { return false }
}

export const upsertLibrary = (list: readonly LibraryMeta[], meta: LibraryMeta) =>
  [...list.filter(item => item.id !== meta.id), meta].sort((a, b) => b.updatedAt - a.updatedAt)

export const removeLibrary = (list: readonly LibraryMeta[], id: string) => list.filter(item => item.id !== id)

/** Videos still to listen to, in library order. Failed ones are tried again. */
export const needsTranscript = (videos: readonly LibraryVideo[]) =>
  videos.filter(video => video.transcript === undefined || video.transcript === 'failed')

export const transcribedCount = (videos: readonly LibraryVideo[]) =>
  videos.filter(video => video.transcript === 'done' || video.transcript === 'nospeech').length

/** Sets one video's transcript state, leaving every other video as it is. */
export const withTranscript = (videos: readonly LibraryVideo[], uuid: string, transcript: TranscriptState): LibraryVideo[] =>
  videos.map(video => video.uuid === uuid ? { ...video, transcript } : video)

/** Adds shots to the ones a video is already waiting to hand over. */
export const withShots = (videos: readonly LibraryVideo[], uuid: string, shots: readonly Shot[]): LibraryVideo[] =>
  videos.map(video => video.uuid === uuid ? { ...video, shots: [...(video.shots ?? []), ...shots] } : video)

/** Clears a video's waiting shots once its project has them. */
export const withoutShots = (videos: readonly LibraryVideo[], uuid: string): LibraryVideo[] =>
  videos.map(video => {
    if (video.uuid !== uuid) return video
    const { shots: _handedOver, ...rest } = video
    return rest
  })

export const waitingShots = (videos: readonly LibraryVideo[]) =>
  videos.reduce((total, video) => total + (video.shots?.length ?? 0), 0)
