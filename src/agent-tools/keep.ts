// What is kept between requests: short notes about what the person likes for a video, and the
// work of a request that is still going on, in case the app closes in the middle of it.

import type { EditDocument, Media } from '../edit-doc.ts'
import type { Step } from './worker.ts'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const NOTES = 'minividcut.edit-notes.v1'
const RUN = 'minividcut.edit-run.v1'
const BRIEFS = 'minividcut.edit-briefs.v1'
/** Notes that hold for every video are kept under this instead of an edit. */
export const ALL_VIDEOS = '*'
const MAX_NOTES = 8
const MAX_EDITS = 120

const read = (store: Store, key: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(store.getItem(key) ?? '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch { return {} }
}
const write = (store: Store, key: string, value: unknown) => { try { store.setItem(key, JSON.stringify(value)) } catch { /* full: the work itself goes on */ } }

export const notesFor = (store: Store, edit: string): string[] => {
  const list = read(store, NOTES)[edit]
  return Array.isArray(list) ? list.filter((note): note is string => typeof note === 'string').slice(-MAX_NOTES) : []
}
export function addNote(store: Store, edit: string, note: string) {
  const said = note.replace(/\s+/g, ' ').trim().slice(0, edit === ALL_VIDEOS ? 600 : 200)
  if (!said) return
  const { [edit]: _old, [ALL_VIDEOS]: always, ...others } = read(store, NOTES)
  const mine = [...notesFor(store, edit).filter(entry => entry !== said), said].slice(-MAX_NOTES)
  write(store, NOTES, Object.fromEntries([...Object.entries(others).slice(-(MAX_EDITS - 1)), ...(always && edit !== ALL_VIDEOS ? [[ALL_VIDEOS, always]] : []), [edit, mine]]))
}

/** What was asked and done on an edit, for a conversation that starts after the app was closed. */
const pastOf = (edit: string) => `past:${edit}`
export const pastFor = (store: Store, edit: string) => notesFor(store, pastOf(edit))
export const addPast = (store: Store, edit: string, request: string, steps: readonly string[]) =>
  addNote(store, pastOf(edit), `“${request.replace(/\s+/g, ' ').slice(0, 70)}”: ${steps.join('; ')}`)

/** Throws away the notes of an edit, or those for every video. */
export function forgetNotes(store: Store, edit: string) {
  const { [edit]: _gone, [pastOf(edit)]: _past, ...others } = read(store, NOTES)
  write(store, NOTES, others)
}

/** What the person had in mind when they started an edit, so later requests know it too. */
export function saveBrief(store: Store, edit: string, brief: string) {
  const { [edit]: _old, ...others } = read(store, BRIEFS)
  write(store, BRIEFS, Object.fromEntries([...Object.entries(others).slice(-(MAX_EDITS - 1)), [edit, brief.slice(0, 1000)]]))
}
export const briefFor = (store: Store, edit: string): string => {
  const brief = read(store, BRIEFS)[edit]
  return typeof brief === 'string' ? brief : ''
}

type Saved = { /** The work was finished, and waits to be kept. */ done?: boolean; edit: string; stamp: number; label: string; steps: number } & Pick<EditDocument, 'items' | 'tracks' | 'format' | 'markers' | 'name'> & { words: Pick<Media, 'id' | 'transcript' | 'translations' | 'language'>[] }
/** Keeps the latest draft of a running request. The footage itself is not copied. */
export function saveRun(store: Store, start: EditDocument, label: string, steps: readonly Step[]) {
  const draft = steps.at(-1)?.doc
  if (draft) saveDraft(store, start, draft, label, steps.length)
  else store.removeItem(RUN)
}
/** Keeps a draft that is on screen but not in the edit yet. `done` when it only waits to be kept. */
export function saveDraft(store: Store, start: EditDocument, draft: EditDocument, label: string, steps: number, done = false) {
  const { items, tracks, format, markers, name } = draft
  const words = draft.media.filter((media, at) => media !== start.media[at]).map(({ id, transcript, translations, language }) => ({ id, transcript, translations, language }))
  write(store, RUN, { edit: start.id, stamp: start.updatedAt, label, steps: Math.max(1, steps), done, items, tracks, format, markers, name, words } satisfies Saved)
}
export const forgetRun = (store: Store) => store.removeItem(RUN)

/** The draft of a request that was cut off, when the edit is still as it was when that began. */
export function cutOffRun(store: Store, doc: EditDocument): { draft: EditDocument; label: string; steps: number; done: boolean } | null {
  const run = read(store, RUN) as Partial<Saved>
  if (run.edit !== doc.id || run.stamp !== doc.updatedAt || !Array.isArray(run.items) || !Array.isArray(run.tracks) || !run.steps) return null
  const words = new Map((run.words ?? []).map(({ id, ...said }) => [id, said]))
  return {
    label: String(run.label), steps: run.steps, done: run.done === true,
    draft: { ...doc, items: run.items, tracks: run.tracks, format: run.format ?? doc.format, name: run.name ?? doc.name, ...(run.markers ? { markers: run.markers } : {}),
      media: doc.media.map(media => words.has(media.id) ? { ...media, ...words.get(media.id)! } : media) },
  }
}
