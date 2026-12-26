/** Reads a saved Clips project, offering an earlier version when it cannot be opened. */
import { invoke, isTauri } from '@tauri-apps/api/core'
import { parseDraft, type Draft } from '../clip-draft.ts'
import { offerEarlier } from '../earlier-version.ts'

export async function loadProjectFile(id: string): Promise<Draft | null> {
  if (!isTauri()) return null
  const draft = parseDraft(await invoke<string | null>('project_load', { id }))
  return draft ?? await offerEarlier(id, raw => parseDraft(raw), 'This project')
}
