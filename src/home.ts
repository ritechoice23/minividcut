// The home screen's one list. Shorts projects, folders of videos and timeline
// edits are kept apart everywhere else; here they are shown together, tagged
// with where each came from, newest first.
import { longDuration } from './library.ts'
import type { LibraryMeta } from './library'
import type { ProjectMeta } from './projects'
import type { EditMeta } from './edit-doc'

/** The three things the app does. Everything on the home screen is one of them. */
export type WorkKind = 'short' | 'folder' | 'edit'

export const WORK_KINDS: readonly WorkKind[] = ['short', 'folder', 'edit']

export const KIND_LABEL: Record<WorkKind, string> = { short: 'Shorts', folder: 'Folder', edit: 'Edit' }

/** One saved piece of work, whichever of the three made it. */
export type WorkItem = {
  id: string
  kind: WorkKind
  name: string
  /** Where it came from: a file name, a folder path, or how much is in the edit. */
  source: string
  /** Shown over the thumbnail when it is known; 0 hides it. */
  duration: number
  /** "3 clips", "12 videos · 1 h 4 min", "2 tracks". */
  count: string
  updatedAt: number
}

export const plural = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`

/** Everything made so far, newest first. Ties keep shorts, then folders, then edits. */
export function workItems(
  projects: readonly ProjectMeta[],
  folders: readonly LibraryMeta[],
  edits: readonly EditMeta[],
): WorkItem[] {
  return [
    ...projects.map((project): WorkItem => ({
      id: project.id, kind: 'short', name: project.name, source: project.sourceName,
      duration: project.duration, count: plural(project.clips, 'clip'), updatedAt: project.updatedAt,
    })),
    ...folders.map((folder): WorkItem => ({
      id: folder.id, kind: 'folder', name: folder.name, source: folder.root,
      duration: 0, count: `${plural(folder.videos, 'video')} · ${longDuration(folder.duration)}`, updatedAt: folder.updatedAt,
    })),
    ...edits.map((edit): WorkItem => ({
      id: edit.id, kind: 'edit', name: edit.name, source: plural(edit.media, 'file'),
      duration: edit.duration, count: plural(edit.tracks, 'track'), updatedAt: edit.updatedAt,
    })),
  ].sort((a, b) => b.updatedAt - a.updatedAt)
}

/** Only the kinds there is something to show, so the filter never offers an empty list. */
export const kindsPresent = (items: readonly WorkItem[]): WorkKind[] =>
  WORK_KINDS.filter(kind => items.some(item => item.kind === kind))

export const ofKind = (items: readonly WorkItem[], filter: WorkKind | 'all'): WorkItem[] =>
  filter === 'all' ? [...items] : items.filter(item => item.kind === filter)
