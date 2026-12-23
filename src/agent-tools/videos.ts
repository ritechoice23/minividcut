// Several finished videos from one recording: which edits belong together, so they can be
// found, opened and exported as one set long after the request that made them.

import type { EditMeta } from '../edit-doc.ts'

export type MadeVideo = { id: string; name: string; length: number; format: 'portrait' | 'landscape' }
type Store = Pick<Storage, 'getItem' | 'setItem'>

const KEY = 'minividcut.edit-sets.v1'
const MAX_SETS = 60
/** Videos one request may save. */
export const MAX_VIDEOS = 12

const sets = (store: Store): Record<string, string[]> => {
  try {
    const value: unknown = JSON.parse(store.getItem(KEY) ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string[]] => Array.isArray(entry[1]) && entry[1].every(id => typeof id === 'string')))
  } catch { return {} }
}
const sourceOf = (all: Record<string, string[]>, edit: string) => Object.hasOwn(all, edit) ? edit : Object.keys(all).find(source => all[source].includes(edit))

/** Notes that `made` was made from `edit`. A video made from one of a set joins that set. */
export function addToSet(store: Store, edit: string, made: string) {
  const all = sets(store)
  const source = sourceOf(all, edit) ?? edit
  const { [source]: ids = [], ...others } = all
  // Written last, so the sets in use are the ones that are kept.
  const next = Object.fromEntries([...Object.entries(others).slice(-(MAX_SETS - 1)), [source, [...ids.filter(id => id !== made), made]]])
  try { store.setItem(KEY, JSON.stringify(next)) } catch { /* full: the videos themselves are saved */ }
}

/** The recording's edit and the videos made from it, whichever of them is open. Deleted ones are left out. */
export function setOf(store: Store, list: readonly EditMeta[], edit: string): { source?: EditMeta; videos: EditMeta[] } {
  const all = sets(store)
  const source = sourceOf(all, edit)
  const known = new Map(list.map(meta => [meta.id, meta]))
  return source ? { source: known.get(source), videos: all[source].flatMap(id => known.get(id) ?? []) } : { videos: [] }
}

export const durationText = (seconds: number) => {
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
