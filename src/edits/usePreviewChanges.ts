import { useMemo } from 'react'
import type { EditDocument } from '../edit-doc.ts'
import { describeChange } from '../edit-director'
import type { Director } from '../useDirector'
import { changedItemIds } from './edit-selection.ts'

/** What the preview open now changed: the items to highlight, and before/after notes for the selected one. */
export function usePreviewChanges(review: { base: EditDocument; draft: EditDocument } | null, before: boolean, run: Director['run'], selected: string | null) {
  /** What the current preview changed, for timeline highlighting (Phase 3). Empty when nothing is being previewed. */
  const highlight=useMemo(()=>{
    if(review&&!before) return changedItemIds(review.base,review.draft)
    if(run&&!run.before) return changedItemIds(run.base,run.draft)
    return new Set<string>()
  },[review,before,run?.base,run?.draft,run?.before])
  /** Before/after for the selected item while a preview changed it: read-only, applies nothing. */
  const changeNotes=useMemo(()=>{
    if(!selected||!highlight.has(selected))return []
    const base=review&&!before?review.base:run&&!run.before?run.base:null
    const draft=review&&!before?review.draft:run&&!run.before?run.draft:null
    return base&&draft?describeChange(base,draft,selected):[]
  },[selected,highlight,review,before,run?.base,run?.draft,run?.before])
  return { highlight, changeNotes }
}
