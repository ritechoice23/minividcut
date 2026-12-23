// Projects on Home: renaming, duplicating and deleting them, saving the open one first.
import { invoke, isTauri } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { parseDraft, type Draft } from '../clip-draft'
import { cleanProjectName, newProjectId, readProjects, removeProject, uniqueName, upsertProject, writeProjects } from '../projects'
import { DRAFT_KEY, saveProjectFile } from './drafts'
import { message } from './editor-shared'
import { exportLock } from './export-store'
import { activeProjectId, importLock, setProjectName } from './session-store'
import { setNotice } from './ui-store'

export type ProjectFilesContext = {
  /** Passed in, not read from the registry: the registry's own types are built from this hook's actions. */
  saveActiveProject: () => Promise<void>
  recovery: Draft | null
  refreshProjects: () => void
  setRecovery: Dispatch<SetStateAction<Draft | null>>
}

export function useProjectFiles(context: ProjectFilesContext) {
  const { recovery, refreshProjects, saveActiveProject, setRecovery } = context
  const renameProject = useCallback((id: string, name: string) => {
    const list = readProjects(localStorage)
    const project = list.find(item => item.id === id)
    const next = cleanProjectName(name)
    if (!project || !next || next === project.name) return
    const unique = uniqueName(next, list.map(item => item.name), project.name)
    writeProjects(localStorage, upsertProject(list, { ...project, name: unique, updatedAt: project.updatedAt }))
    if (id === activeProjectId.current) setProjectName(unique)
    refreshProjects()
  }, [refreshProjects])

  const duplicateProject = useCallback(async (id: string) => {
    if (!isTauri()) return
    const list = readProjects(localStorage)
    const project = list.find(item => item.id === id)
    if (!project) return
    if (id === activeProjectId.current) {
      try { await saveActiveProject() } catch (error) { setNotice(message(error)); return }
    }
    let raw: string | null = null
    try { raw = await invoke<string | null>('project_load', { id }) } catch { /* reported below */ }
    const original = parseDraft(raw)
    if (!original) {
      setNotice('This project could not be duplicated because its saved edits could not be found.')
      return
    }
    const copyId = newProjectId()
    const copy = { ...original, projectId: copyId }
    if (!await saveProjectFile(copy)) {
      setNotice('The project could not be duplicated.')
      return
    }
    const now = Date.now()
    writeProjects(localStorage, upsertProject(list, {
      ...project, id: copyId, name: uniqueName(cleanProjectName(`${project.name} copy`), list.map(item => item.name)),
      createdAt: now, updatedAt: now,
    }))
    refreshProjects()
    setNotice(`Duplicated ${project.name}.`)
  }, [saveActiveProject, refreshProjects])

  const deleteProject = useCallback(async (id: string) => {
    const project = readProjects(localStorage).find(item => item.id === id)
    if (!project || exportLock.current || importLock.current) return
    if (id === activeProjectId.current) return
    if (!await confirm(`Delete “${project.name}”? Its clips, captions and edits are removed. Your video file and exported clips are not touched.`, {
      title: 'Delete project?', kind: 'warning', okLabel: 'Delete project',
    })) return
    if (isTauri()) {
      try { await invoke('project_delete', { id }) } catch (error) { setNotice(message(error)); return }
    }
    writeProjects(localStorage, removeProject(readProjects(localStorage), id))
    if (recovery?.projectId === id) {
      // The editor's own copy would bring the project back at the next launch.
      localStorage.removeItem(DRAFT_KEY)
      setRecovery(null)
    }
    refreshProjects()
  }, [recovery, refreshProjects])
  return { renameProject, duplicateProject, deleteProject }
}
