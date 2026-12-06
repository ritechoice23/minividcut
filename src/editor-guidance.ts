import type { EditorStep } from './preferences'

export function editorStep({ hasSource, readyToSplit, canExportEdits, canTighten }: {
  hasSource: boolean; readyToSplit: boolean; canExportEdits: boolean; canTighten: boolean
}): EditorStep {
  if (!hasSource) return 'import'
  if (canExportEdits) return canTighten ? 'tighten' : 'export'
  return readyToSplit ? 'split' : 'transcribe'
}

export function splitOutcome(mode: 'mark' | 'add', selected: boolean) {
  if (mode === 'mark') return 'This marks sections for review. Add the sections you want to export as clips.'
  return selected ? 'This replaces the selected clip with shorter clips.' : 'This adds separate clips from the current range.'
}

export const CENTER_OUTCOME = 'Uses faces in the selected clip or current range to position the shared crop for every clip.'
export const TIGHTEN_OUTCOME = 'Removes detected pauses and filler words, then joins the remaining parts of each clip.'

export const EDITOR_HINTS: Record<EditorStep, string> = {
  import: 'Drop a video here or choose Import to open it.',
  transcribe: 'Transcribe to see the spoken words on the timeline and find clips by what was said.',
  split: 'Find clips from the transcript, or split the timeline at the playhead or by time.',
  tighten: TIGHTEN_OUTCOME,
  export: 'Review your clips, then choose Export to save them or publish to a connected account.',
}
