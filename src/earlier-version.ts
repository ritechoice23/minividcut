// A project that cannot be opened can go back to the last version that can. The app keeps a few.
import { invoke, isTauri } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'

export type Version = { at: number; json: string }

/** The newest version that opens, or nothing. */
export function newestReadable<T>(versions: readonly Version[], open: (json: string) => T | null): { version: Version; opened: T } | null {
  for (const version of versions) {
    let opened: T | null = null
    try { opened = open(version.json) } catch { /* as damaged as the first: try the one before it */ }
    if (opened) return { version, opened }
  }
  return null
}

/** Asks before anything is put back. The damaged file is kept beside the versions. */
export async function offerEarlier<T>(id: string, open: (json: string) => T | null, name: string): Promise<T | null> {
  if (!isTauri()) return null
  const found = newestReadable(await invoke<Version[] | null>('project_versions', { id }).catch(() => null) ?? [], open)
  if (!found) return null
  const when = new Date(found.version.at * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
  if (!await confirm(`${name} could not be read. An earlier version from ${when} can be opened instead. Changes made after that are missing from it. The damaged file is kept.`, {
    title: 'Open an earlier version?', kind: 'warning', okLabel: 'Open earlier version',
  })) return null
  await invoke('project_restore', { id, json: found.version.json })
  return found.opened
}
