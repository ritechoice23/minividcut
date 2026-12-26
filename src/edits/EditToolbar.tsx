import { MOD } from '../shared/keys.ts'
import { ArrowLeftToLine, ArrowRightToLine, CopyPlus, FileText, Flag, FoldHorizontal, GanttChart, Keyboard, Link2, Magnet, Minus, Plus, Redo2, Scissors, Trash2, Type, Undo2 } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import type { EditDocument, Item } from '../edit-doc.ts'
import type { History } from '../edit-history.ts'
import type { Args } from '../edit-actions'
import type { TimelineView } from '../EditTimeline'
import type { Director } from '../useDirector'
import { PinChips } from '../EditDirector'
import { Range } from '../ui/controls'
import { MAX_TIMELINE_ZOOM } from '../timeline.ts'
import { ZOOM_STEP } from './edit-selection.ts'

/** The tools above the timeline. The toolbar element itself stays with the workspace. */
export function EditToolbar({ doc, screenDoc, item, top, selected, picked, chosenCount, history, pane, onPane, director, undo, redo, split, remove, act, insertText, snap, setSnap, view, setView, zoomBy, help, setHelp }: {
  doc: EditDocument
  screenDoc: EditDocument
  item: Item | undefined
  /** The picture showing at the playhead. */
  top: Item | undefined
  selected: string | null
  /** True when words are picked; Delete then cuts them. */
  picked: boolean
  chosenCount: number
  history: History
  pane: 'timeline' | 'transcript'
  onPane: (pane: 'timeline' | 'transcript') => void
  director: Director
  undo: () => void
  redo: () => void
  split: () => void
  remove: () => void
  act: (id: string, args?: Args) => boolean
  insertText: () => void
  snap: boolean
  setSnap: Dispatch<SetStateAction<boolean>>
  view: TimelineView
  setView: Dispatch<SetStateAction<TimelineView>>
  zoomBy: (factor: number) => void
  help: boolean
  setHelp: Dispatch<SetStateAction<boolean>>
}) {
  return <>
    <div className="pane-tabs" role="tablist" aria-label="Bottom pane">
      <button type="button" role="tab" aria-selected={pane==='timeline'} onClick={()=>onPane('timeline')}><GanttChart size={14} aria-hidden="true" /> Timeline</button>
      <button type="button" role="tab" aria-selected={pane==='transcript'} onClick={()=>{onPane('transcript');director.open('Transcript')}}><FileText size={14} aria-hidden="true" /> Transcript</button>
    </div>
    <span className="edit-head-bar" aria-hidden="true" />
    <button type="button" className="icon-button" aria-label="Undo" title={`Undo (${MOD} Z) · ${history.past.length} step${history.past.length === 1 ? '' : 's'} back`} disabled={history.past.length === 0} onClick={undo}><Undo2 size={16} aria-hidden="true" /></button>
    <button type="button" className="icon-button" aria-label="Redo" title={`Redo (${MOD} Shift Z)`} disabled={history.future.length === 0} onClick={redo}><Redo2 size={16} aria-hidden="true" /></button>
    <span className="edit-head-bar" aria-hidden="true" />
    <button type="button" className="tool-text" onClick={split} disabled={!top && !item} title="Split at the playhead (S)"><Scissors size={16} aria-hidden="true" /> Split</button>
    <button type="button" className="icon-button" aria-label={picked ? 'Cut the selected words' : 'Delete'} disabled={!selected && !picked} onClick={remove} title={picked ? 'Cut the selected words (Delete)' : 'Delete and close the gap (Delete)'}><Trash2 size={16} aria-hidden="true" /></button>
    {chosenCount>1&&<span className="edit-count" role="status">{chosenCount} selected</span>}
    <button type="button" className="icon-button" aria-label="Duplicate" title={`Duplicate (${MOD} D)`} disabled={!item}
      onClick={()=>act('duplicate')}><CopyPlus size={16} aria-hidden="true" /></button>
    <span className="edit-head-bar" aria-hidden="true" />
    <button type="button" className="icon-button" aria-label="Trim the start to the playhead" title="Trim the start to the playhead ([)" disabled={!item}
      onClick={()=>act('trim-start',{item:item!.id})}><ArrowLeftToLine size={16} aria-hidden="true" /></button>
    <button type="button" className="icon-button" aria-label="Trim the end to the playhead" title="Trim the end to the playhead (])" disabled={!item}
      onClick={()=>act('trim-end',{item:item!.id})}><ArrowRightToLine size={16} aria-hidden="true" /></button>
    <button type="button" className="icon-button" aria-label="Add a marker at the playhead" title="Add a marker at the playhead (M)" onClick={()=>act('add-marker')}><Flag size={16} aria-hidden="true" /></button>
    <button type="button" className="icon-button" aria-label="Add text at the playhead" title="Add text at the playhead (T)" onClick={insertText}><Type size={16} aria-hidden="true" /></button>
    <PinChips d={director} doc={screenDoc} />
    <div className="titlebar-space" />
    <button type="button" className="icon-button" aria-label="Snap to neighbours" aria-pressed={snap}
      title={snap ? 'Snapping is on' : 'Snapping is off'} onClick={() => setSnap(on => !on)}><Magnet size={16} aria-hidden="true" /></button>
    {item && chosenCount > 1 && <button type="button" className="icon-button" aria-label={item.link ? 'Unlink the selection' : 'Link the selection'} aria-pressed={!!item.link}
      title={item.link ? `Unlink them (${MOD} L)` : `Link them so they move together (${MOD} L)`} onClick={()=>act('link')}><Link2 size={16} aria-hidden="true" /></button>}
    <span className="edit-head-bar" aria-hidden="true" />
    <button type="button" className="icon-button" aria-label="Zoom out" title={`Zoom out (${MOD} and minus, or ${MOD} and scroll)`} disabled={view.zoom <= 1} onClick={() => zoomBy(1 / ZOOM_STEP)}><Minus size={16} aria-hidden="true" /></button>
    <Range label="Timeline zoom" min={0} max={1} step={.001} value={Math.log(view.zoom) / Math.log(MAX_TIMELINE_ZOOM)}
      onChange={level => setView(v => ({ ...v, zoom: Math.min(MAX_TIMELINE_ZOOM, Math.max(1, Math.exp(level * Math.log(MAX_TIMELINE_ZOOM)))) }))} />
    <button type="button" className="icon-button" aria-label="Zoom in" title={`Zoom in (${MOD} and plus, or ${MOD} and scroll)`} disabled={view.zoom >= MAX_TIMELINE_ZOOM} onClick={() => zoomBy(ZOOM_STEP)}><Plus size={16} aria-hidden="true" /></button>
    <button type="button" className="icon-button" aria-label="Fit the whole edit" title="Fit the whole edit" onClick={()=>setView({start:0,zoom:1})}><FoldHorizontal size={16} aria-hidden="true" /></button>
    <span className="edit-head-bar" aria-hidden="true" />
    <button type="button" className="icon-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" aria-expanded={help} onClick={()=>setHelp(open=>!open)}><Keyboard size={16} aria-hidden="true" /></button>
  </>
}

