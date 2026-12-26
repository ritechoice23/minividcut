// Finding shots by what is in them: what the app knows of its models and of the footage that was
// looked through. The work itself is done by the desktop side (src-tauri/src/picture_search).

import type { EditDocument, Media } from './edit-doc.ts'
import { spokenLines, unusedPictures, type Pairing } from './edit-sequence.ts'

export type SearchModel = { id: string; name: string; detail: string; licence: string; bytes: number; installed: boolean }
export type SearchModels = { supported: boolean; models: SearchModel[]; inUse: string | null }
/** A stretch of a file that looks like what was asked for. Both ends are 0 for a photo. */
export type FoundShot = { media: string; from: number; to: number; at: number }
type RawShot = { file: number; from: number; to: number; at: number; score: number }

export type SearchState = {
  models: SearchModels | null
  /** The download that is running. */
  download: { id: string; text: string; percent: number | null } | null
  problem: string
  /** Paths of files that can be searched. */
  ready: ReadonlySet<string>
  /** Paths of files that could not be looked through. */
  failed: ReadonlySet<string>
  /** The file being looked through now, and how much of it is done. */
  preparing: { path: string; share: number } | null
}
export const CANCELED = ['Canceled.', 'Download canceled.']
const NONE: ReadonlySet<string> = new Set()

/** What the desktop side offers, apart so that it can be replaced in tests. */
export type SearchBackend = {
  call: <T>(command: string, args?: Record<string, unknown>) => Promise<T>
  /** The same, for a command that reports how far it is. */
  follow: <P>(command: string, args: Record<string, unknown>, progress: (value: P) => void) => Promise<void>
}

const said = (error: unknown, other: string) => typeof error === 'string' && error ? error : other
/** Files that have pictures to look at. */
export const searchable = (media: readonly Media[]) => media.filter(entry => entry.kind !== 'audio' && entry.path)

export function createShotSearch({ call, follow }: SearchBackend) {
  let state: SearchState = { models: null, download: null, problem: '', ready: NONE, failed: NONE, preparing: null }
  const listeners = new Set<() => void>()
  const set = (patch: Partial<SearchState>) => { state = { ...state, ...patch }; listeners.forEach(tell => tell()) }
  let wanted: readonly string[] = []
  let working = false

  const refresh = async () => {
    try {
      const models = await call<SearchModels | null>('search_models')
      // Another model knows nothing of what this one looked through.
      set(models?.inUse === state.models?.inUse ? { models } : { models, ready: NONE, failed: NONE })
    } catch { set({ problem: 'Couldn’t check the search models.' }) }
  }

  /** Looks through the wanted files one after another, for as long as there are any. */
  const work = async () => {
    if (working) return
    working = true
    try {
      for (;;) {
        const model = state.models?.inUse
        const paths = wanted.filter(path => !state.ready.has(path) && !state.failed.has(path))
        if (!model || !paths.length) break
        const known = await call<boolean[]>('picture_ready', { paths })
        if (state.models?.inUse !== model) continue
        const done = paths.filter((_, at) => known[at])
        if (done.length) { set({ ready: new Set([...state.ready, ...done]) }); continue }
        const path = paths[0]
        set({ preparing: { path, share: 0 } })
        try {
          await follow<number>('picture_prepare', { path }, share => { if (state.preparing?.path === path) set({ preparing: { path, share } }) })
          if (state.models?.inUse === model) set({ ready: new Set([...state.ready, path]) })
        } catch (error) {
          if (state.models?.inUse === model && !CANCELED.includes(String(error))) set({ failed: new Set([...state.failed, path]) })
        }
        set({ preparing: null })
      }
    } catch { /* The desktop side cannot say what is ready; the next change of files asks again. */ } finally {
      working = false
      if (state.preparing) set({ preparing: null })
    }
  }

  /** Names every file that should be searchable. What is being looked through stops when it is no longer one of them. */
  const want = (paths: readonly string[]) => {
    wanted = paths
    if (state.preparing && !paths.includes(state.preparing.path)) void call('picture_prepare_cancel').catch(() => {})
    void work()
  }

  /** Stops looking through files, so that the model can change under it. */
  const change = async (command: string, id: string, problem: string) => {
    const paths = wanted
    want([])
    set({ problem: '' })
    try { await call(command, { id }) } catch (error) { set({ problem: said(error, problem) }) }
    await refresh()
    want(paths)
  }

  return {
    get: () => state,
    subscribe: (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell) } },
    refresh, want,
    install: async (id: string) => {
      if (state.download) return
      set({ problem: '', download: { id, text: 'Starting the download…', percent: null } })
      try {
        await follow<string>('search_model_install', { id }, text => {
          const percent = text.match(/(\d+)%$/)
          set({ download: { id, text, percent: percent ? Number(percent[1]) : null } })
        })
      } catch (error) { if (!CANCELED.includes(String(error))) set({ problem: said(error, 'Couldn’t download the model. Try again.') }) }
      set({ download: null })
      await refresh()
      void work()
    },
    cancel: () => { void call('search_model_cancel').catch(() => {}) },
    choose: (id: string) => change('search_model_choose', id, 'Couldn’t save the model choice.'),
    remove: (id: string) => change('search_model_remove', id, 'Couldn’t remove the model.'),
    /** Throws away what is known of the footage. It is looked through again when it is needed. */
    clear: async () => {
      const paths = wanted
      want([])
      await call('picture_index_clear')
      set({ ready: NONE, failed: NONE })
      return paths
    },
    /** The shots in some files that look most like the words, the best first. */
    find: async (text: string, media: readonly Media[], most = 24): Promise<FoundShot[]> => {
      const files = searchable(media)
      const found = await call<RawShot[]>('picture_find', { text, paths: files.map(file => file.path), most })
      return found.map(({ file, from, to, at }) => ({ media: files[file].id, from, to, at }))
    },
    /** Which unused footage looks like which line that is said. Nothing without a model, or when it fails. */
    pairings: async (doc: EditDocument): Promise<Pairing[]> => {
      const files = searchable(unusedPictures(doc))
      const lines = longest(spokenLines(doc), 200)
      if (!state.models?.inUse || !files.length || !lines.length) return []
      try {
        const found = await call<(RawShot & { line: number })[]>('picture_match', { lines: lines.map(line => line.text), paths: files.map(file => file.path) })
        return found.map(({ line, file, from, to }) => ({ line: lines[line], media: files[file].id, from, to }))
      } catch { return [] }
    },
  }
}
export type ShotSearch = ReturnType<typeof createShotSearch>

