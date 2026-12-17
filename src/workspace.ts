export type AppTab = 'projects' | 'clips' | 'edits' | 'record'

export const TAB_LABELS: Record<AppTab, string> = { projects: 'Projects', clips: 'Clips', edits: 'Edits', record: 'Record' }

/**
 * Record replaces Edits for now. Only Windows can record so far, so other systems keep Edits.
 * Put 'edits' back in the first list to show both. Saved edits are kept either way.
 */
export function workspaceTabs(userAgent: string): AppTab[] {
  return userAgent.includes('Windows') ? ['projects', 'clips', 'record'] : ['projects', 'clips', 'edits']
}
