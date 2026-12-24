// Projects: named, saved editing sessions the user can switch between. The
// list (small) lives in localStorage; each project's full draft is kept on disk
// by the app, and the project being edited is mirrored into the editor's draft.
export type ProjectMeta = {
  id: string
  name: string
  /** File name of the project's video, shown beneath the project name. */
  sourceName: string
  sourcePath: string
  duration: number
  clips: number
  createdAt: number
  updatedAt: number
}

export const PROJECTS_KEY = 'minividcut.projects'
export const MAX_PROJECT_NAME = 80
const ID = /^[A-Za-z0-9-]{1,64}$/

export const isProjectId = (value: unknown): value is string => typeof value === 'string' && ID.test(value)

export function newProjectId() {
  return crypto.randomUUID()
}

export function cleanProjectName(value: string) {
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_PROJECT_NAME)
}

/**
 * The name new work has until someone renames it: what it is and when it was started, such as
 * "Edit 2026-12-24 14.30". It is also used as a file name, so the time has no colon.
 */
export function datedName(kind: 'Short' | 'Edit' | 'Record', at = new Date()) {
  const two = (value: number) => String(value).padStart(2, '0')
  return `${kind} ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}.${two(at.getMinutes())}`
}

/** Keeps names distinct in the list: "Trip", then "Trip 2", "Trip 3". */
export function uniqueName(name: string, existing: readonly string[], ownName?: string) {
  const taken = new Set(existing.filter(item => item !== ownName).map(item => item.toLowerCase()))
  if (!taken.has(name.toLowerCase())) return name
  const stem = name.slice(0, MAX_PROJECT_NAME - 4)
  for (let number = 2; ; number++) {
    const candidate = `${stem} ${number}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

function parseMeta(value: unknown): ProjectMeta | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (!isProjectId(item.id)) return null
  const name = typeof item.name === 'string' ? cleanProjectName(item.name) : ''
  if (!name) return null
  const number = (input: unknown) => typeof input === 'number' && Number.isFinite(input) && input >= 0 ? input : 0
  return {
    id: item.id,
    name,
    sourceName: typeof item.sourceName === 'string' ? item.sourceName.slice(0, 260) : '',
    sourcePath: typeof item.sourcePath === 'string' ? item.sourcePath : '',
    duration: number(item.duration),
    clips: Math.floor(number(item.clips)),
    createdAt: number(item.createdAt),
    updatedAt: number(item.updatedAt),
  }
}

/** Reads the saved list, newest first, dropping anything invalid or repeated. */
export function parseProjects(raw: string | null): ProjectMeta[] {
  try {
    const saved: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(saved)) return []
    const seen = new Set<string>()
    const projects: ProjectMeta[] = []
    for (const entry of saved) {
      const meta = parseMeta(entry)
      if (meta && !seen.has(meta.id)) { seen.add(meta.id); projects.push(meta) }
    }
    return sortProjects(projects)
  } catch {
    return []
  }
}

export const sortProjects = (projects: readonly ProjectMeta[]) =>
  [...projects].sort((a, b) => b.updatedAt - a.updatedAt)

export function readProjects(storage: Pick<Storage, 'getItem'>): ProjectMeta[] {
  try { return parseProjects(storage.getItem(PROJECTS_KEY)) } catch { return [] }
}

export function writeProjects(storage: Pick<Storage, 'setItem'>, projects: readonly ProjectMeta[]) {
  try { storage.setItem(PROJECTS_KEY, JSON.stringify(projects)); return true } catch { return false }
}

/** Adds or replaces a project, keeping the list newest first. */
export function upsertProject(projects: readonly ProjectMeta[], project: ProjectMeta) {
  return sortProjects([...projects.filter(item => item.id !== project.id), project])
}

export const removeProject = (projects: readonly ProjectMeta[], id: string) =>
  projects.filter(item => item.id !== id)

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", then the date. */
export function relativeTime(then: number, now: number) {
  const seconds = Math.max(0, Math.round((now - then) / 1000))
  if (seconds < 45) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  return new Date(then).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: days > 300 ? 'numeric' : undefined })
}
