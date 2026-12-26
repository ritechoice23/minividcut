/** The work in progress: the recovery draft in this browser profile and each project's saved file. */
import { invoke, isTauri } from '@tauri-apps/api/core'
import { parseDraft } from '../clip-draft.ts'
import { closingWaitsFor } from '../closing.ts'
import type { Draft } from '../clip-draft.ts'
import { datedName, isProjectId, newProjectId, readProjects, uniqueName, upsertProject, writeProjects } from '../projects.ts'
import type { ProjectMeta } from '../projects.ts'

export const DRAFT_KEY = 'minividcut.draft'

export function readDraft(): Draft | null {
  try { return parseDraft(localStorage.getItem(DRAFT_KEY)) } catch { return null }
}

/** Records a project in the saved list, keeping its name if it already has one. */
export function touchProject(fields: Pick<ProjectMeta, 'id' | 'sourceName' | 'sourcePath' | 'duration' | 'clips'>) {
  const list = readProjects(localStorage)
  const previous = list.find(project => project.id === fields.id)
  const now = Date.now()
  const name = previous?.name ?? uniqueName(datedName('Short', new Date(now)), list.map(project => project.name))
  const meta = { ...fields, name, createdAt: previous?.createdAt ?? now, updatedAt: now }
  writeProjects(localStorage, upsertProject(list, meta))
  return meta
}

export const draftProject = (draft: Draft, id: string) => ({
  id, sourceName: draft.source.name, sourcePath: draft.source.path, duration: draft.source.duration, clips: draft.clips.length,
})

/**
 * The work in progress when the app opened. Drafts saved before projects existed
 * become the first project, so nobody loses what they were doing.
 */
export function startupWork(): { draft: Draft | null; projects: ProjectMeta[] } {
  const draft = readDraft()
  if (!draft) return { draft: null, projects: readProjects(localStorage) }
  const id = isProjectId(draft.projectId) ? draft.projectId : newProjectId()
  const saved = { ...draft, projectId: id }
  if (!readProjects(localStorage).some(project => project.id === id)) touchProject(draftProject(saved, id))
  return { draft: saved, projects: readProjects(localStorage) }
}

/** Saves reach the disk in the order they were asked for. */
let saving: Promise<unknown> = Promise.resolve()
export function saveProjectFile(draft: Draft): Promise<boolean> {
  if (!isTauri() || !isProjectId(draft.projectId)) return Promise.resolve(false)
  const json = JSON.stringify(draft)
  const save = saving.then(() => invoke('project_save', { id: draft.projectId, json })).then(() => true, () => false)
  saving = save
  return closingWaitsFor(save)
}
