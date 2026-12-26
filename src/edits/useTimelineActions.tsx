import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { addText, addTrack, deleteItem, editDuration, findItem, moveItem, placeMedia, removeTrack, rippleDelete, type EditDocument, type Item, type TrackSwitch } from '../edit-doc.ts'
import { closeRun, type History } from '../edit-history.ts'
import { ACTIONS, runAction, type Args } from '../edit-actions'
import { placeTitle } from '../edit-workspace'
import { placePatch, stretchMove, useMove as moveProps } from '../edit-motion'
import type { Keys } from '../edit-keys'
import { copiedMove, copyMove } from './saved-moves.ts'
import type { Path } from '../edit-path'
import type { Level } from '../edit-levels.ts'
import { shiftItems, resizeItem, selectionIds } from '../edit-precision'
import { setProps } from '../edit-render'
import type { WordSelection } from '../EditLibrary'
import type { MediaPart } from '../media-drag.ts'
import { selectionRange } from '../transcript-edit.ts'
import { message } from './edits-format.ts'
import type { WordPick } from './edit-selection.ts'

/**
 * The changes the timeline, the toolbar, the canvas and the keys make to the edit the person is
 * looking at. Every one goes through `applyEdit`, so it amends a preview while one is open.
 */
export function useTimelineActions({ targetDoc, applyEdit, time, item, top, picked, words, selected, multi, chosenIds, setSelected, setMulti, setWordSelection, setNotice, hint, seek, history, endRun, select, reveal, targetTrack }: {
  /** The document an edit is computed against: the preview draft while one is open, else the saved doc. */
  targetDoc: () => EditDocument | null
  applyEdit: (next: EditDocument, label?: string, runKey?: string) => boolean
  time: number
  /** The selected item, as it is on screen. */
  item: Item | undefined
  /** The picture showing at the playhead. */
  top: Item | undefined
  picked: WordPick | null
  words: readonly { start: number; end: number; text: string }[]
  selected: string | null
  multi: string[]
  chosenIds: string[]
  setSelected: (id: string | null) => void
  setMulti: (ids: string[]) => void
  setWordSelection: Dispatch<SetStateAction<(WordSelection & { track: string }) | null>>
  setNotice: Dispatch<SetStateAction<string>>
  hint: (text: string) => void
  seek: (time: number) => void
  history: { current: History }
  endRun: () => void
  select: (id: string | null, more?: boolean) => void
  /** An item to bring the playhead to once playback has adopted the new duration. */
  reveal: { current: string | null }
  /** The track new things go onto. */
  targetTrack: (current: EditDocument) => string
}) {
  /** Runs an editor action on the edit the person is looking at. The one way buttons, keys, the palette and the assistant change the timeline. */
  const act = (id: string, args: Args = {}) => {
    const current = targetDoc()
    if (!current) return false
    try {
      const done = runAction(id, { doc: current, time, selection: chosenIds.length ? chosenIds : selected ? [selected] : [] }, args)
      const applied = applyEdit(done.doc, done.label)
      const fresh = done.doc.items.find(entry => !current.items.some(old => old.id === entry.id))
      if (applied && fresh && (id === 'add-shape' || id === 'add-element' || id === 'add-layer' || id === 'add-text')) { setSelected(fresh.id); setMulti([]) }
      if (applied && (id === 'delete' || id === 'delete-range')) { setSelected(null); setMulti([]) }
      return applied
    } catch (error) { setNotice(message(error)); return false }
  }
  /** The palette's way in: asks for any value an action needs that was not given. */
  const runAsked = (id: string, args: Args = {}) => {
    const action = ACTIONS.find(entry => entry.id === id)
    if (!action) return false
    if ((id === 'write-post' || id === 'make-thumbnail') && !Object.keys(args).length) { window.dispatchEvent(new Event('minividcut:post')); return true }
    const given: Args = { ...args }
    for (const param of action.params) {
      if (param.optional || given[param.name] !== undefined) continue
      const answer = window.prompt(param.hint + (param.choices ? ` (${param.choices.join(', ')})` : ''))
      if (answer === null || !answer.trim()) return false
      given[param.name] = param.type === 'number' ? Number(answer) : param.type === 'flag' ? /^(true|on|yes)$/i.test(answer.trim()) : answer.trim()
    }
    return act(id, given)
  }
  const split = () => {
    const target = item && time > item.start && time < item.start + item.length ? item : top
    if (target) act('split', { item: target.id })
  }
  const cutWords = () => {
    const current = targetDoc()
    if (!current || !picked) return
    const range = selectionRange(words, picked.anchor, picked.focus)
    if (!range) return
    setWordSelection(null)
    applyEdit(rippleDelete(current, range), 'Cut words')
    seek(range.start)
  }
  const remove = () => {
    const current = targetDoc()
    if (!current) return
    if (picked) { cutWords(); return }
    if (!selected || !findItem(current, selected)) return
    if(chosenIds.length>1){
      applyEdit({...current,items:current.items.filter(i=>!chosenIds.includes(i.id))}, 'Delete')
      setMulti([])
    }else applyEdit(deleteItem(current, selected), 'Delete')
    setSelected(null)
  }
  const insertText = () => {
    const current = targetDoc()
    if (!current) return
    const added = addText(current, { track: targetTrack(current), start: time })
    if (!added) return
    if (!applyEdit(added.doc, 'Text')) return
    setSelected(added.id)
  }
  const place = (mediaId: string, part?: MediaPart) => {
    const current = targetDoc()
    if (!current) return
    const placed = placeMedia(current, mediaId, { track: targetTrack(current), start: time, part })
    if (!placed) { setNotice('There is no room for that at the playhead. Move the playhead to a gap, unlock the track, or drop it on another track.'); return }
    if (!applyEdit(placed.doc, 'Place media')) return
    setSelected(placed.id)
    // Say where it went: the playhead inside footage pushes it after that footage.
    const at = placed.doc.items.find(entry => entry.id === placed.id)
    const name = placed.doc.media.find(entry => entry.id === mediaId)?.name ?? 'File'
    if (at) hint(`Added ${name} at ${at.start.toFixed(2)} s. The edit is now ${editDuration(placed.doc).toFixed(2)} s.`)
  }
  const dropMedia = useCallback((mediaId: string, track: string, start: number, title?: string, part?: MediaPart) => {
    const current = targetDoc()
    if (!current || current.tracks.find(t => t.id === track)?.locked) { hint('Unlock this track before dropping an item.'); return }
    const placed = title ? placeTitle(current, title, { track, start }) : placeMedia(current, mediaId, { track, start, part })
    if (!placed) { hint('That could not be placed there. Try the + on the file instead.'); return }
    if (!applyEdit(placed.doc, title ? 'Add text' : 'Place media')) return
    reveal.current = placed.id
    select(placed.id)
  }, [applyEdit, targetDoc, hint, select])
  const moveItem_ = useCallback((id: string, start: number, track: string, done: boolean) => {
    if (done) { history.current = closeRun(history.current); return }
    const current = targetDoc()
    if(!current)return
    const ids=selectionIds(current,multi.includes(id)?multi:[id])
    const source=findItem(current,id)
    if(source)applyEdit(ids.length>1?shiftItems(current,ids,start-source.start):moveItem(current,id,{start,track}),'Move','drag-'+id)
  }, [applyEdit,targetDoc,multi])
  const addTrack_ = useCallback(() => { const current = targetDoc(); const added = current && addTrack(current); if (added) applyEdit(added.doc,'Add track') }, [applyEdit,targetDoc])
  const removeTrack_ = useCallback((id: string) => { const current = targetDoc(); if (current) applyEdit(removeTrack(current, id),'Remove track'); setSelected(null) }, [applyEdit,targetDoc])
  const resizeItem_ = useCallback((id: string, edge: 'in' | 'out', at: number, done: boolean) => {
    if (done) { history.current = closeRun(history.current); return }
    const current = targetDoc()
    if (current) applyEdit(resizeItem(current, id, edge, at), 'Trim', `resize-${id}-${edge}`)
  }, [applyEdit, targetDoc])
  /** The volume line of a sound was changed on the timeline. */
  const shapeVolume_ = (id: string, levels: Level[] | undefined, done: boolean) => {
    if (done) { endRun(); return }
    const current = targetDoc()
    if (current) applyEdit(setProps(current, id, { levels }), 'Volume over time', 'levels-' + id)
  }
  /** The bar of a move was dragged on the timeline. */
  const stretchMove_ = (id: string, phase: 'in' | 'out', length: number, done: boolean) => {
    if (done) { endRun(); return }
    const current = targetDoc(), now = current && findItem(current, id)
    if (now) applyEdit(setProps(current, id, stretchMove(now, phase, length)), 'Move length', `move-${phase}-${id}`)
  }
  /** A keyframe was dragged on the timeline. */
  const moveKeys_ = (id: string, keys: Keys, done: boolean) => {
    if (done) { endRun(); return }
    const current = targetDoc()
    if (current) applyEdit(setProps(current, id, { keys }), 'Move keyframe', 'keys-' + id)
  }
  const copyMotion = (id: string) => {
    const current = targetDoc(), from = current && findItem(current, id)
    if (!from) return
    try { copyMove(from); hint('Copied how it moves. Select other items and paste the movement.') } catch (error) { setNotice(message(error)) }
  }
  const pasteMotion = (ids: readonly string[]) => {
    const current = targetDoc(), move = copiedMove()
    if (!current || !move) return
    const to = current.items.filter(other => ids.includes(other.id) && other.kind !== 'audio' && other.kind !== 'layer')
    if (!to.length) { setNotice('Select a picture, a text or a shape to paste the movement to.'); return }
    applyEdit(to.reduce((doc, other) => setProps(doc, other.id, moveProps(other, move)), current), 'Paste movement')
  }
  const adjustCanvas=(patch:{x?:number;y?:number;scale?:number;path?:Path},done:boolean)=>{
    if(done){endRun();return}
    const current=targetDoc()
    if(!current||!item)return
    const now=findItem(current,item.id)
    if(!now)return
    applyEdit(setProps(current,item.id,patch.path?{path:patch.path}:placePatch(current,now,time,patch)),'Canvas','canvas-'+item.id)
  }
  const toggleTrack=useCallback((id:string,key:TrackSwitch)=>{
    const current=targetDoc()
    if(current)applyEdit({...current,tracks:current.tracks.map(t=>t.id===id?{...t,[key]:!t[key]}:t)},'Track')
  },[applyEdit,targetDoc])
  return { act, runAsked, split, cutWords, remove, insertText, place, dropMedia, moveItem_, addTrack_, removeTrack_, resizeItem_, shapeVolume_, stretchMove_, moveKeys_, copyMotion, pasteMotion, adjustCanvas, toggleTrack }
}
