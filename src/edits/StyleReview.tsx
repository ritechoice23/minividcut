import type { EditDocument } from '../edit-doc.ts'
import { editDuration } from '../edit-doc.ts'
import type { Group, Recipe } from '../edit-styles'
import { Toggle } from '../ui/controls'
import { stopMatching } from './proposals.ts'
import { clock } from './edits-format.ts'

/** A draft shown for review before it changes the edit: a style, or a draft from analysis when the assistant is off. */
export type Proposal = { base: EditDocument; draft: EditDocument; name: string; note?: string; recipe?: Recipe; picks?: Group[]; groups?: Group[]; target?: number; /** Faces are still being matched to the style. */ matching?: boolean }

/** The review of a proposal beside the player: what it changes, its choices, and keep, save as new, or dismiss. */
export function StyleReview({ review, doc, before, setBefore, previewStyle, onApply, onSaveAsNew, onDismiss }: {
  review: Proposal
  doc: EditDocument
  /** True while the original is shown instead of the draft. */
  before: boolean
  setBefore: (before: boolean) => void
  previewStyle: (recipe: Recipe, picks?: Group[], target?: number) => void
  onApply: () => void
  onSaveAsNew: () => void
  onDismiss: () => void
}) {
  return <div className="edit-panel-body studio-review">
    <h3>{review.name}</h3><b>Preview ready · {clock(editDuration(doc))} → {clock(editDuration(review.draft))}</b>
    {review.note&&<small>{review.note}</small>}
    {review.recipe&&<><small>{review.recipe.filter} · {review.recipe.title} · {review.recipe.transition} · {review.recipe.shot}s preset pacing</small>
    <label>Target duration <input type="number" min="1" max="3600" placeholder="Auto" value={review.target??''}
      onChange={e=>previewStyle(review.recipe!,review.picks,Math.max(0,Math.min(3600,Number(e.target.value)))||undefined)}/> s</label></>}
    {review.groups?.map(g=><Toggle key={g} label={g} on={!!review.picks?.includes(g)} onChange={on=>previewStyle(review.recipe!,on?[...review.picks!,g]:review.picks!.filter(x=>x!==g),review.target)} />)}
    <div className="edit-actions"><button className="button outline small" onClick={()=>setBefore(!before)}>{before?'Show draft':'Compare original'}</button>
    <button className="button primary small" disabled={review.picks?.length===0||review.matching} onClick={onApply}>{review.recipe?'Apply style':'Apply changes'}</button>
    {review.recipe&&<button className="button outline small" disabled={review.picks?.length===0||review.matching} onClick={onSaveAsNew}>Save as new edit</button>}</div>
    {review.recipe&&<small>Apply style keeps the draft in this edit. Save as new edit keeps both.</small>}
    <button className="text-button" onClick={()=>{stopMatching();onDismiss()}}>Dismiss preview</button>
  </div>
}