/** At most this many lines, those with the most words, in the order they are said. */
export function longest<T extends { text: string }>(lines: readonly T[], most: number): T[] {
  if (lines.length <= most) return [...lines]
  const kept = new Set([...lines.keys()].sort((a, b) => lines[b].text.length - lines[a].text.length).slice(0, most))
  return lines.filter((_, at) => kept.has(at))
}

/** Longest part of a shot that is put on the timeline at once. It can be made longer there. */
const MOST_PLACED = 10
export function placedPart(shot: FoundShot, media: Media): { from: number; length: number } | undefined {
  if (media.kind !== 'video') return undefined
  // A shot that is longer begins a little before the moment that fits best.
  const from = shot.to - shot.from > MOST_PLACED ? Math.max(shot.from, Math.min(shot.at - 2, shot.to - MOST_PLACED)) : shot.from
  return { from, length: Math.max(0.5, Math.min(MOST_PLACED, shot.to - from)) }
}

const seconds = (value: number) => value.toFixed(1)
/** What the assistant reads of a search. */
export function writeShots(shots: readonly FoundShot[], media: readonly Media[], state: Pick<SearchState, 'ready' | 'failed'>) {
  const files = searchable(media)
  const waiting = files.filter(file => !state.ready.has(file.path) && !state.failed.has(file.path)).length
  const failed = files.filter(file => state.failed.has(file.path)).map(file => file.id)
  return [
    shots.length ? 'The closest shots, best first. Even the first can be wrong, so look at it when you can, or say you are not sure:' : 'Nothing was found.',
    ...shots.map(shot => {
      const file = media.find(entry => entry.id === shot.media)!
      return file.kind === 'image' ? `${file.id} "${file.name}" picture` : `${file.id} "${file.name}" ${seconds(shot.from)}-${seconds(shot.to)}s of the file, best at ${seconds(shot.at)}s`
    }),
    ...(waiting ? [`${waiting} of ${files.length} files are still being looked through and were not searched.`] : []),
    ...(failed.length ? [`These could not be looked through: ${failed.join(', ')}.`] : []),
  ].join('\n')
}
