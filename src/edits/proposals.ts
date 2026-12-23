import type { Director } from '../useDirector'
import { editDuration, mediaById, type EditDocument, type EditMeta } from '../edit-doc.ts'
import { draftCopy, styleDraft, styleGroups, type Group, type Recipe } from '../edit-styles'
import { alignCuts, detectBeats } from '../edit-analysis'
import { uniqueName } from '../projects.ts'
import { message } from './edits-format.ts'
import type { Proposal } from './StyleReview'

/**
 * Previews that wait for a decision: a style drafted from the library, or a draft from analysis.
 * Made afresh each render, like the handlers they replace, so each reads that render's state.
 */
export function proposalActions({ doc, docRef, runRef, proposal, setProposal, setBefore, savingCopy, review, director, able, peaks, list, pause, seek, compare, commit, saveNew, open_, setNotice }: {
  doc: EditDocument | null
  docRef: { readonly current: EditDocument | null }
  runRef: { readonly current: Director['run'] }
  proposal: Proposal | null
  setProposal: (proposal: Proposal | null) => void
  setBefore: (before: boolean) => void
  /** Set while a styled draft is being saved as a new edit, so it is saved once. */
  savingCopy: { current: boolean }
  /** The proposal under review, when it belongs to the open edit. */
  review: Proposal | null
  director: Director
  able: { assistant: { on: boolean } }
  peaks: Record<string, number[]>
  list: EditMeta[]
  pause: () => void
  seek: (time: number) => void
  compare: (on: boolean) => void
  commit: (next: EditDocument) => void
  saveNew: (copy: EditDocument) => Promise<void>
  open_: (id: string) => Promise<void>
  setNotice: (text: string) => void
}) {
  const previewStyle=(recipe:Recipe,picks?:Group[],target?:number)=>{
    if(!doc||!doc.items.length){setNotice('Add footage to the timeline first.');return}
    const groups=styleGroups(doc,recipe)
    const chosen=picks??groups
    try{
      let draft=styleDraft(doc,recipe,chosen,target)
      let note=''
      const music=draft.items.find(i=>i.kind==='audio'&&!mediaById(draft,i.media)?.transcript.length)
      if(chosen.includes('Pacing')&&recipe.beats){
        const source=music?.kind==='audio'?mediaById(draft,music.media):undefined
        const beats=source?detectBeats(peaks[doc.id+':'+source.path]??[],source.duration):[]
        if(beats.length&&music?.kind==='audio'){
          draft=alignCuts(draft,beats.filter(t=>t>=music.sourceStart&&t<music.sourceStart+music.length*(music.props?.rate??1)).map(t=>music.start+(t-music.sourceStart)/(music.props?.rate??1)))
          note='Nearby cuts aligned to detected beats.'
        }else note='No reliable beat grid. Using shot timing.'
      }
      pause()
      setProposal({base:doc,draft,recipe,picks:chosen,groups,target,name:recipe.name,note})
      setBefore(false)

      if(!picks)seek(Math.min(1,editDuration(draft)/2))
    }catch(error){setNotice(message(error))}
  }
  /** Keeps the previewed draft in this edit. The default fate of every preview (Phase 4). */
  /**
   * Shows a ready draft as a preview. With the assistant on it becomes an ordinary director
   * run (one keep/discard/compare, editable by hand); without it the proposal panel is used.
   */
  const showDraft=(draft:EditDocument,name:string)=>{
    if(runRef.current){setNotice('Keep or discard the current preview first.');return}
    if(docRef.current!==doc||!doc){setNotice('Edit changed. Try again.');return}
    pause();compare(false);setBefore(false)
    if(able.assistant.on&&!review&&director.present(draft,name)){return}
    setProposal({base:doc,draft,name})
  }
  const applyProposalHere=()=>{
    if(!proposal)return
    if(proposal.base!==docRef.current){setProposal(null);setNotice('Edit changed. Preview discarded.');return}
    commit(proposal.draft)
    setProposal(null)
  }
  /** The older fate, kept as an explicit choice: save the styled draft as a new edit and open it. */
  const applyProposal=async()=>{
    if(!proposal||proposal.base!==docRef.current||savingCopy.current)return
    const {draft,recipe}=proposal
    if(!recipe){commit(draft);setProposal(null);return}
    savingCopy.current=true
    const name=uniqueName(recipe?.name??proposal.name,list.map(m=>m.name))
    const copy=draftCopy(draft,name,crypto.randomUUID(),Date.now())
    try{
      await saveNew(copy)
      if(docRef.current===proposal.base){setProposal(null);await open_(copy.id)}
    }catch{setNotice('Could not save the new edit. Your original is unchanged.')}
    finally{savingCopy.current=false}
  }
  return { previewStyle, showDraft, applyProposalHere, applyProposal }
}