/** The list of keyboard shortcuts the ? button and key show. */
export function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  return <div className="edit-help" role="dialog" aria-label="Keyboard shortcuts">
      <strong>Shortcuts</strong>
      <dl>
        <dt>Space</dt><dd>Play or pause</dd>
        <dt>← →</dt><dd>Step 1 s (Shift 5 s)</dd>
        <dt>Home / End</dt><dd>Go to the start or end</dd>
        <dt>, and .</dt><dd>Step one frame</dd>
        <dt>↑ ↓</dt><dd>Go to the previous or next cut</dd>
        <dt>Page Up / Down</dt><dd>Go to the previous or next marker</dd>
        <dt>S</dt><dd>Split at the playhead</dd>
        <dt>T / M</dt><dd>Add text or a marker at the playhead</dd>
        <dt>[ and ]</dt><dd>Trim the start or end to the playhead</dd>
        <dt>Delete</dt><dd>Delete the selection, or cut picked words</dd>
        <dt>{MOD} A</dt><dd>Select everything except locked tracks</dd>
        <dt>{MOD} Z / {MOD} Shift Z</dt><dd>Undo / redo (not during a preview)</dd>
        <dt>Shift click</dt><dd>Extend a word or item selection</dd>
        <dt>{MOD} scroll, {MOD} + / −</dt><dd>Zoom the timeline ({MOD} 0 fits it)</dd>
        <dt>Right-click</dt><dd>What you can do with the thing under the pointer</dd>
        <dt>?</dt><dd>Show or hide this list</dd>
      </dl>
      <button type="button" className="text-button" onClick={onClose}>Close</button>
    </div>
}
