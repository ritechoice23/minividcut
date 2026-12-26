import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { cleanEditName, editFileId, EDITS_KEY, metaOf, newEdit, parseEditList, removeEditMeta, upsertEditMeta, type EditDocument, type EditMeta } from '../edit-doc.ts'
import { closeRun, commitStep, emptyHistory, sameContent, stepBack, stepForward, type History } from '../edit-history.ts'
import { forgetChat } from '../edit-chat.ts'
import { offerEarlier } from '../earlier-version.ts'
import { openSavedEdit } from '../edit-storage.ts'
import { forgetMissing } from '../edit-cache.ts'
import { datedName, uniqueName } from '../projects.ts'
import { addToSet } from '../agent-tools/videos.ts'
import { beforeClosing, closingWaitsFor } from '../closing.ts'
import { savedEditIds, store } from './edit-store.ts'

/**
 * The open edit and the list of edits: opening, starting, deleting, saving a moment after each
 * change, and the undo history every change goes through.
 */
export function useEditSession({ hint, hintRef, setNotice, onList, fresh }: {
  /** Says why a change was refused; cleared by the next change that goes through. */
  hint: (text: string) => void
  hintRef: { readonly current: string }
  setNotice: Dispatch<SetStateAction<string>>
  onList: (list: EditMeta[]) => void
  /** Clears the selection and the timeline view for a newly shown edit. Must keep its identity. */
  fresh: () => void
}) {
  const [list, setList] = useState<EditMeta[]>(() => parseEditList(localStorage.getItem(EDITS_KEY)))
  const [doc, setDoc] = useState<EditDocument | null>(null)
  const [saveState, saved] = useState('')
  const unsaved = useRef(new Map<string, EditDocument>())
  const [, bump] = useState(0)
  const docRef = useRef<EditDocument | null>(null)
  const history = useRef<History>(emptyHistory())
  const dirty = useRef(false)
  /** The last document written to disk, so a change that only touched `updatedAt` is not rewritten. */
  const lastSaved = useRef<EditDocument | null>(null)
  const loading = useRef(0)

  const show = useCallback((next: EditDocument | null) => { docRef.current = next; setDoc(next) }, [])

  /** Every change goes through here so it can be undone. A `key` joins a run of changes (a drag) into one. False when it was refused. */
  const commit = useCallback((next: EditDocument, key?: string) => {
    const current = docRef.current
    if (!current) return false
    const step = commitStep(history.current, current, next, key)
    if (!step) return true
    if ('refused' in step) {
      // A stale result belongs to an edit the person has left; say nothing.
      if (step.refused === 'overlap') hint('This edit creates overlapping or invalid items. Move them apart first.')
      else if (step.refused === 'locked') hint('Unlock the affected track first.')
      return false
    }
    history.current = step.history
    dirty.current = true
    show(step.doc)
    bump(value => value + 1)
    setNotice(shown => shown && shown === hintRef.current ? '' : shown)
    return true
  }, [show, hint])
  const endRun = useCallback(() => { history.current = closeRun(history.current) }, [])

  /** Rewrites the open edit and every step of its history alike, as arriving speech does; not an undoable step. */
  const rewrite = useCallback((fill: (snapshot: EditDocument) => EditDocument) => {
    const current = docRef.current
    if (!current) return
    const next = fill(current)
    if (next === current) return
    const { past, future } = history.current
    history.current = { ...history.current, past: past.map(fill), future: future.map(fill) }
    dirty.current = true
    show(next)
  }, [show])

  const travel = useCallback((move: typeof stepBack) => {
    const current = docRef.current
    if (!current) return
    const step = move(history.current, current)
    if (!step) return
    history.current = step.history
    dirty.current = true
    show(step.doc)
    bump(value => value + 1)
  }, [show])
  const undo = useCallback(() => travel(stepBack), [travel])
  const redo = useCallback(() => travel(stepForward), [travel])

  const flushPending = useCallback(() => {
    const current = docRef.current
    if (!current || !dirty.current) return
    dirty.current = false
    const written = lastSaved.current
    // A newer save still on its way would leave the disk behind what is shown.
    if (written && written.id === current.id && !unsaved.current.has(current.id) && sameContent(written, current)) { saved('Saved'); return }
    unsaved.current.set(current.id,current)
    saved('Saving…')
    void closingWaitsFor(store.save(current)).then(() => {
      lastSaved.current = current
      if(unsaved.current.get(current.id)===current)unsaved.current.delete(current.id)
      if(docRef.current===current)saved('Saved')
      setList(items => upsertEditMeta(items, metaOf(current)))
    }, error => {
      if(docRef.current===current){dirty.current=true;saved('Retry save')}
      setNotice('Unable to save '+current.name+'. '+(String(error).includes('disk is full')?'The disk is full. Free some space, then retry.':'Keep this window open and retry.'))
    })
  }, [])

  const open = useCallback(async (id: string) => {
    flushPending()
    const request = ++loading.current
    let opened = unsaved.current.get(id)??await store.load(id).catch(() => null)
    if (request !== loading.current) return
    const report = opened ? null : await store.inspect(id).catch(() => null)
    if (request !== loading.current) return
    if (!opened && report && !report.newer) {
      opened = await offerEarlier(editFileId(id), raw => openSavedEdit(raw, id), 'This edit').catch(() => null)
      if (request !== loading.current) return
    }
    if (!opened) {
      if (report?.newer) { setNotice('This edit was saved by a newer version of MiniVidCut. Update the app to open it. The file has not been changed.'); return }
      setNotice(report?.doc && report.dropped > 0
        ? `Unable to read this edit exactly: ${report.dropped} item${report.dropped === 1 ? '' : 's'} could not be read and ${report.dropped === 1 ? 'was' : 'were'} skipped. The saved file is preserved — nothing was overwritten.`
        : 'Unable to read this edit. The original file and list entry are preserved.')
      return
    }
    if(isTauri())await Promise.all(opened.media.flatMap(m=>[m.path,m.previewPath].filter(Boolean).map(path=>invoke('allow_asset',{path}).catch(()=>null))))
    if(request!==loading.current)return
    flushPending()
    history.current = emptyHistory()
    dirty.current = false

    fresh()
    setNotice('')
    dirty.current=unsaved.current.has(id)
    saved(dirty.current?"Retry save":"Saved")
    // Analysis of files this edit no longer holds is only taking up room.
    forgetMissing(localStorage, opened.media)
    show(opened)
  }, [show])

  // Repair missing list entries after an interrupted metadata write.
  useEffect(()=>{
    let stopped=false
    async function recover(){
      const ids=await savedEditIds()
      for(const id of ids){
        if(stopped)return
        if(list.some(m=>m.id===id)||!/^[A-Za-z0-9-]{1,59}$/.test(id))continue
        const recovered=await store.load(id).catch(()=>null)
        if(!stopped&&recovered)setList(items=>items.some(m=>m.id===id)?items:upsertEditMeta(items,metaOf(recovered)))
      }
    }
    void recover().catch(()=>setNotice('Could not check saved edits.'))
    window.addEventListener('pagehide',flushPending)
    const settled=beforeClosing(async()=>{
      flushPending()
      // An edit left behind after a failed save gets one more try.
      await Promise.allSettled([...unsaved.current.values()].filter(edit=>edit.id!==docRef.current?.id).map(edit=>store.save(edit).then(()=>{unsaved.current.delete(edit.id)})))
      if(docRef.current&&unsaved.current.has(docRef.current.id))await store.settled(docRef.current.id)
      return unsaved.current.size===0
    })
    // The last change is saved too when this screen fails and is taken away.
    return ()=>{stopped=true;settled();window.removeEventListener('pagehide',flushPending);flushPending()}
  },[flushPending])

  // The most recent edit opens first.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const first = parseEditList(localStorage.getItem(EDITS_KEY))[0]
    if (first) void open(first.id)
  }, [open])

  useEffect(() => {
    try { localStorage.setItem(EDITS_KEY, JSON.stringify(list)) } catch { /* the list is rebuilt from what is opened */ }
  }, [list])

  // Save a moment after the last change.
  useEffect(() => {
    if (!doc || !dirty.current) return
    const timer = window.setTimeout(flushPending, 400)
    return () => window.clearTimeout(timer)
  }, [doc])

  const startEdit = (name?: string, draft?: EditDocument) => {
    flushPending()
    const title = uniqueName(name || datedName('Edit'), list.map(item => item.name))
    const created = draft ? { ...draft, name: title } : newEdit({ id: crypto.randomUUID(), name: title, now: Date.now() })
    loading.current++
    history.current = emptyHistory()
    dirty.current = true
    fresh()
    saved('Saving…')
    show(created)
    setList(current => upsertEditMeta(current, metaOf(created)))
    return created
  }

  /** Deletes an edit; when it is the open one, the next in the list opens instead. */
  const removeEdit = async (id: string) => {
    if (docRef.current?.id === id) dirty.current = false
    try { await store.remove(id) } catch { setNotice('Unable to delete this edit.'); return }
    unsaved.current.delete(id)
    forgetChat(localStorage, id)
    const rest = removeEditMeta(list, id)
    setList(rest)
    if (docRef.current?.id === id) {
      if (rest[0]) void open(rest[0].id)
      else { loading.current++; show(null) }
    }
  }

  /** Saves a copy as an edit of its own and adds it to the list, without opening it. */
  const saveNew = async (copy: EditDocument) => {
    await store.save(copy)
    setList(items => upsertEditMeta(items, metaOf(copy)))
  }

  const names = useRef(list)
  names.current = list
  /** Saves a copy as an edit of its own, under a name no other edit has. */
  const saveVersion = async (draft: EditDocument, name: string) => {
    const now = Date.now()
    const copy = { ...draft, id: crypto.randomUUID(), name: uniqueName(cleanEditName(name) || draft.name, names.current.map(item => item.name)), createdAt: now, updatedAt: now }
    await saveNew(copy)
    names.current = upsertEditMeta(names.current, metaOf(copy))
    return { id: copy.id, name: copy.name }
  }
  /** The same, and listed as made from the recording it came from. */
  const saveVideo = async (draft: EditDocument, name: string) => {
    const made = await saveVersion(draft, name)
    addToSet(localStorage, draft.id, made.id)
    return made
  }

  // Keeps the home screen's list of edits in step with this one.
  useEffect(() => { onList(list) }, [list, onList])

  return { list, doc, docRef, saveState, history, show, commit, endRun, rewrite, undo, redo, flushPending, open, startEdit, removeEdit, saveNew, saveVersion, saveVideo }
}

export type EditSession = ReturnType<typeof useEditSession>
