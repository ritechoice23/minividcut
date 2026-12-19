// E55 — derived analysis, kept outside the edit and thrown away freely.
//
// Measuring shots, beats or a tracked point costs seconds of decoding, and the
// answer is the same every time for the same stretch of the same file. So it is
// cached here, keyed on what the answer actually depends on: the file as it was
// read, the span measured, and the version of the code that measured it. None
// of this is part of the document — deleting it only costs time.

import type { Media } from './edit-doc.ts'

/** Bump an analyzer's version when its output would change, so old answers are ignored. */
export const ANALYZERS = {
  shots: 1,
  beats: 1,
  track: 1,
} as const
export type Analyzer = keyof typeof ANALYZERS

/** Roughly how much derived analysis is worth keeping, in characters of JSON. */
export const CACHE_BUDGET = 400_000
const KEY = 'minividcut.analysis.v1'

/**
 * What the answer depends on about the file. Size and last-changed time come
 * from the probe, so a source replaced in place — same name, same length — is
 * measured again rather than answered from a stale entry.
 */
export function fingerprint(media: Pick<Media, 'path' | 'duration' | 'bytes' | 'modified'>): string {
  return [media.path, media.duration, media.bytes ?? '?', media.modified ?? '?'].join('|')
}

const round = (value: number) => Math.round(value * 1000) / 1000

export function cacheKey(analyzer: Analyzer, media: Parameters<typeof fingerprint>[0], span?: { start: number; seconds: number }): string {
  const range = span ? `${round(span.start)}+${round(span.seconds)}` : 'all'
  return [analyzer, ANALYZERS[analyzer], fingerprint(media), range].join('#')
}

type Entry = { key: string; used: number; value: unknown }

export type Store = Pick<globalThis.Storage, 'getItem' | 'setItem'>

function load(store: Store): Entry[] {
  try {
    const list = JSON.parse(store.getItem(KEY) ?? '[]')
    return Array.isArray(list)
      ? list.filter((entry): entry is Entry => !!entry && typeof entry.key === 'string' && typeof entry.used === 'number')
      : []
  } catch {
    return []
  }
}

function keep(store: Store, entries: Entry[]) {
  // Newest first, then drop the oldest until the whole lot fits the budget.
  const ordered = [...entries].sort((a, b) => b.used - a.used)
  while (ordered.length && JSON.stringify(ordered).length > CACHE_BUDGET) ordered.pop()
  try {
    store.setItem(KEY, JSON.stringify(ordered))
  } catch {
    // A full quota is not a failure: the analysis simply runs again next time.
  }
}

export function readCached<T>(store: Store, key: string, now = Date.now()): T | undefined {
  const entries = load(store)
  const found = entries.find(entry => entry.key === key)
  if (!found) return undefined
  keep(store, entries.map(entry => (entry === found ? { ...entry, used: now } : entry)))
  return found.value as T
}

export function writeCached(store: Store, key: string, value: unknown, now = Date.now()) {
  const entries = load(store).filter(entry => entry.key !== key)
  keep(store, [...entries, { key, used: now, value }])
}

/**
 * Runs `measure` unless the same question has been answered already. A thrown
 * error — including one from cancelling — is never cached, so the next attempt
 * starts afresh.
 */
export async function cached<T>(store: Store, key: string, measure: () => Promise<T>, now = Date.now()): Promise<T> {
  const found = readCached<T>(store, key, now)
  if (found !== undefined) return found
  const value = await measure()
  writeCached(store, key, value, now)
  return value
}

/** Everything measured about files that are no longer in the edit is dropped. */
export function forgetMissing(store: Store, media: readonly Parameters<typeof fingerprint>[0][]) {
  const live = new Set(media.map(fingerprint))
  keep(store, load(store).filter(entry => live.has(entry.key.split('#')[2])))
}
