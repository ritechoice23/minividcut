import { editDuration, type EditDocument } from '../edit-doc.ts'
import type { Director } from '../useDirector'
import { preciseClock } from './edits-format.ts'

/** The labels of requests that rework the whole edit. */
const WHOLE_JOBS = ['Finish this video', 'Finish with a second look']

/**
 * What is asked of the assistant: keeping its preview, plain undo and redo, and anything
 * else passed to the director.
 */
export function useAssistantRequests({ docRef, run, scope, director, commit, undo, redo, setLibrary, saveVersion }: {
  docRef: { readonly current: EditDocument | null }
  run: Director['run']
  scope: string | undefined
  director: Director
  commit: (next: EditDocument) => void
  undo: () => void
  redo: () => void
  setLibrary: (shelf: undefined) => void
  /** Keeps a copy of an edit in the list of edits. */
  saveVersion: (doc: EditDocument, name: string) => Promise<unknown>
}) {
  const keep=()=>{
    if(!run||run.stream||run.before||docRef.current!==run.base)return
    const before=run.base
    commit(run.draft)
    if(docRef.current!==run.draft){director.report('No changes were kept. Check locks or discard the preview.');return}
    director.add('✓ Kept '+run.label+' · '+preciseClock(editDuration(run.draft)))
    director.finish()
    // Undo is gone once another edit is opened, so what a whole-video job started from is kept as well.
    if(WHOLE_JOBS.includes(run.label))void saveVersion(before,before.name+' (before)').catch(()=>{})
  }
  const requestEdit=(text:string)=>{
    setLibrary(undefined)
    const command=text.toLowerCase().trim().replace(/[.!?]+$/, '')
    if(run&&/^(apply|keep)( it| this| this edit| edit| changes| this cut)?$/.test(command)){
      if(run.stream||run.before)director.report('Finish the preview and return to the edited view before keeping it.')
      else keep()
      return true
    }
    if(!run&&(command==='undo'||command==='redo')){
      if(command==='undo')undo()
      else redo()
      return true
    }
    return director.ask(text,scope)
  }
  return { keep, requestEdit }
}
