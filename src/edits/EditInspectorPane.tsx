import { addFont } from '../styles/fonts'
import { graphicOf } from '../edit-graphics.ts'
import { useEffect, useRef, type ReactNode } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { ArrowDownToLine, ArrowUpFromLine, Music2, RotateCcw, Scissors, Trash2 } from 'lucide-react'
import { isLook, resetItem, resetTab, setLook, stackEffects, type InspectorTab } from '../edit-workspace'
import {
  DEFAULT_TRANSITION, isClip, isLayer, isShape, isText, isVisual, LAYER_EFFECTS, MAX_TRANSITION, mediaById, MIN_TRANSITION, moveItem, overhang, renameTrack,
  setTransition, SHAPES, TRANSITIONS, updateText, type EditDocument, type Item, type Track, type TransitionKind,
} from '../edit-doc.ts'
import { AnalyzeItem } from '../EditAnalysis'
import { EditInspector, InspectorTabs } from '../EditInspector'
import { EditDesign } from '../EditDesign'
import { effectStack } from '../edit-elements'
import { resizeItem } from '../edit-precision'
import { setProps } from '../edit-render'
import { channelAt, putKey } from '../edit-keys'
import type { Props } from '../edit-properties'
import { Keyed } from './KeyDiamond'
import type { Args } from '../edit-actions'
import type { MenuState } from '../ContextMenu'
import { Choice, Figure, Slider, Toggle } from '../ui/controls'
import { itemKind } from './edit-menus'
import { CaptionsHead, ItemHead, TrackHead, WholeEdit } from './PanelHead'
import { CaptionPanel } from './CaptionPanel'
import { hearItem } from './edit-store.ts'

/** The panel right of the player. It is headed by what it is about: the selected item, a track, the captions, or the whole edit. */
export function EditInspectorPane({ doc, screenDoc, item, currentTrack, trackIndex, time, inspecting, inspect, captioning, selectedCount, targetDoc, applyEdit, act, endRun, seek, playPart, split, remove, setMenu, preview }: {
  doc: EditDocument
  /** What is on screen: the preview draft while one is open, else the saved doc. */
  screenDoc: EditDocument | null
  item: Item | undefined
  currentTrack: Track | undefined
  trackIndex: number
  time: number
  inspecting: InspectorTab | undefined
  inspect: (tab: InspectorTab) => void
  /** The Captions library is open, so their settings belong here. */
  captioning: boolean
  selectedCount: number
  targetDoc: () => EditDocument | null
  applyEdit: (next: EditDocument, label?: string, runKey?: string) => boolean
  act: (id: string, args?: Args) => boolean
  endRun: () => void
  seek: (time: number) => void
  /** Plays a part once and goes back to where the playhead was. */
  playPart: (from: number, to: number) => void
  split: () => void
  remove: () => void
  setMenu: (menu: MenuState) => void
  /** Shows a draft from the item's quick analysis as a preview. */
  preview: (draft: EditDocument, name: string) => void
}): ReactNode {
  const clip = item && isClip(item) ? item.id : undefined
  const show = useRef(inspect)
  show.current = inspect
  useEffect(() => { if (captioning && clip) show.current('Captions') }, [captioning, clip])
  const captions = <CaptionPanel doc={screenDoc ?? doc} item={item} time={time} targetDoc={targetDoc} applyEdit={applyEdit} endRun={endRun} seek={seek} />
  const at = item ? Math.min(item.length, Math.max(0, time - item.start)) : 0
  const now = (name: string) => channelAt(item!, name, at) as number
  const animate = (props: Props, key?: string) => { const current = targetDoc(); if (current && item) applyEdit(setProps(current, item.id, props), 'Keyframe', key) }
  /** Changes the keyframe here of a property that has keyframes. False when it has none, so the setting itself is to be changed. */
  const put = (name: string, v: number | string) => { if (!item?.props?.keys?.[name]?.length) return false; animate({ keys: putKey(item.props.keys, name, { at, v }) }, item.id + name); return true }
  const moveTrack=(dir:number)=>{
    const current = targetDoc()
    if(!current||!currentTrack)return
    const at = current.tracks.findIndex(t=>t.id===currentTrack.id)
    if(at<0)return
    const tracks=[...current.tracks]
    const [moved]=tracks.splice(at,1)
    tracks.splice(at+dir,0,moved)
    applyEdit({...current,tracks},'Move track')
  }
  return <>
    {currentTrack&&<><TrackHead track={currentTrack} items={doc.items.filter(entry=>entry.track===currentTrack.id).length} /><div className="edit-panel-body edit-fields">
      <label>Name<input key={currentTrack.id} defaultValue={currentTrack.name} aria-label="Track name" onBlur={e=>{const current=targetDoc();if(current)applyEdit(renameTrack(current,currentTrack.id,e.target.value),'Rename track')}}/></label>
      <div className="edit-actions"><button type="button" className="button outline small" disabled={trackIndex===doc.tracks.length-1} onClick={()=>moveTrack(1)}>Move up</button>
      <button type="button" className="button outline small" disabled={trackIndex===0} onClick={()=>moveTrack(-1)}>Move down</button></div>
      <p className="edit-hint">A track higher up covers the ones below it.</p>
    </div></>}
    {!currentTrack&&!item&&(captioning?<><CaptionsHead /><div className="edit-panel-body edit-fields">{captions}</div></>
      :<WholeEdit doc={screenDoc ?? doc} onFormat={format=>act('set-format',{format})} onShow={seek} />)}
    {!currentTrack&&item && <aside className="edit-inspector" aria-label={itemKind(item)+' settings'}>
      <ItemHead doc={screenDoc ?? doc} item={item} count={selectedCount} />
      <InspectorTabs item={item} wanted={inspecting} choose={inspect} footer={tab => <>
        {!isText(item) && <button type="button" className="button outline small" onClick={split}><Scissors size={13} aria-hidden="true" /> Split here</button>}
        <button type="button" className="button outline small" onClick={remove}><Trash2 size={13} aria-hidden="true" /> Delete</button>
        <button type="button" className="icon-button" aria-label="Reset adjustments" title="Reset adjustments" aria-haspopup="menu" onClick={event => {
          const box = event.currentTarget.getBoundingClientRect()
          const undo = (change: (doc: EditDocument, id: string) => EditDocument) => { const current = targetDoc(); if (current) applyEdit(change(current, item.id), 'Reset') }
          setMenu({ x: box.left, y: box.top, title: 'Reset', items: [
            { label: `Reset ${tab}`, icon: <RotateCcw size={14} />, disabled: resetTab(screenDoc ?? doc, item.id, tab) === (screenDoc ?? doc), run: () => undo((current, id) => resetTab(current, id, tab)) },
            { label: 'Reset all adjustments', icon: <RotateCcw size={14} />, disabled: !item.props, run: () => undo(resetItem) },
          ] })
        }}><RotateCcw size={14} aria-hidden="true" /></button>
      </>}>{tab => <>
      {(time < item.start || time >= item.start + item.length) && <p className="edit-hint" role="status">
        The playhead is outside this {itemKind(item).toLowerCase()}, but changes here still go to it.{' '}
        <button type="button" className="text-button" onClick={() => seek(item.start)}>Go to its start</button></p>}
        {tab === 'Design' && item.kind === 'clip' && !!item.design?.length && <EditDesign key={doc.id+':'+item.id} layers={item.design} finish={endRun}
          change={(design,key) => {
            const current=targetDoc(); if(current)applyEdit({...current,updatedAt:Date.now(),items:current.items.map(i=>i.id===item.id?{...i,design}:i)},'Design',key)
          }} />}
        {tab === 'Timing' && (item.kind === 'clip' || (item.kind === 'audio' && !item.loop)) && <>
          <div className="ui-field"><span>Starts at (s)</span>
            <Figure label="Starts at, in seconds" value={item.start} min={0} decimals={2} step={0.1}
              onChange={start=>{const current=targetDoc();if(current)applyEdit(moveItem(current,item.id,{start,track:item.track}),'Move','start-'+item.id)}} />
          </div>
          <div className="ui-field"><span>Length (s)</span>
            <Figure label="Length in seconds" value={item.length} min={0.05} decimals={2} step={0.1}
              onChange={length=>{const current=targetDoc();if(current)applyEdit(resizeItem(current,item.id,'out',item.start+length),'Trim','length-'+item.id)}} />
          </div>
        </>}
        {tab === 'Timing' && item.kind === 'image' && <div className="ui-field"><span>Shown for (s)</span>
          <Figure label="Image duration in seconds" value={item.length} min={0.05} decimals={2} step={0.1}
            max={Math.min(3600,...doc.items.filter(i=>i.track===item.track && isVisual(i) && i.start>item.start).map(i=>i.start-item.start))}
            onChange={length=>{const current=targetDoc();if(current)applyEdit({...current,updatedAt:Date.now(),items:current.items.map(i=>i.id===item.id?{...i,length}:i)},'Length','length-'+item.id)}} />
        </div>}
        {tab === 'Timing' && item.kind === 'audio' && item.loop && <div className="ui-field"><span>Music starts at (s)</span>
          <Figure label="Music offset in seconds" value={item.sourceStart % mediaById(doc,item.media)!.duration} min={0}
            max={mediaById(doc,item.media)!.duration} decimals={2} step={0.1}
            onChange={sourceStart=>{const current=targetDoc();if(current)applyEdit({...current,updatedAt:Date.now(),items:current.items.map(i=>i.id===item.id?{...i,sourceStart}:i)},'Offset','offset-'+item.id)}} />
        </div>}
        {tab === 'Captions' && captions}
        {tab !== 'Motion' && <AnalyzeItem key={'quick'+item.id+tab} tab={tab} doc={screenDoc??doc} item={item} preview={preview}/>}
        {(tab === 'Text' || (tab === 'Parts' && graphicOf(item.props?.sticker)?.label)) && isText(item) && <>
          <label>{tab === 'Parts' ? 'Words on it' : 'Text'}<textarea rows={3} maxLength={200} value={item.text} onChange={event => {const current=targetDoc();if(current)applyEdit(updateText(current, item.id, { text: event.target.value }),'Text',`text-${item.id}`)}} onBlur={endRun} /></label>
          {item.props?.sticker==='Alpine stamp'&&<small className="edit-hint">The first line goes above the mountain and the second below it.</small>}
        </>}
        <EditInspector doc={screenDoc ?? doc} tab={tab} key={item.id} item={item} time={time} update={(props,key)=>{const current=targetDoc();if(current)applyEdit(setProps(current,item.id,props),'Inspector',key)}} seek={seek} show={playPart} several={selectedCount} finish={endRun}
          act={act} onFont={font=>{const current=targetDoc();if(current)applyEdit(setProps(addFont(current,font),item.id,{font:font.name}),'Font')}}
          hear={isTauri()&&(item.kind==='clip'||item.kind==='audio')?(enhance)=>hearItem(screenDoc??doc,item,time,enhance):undefined}
apply={(next,label)=>{applyEdit(next,label)}}
look={name=>{const current=targetDoc();if(current)applyEdit(setLook(current,item.id,name),'Color look')}}/>
        {tab === 'Motion' && <AnalyzeItem key={'quick'+item.id+tab} tab={tab} doc={screenDoc??doc} item={item} preview={preview}/>}
        {tab === 'Effects' && isVisual(item) && <>
          <fieldset className="effect-stack"><legend>Effects</legend>
            {effectStack(item).filter(entry => !isLook(entry.kind) || item.props?.fxOff?.includes(entry.kind) || item.props?.fx?.[entry.kind] !== undefined).map((entry, index, all) => <div key={entry.kind} className="effect-row">
              <Toggle label={entry.label} on={entry.on} onChange={on => act('set-effect-state', { item: item.id, kind: entry.kind, on })} />
              <span className="effect-tools">
                <button type="button" className="icon-button" aria-label={`Move ${entry.label} earlier`} title="Earlier in the stack" disabled={index === 0} onClick={() => act('move-effect', { item: item.id, kind: entry.kind, direction: 'earlier' })}><ArrowUpFromLine size={13} aria-hidden="true" /></button>
                <button type="button" className="icon-button" aria-label={`Move ${entry.label} later`} title="Later in the stack" disabled={index === all.length - 1} onClick={() => act('move-effect', { item: item.id, kind: entry.kind, direction: 'later' })}><ArrowDownToLine size={13} aria-hidden="true" /></button>
                <button type="button" className="icon-button" aria-label={`Remove ${entry.label}`} title="Remove this effect" onClick={() => act('set-effect', { item: item.id, kind: entry.kind, on: false })}><Trash2 size={13} aria-hidden="true" /></button>
              </span>
              <Keyed item={item} name={`fx-${entry.kind}`} at={at} update={animate}><Slider label="Strength" shown={Math.round((item.props?.keys?.[`fx-${entry.kind}`] ? now(`fx-${entry.kind}`) : entry.amount)) + '%'} min={0} max={100} step={1} value={(item.props?.keys?.[`fx-${entry.kind}`] ? now(`fx-${entry.kind}`) : entry.amount)} disabled={!entry.on}
                onChange={amount => put(`fx-${entry.kind}`, amount) || act('set-effect-state', { item: item.id, kind: entry.kind, amount })} /></Keyed>
            </div>)}
            <Choice bare label="Add an effect" value="" options={[{ value: '', label: 'Add an effect…' }, ...stackEffects.filter(entry => !item.effects.includes(entry.kind)).map(entry => ({ value: entry.kind as string, label: entry.label }))]}
              onChange={kind => { if (kind) act('set-effect', { item: item.id, kind, on: true }) }} />
          </fieldset>
        </>}
        {tab === 'Motion' && isVisual(item) && <>
          <fieldset disabled={item.start <= 0}><legend>Transition in</legend>
            <Choice bare label="Transition" value={item.transition?.kind ?? ''}
              options={[{ value: '', label: 'None (straight cut)' }, ...TRANSITIONS.map(entry => ({ value: entry.kind as string, label: entry.label }))]}
              onChange={value => {
                const kind = value as TransitionKind | ''
                const current=targetDoc(); if(current)applyEdit(setTransition(current, item.id, kind ? { kind, length: item.transition?.length ?? DEFAULT_TRANSITION } : null),'Transition')
              }} />
            {item.transition && <Slider label="Length" shown={item.transition.length.toFixed(1) + ' s'} min={MIN_TRANSITION} max={MAX_TRANSITION} step={0.1}
              value={item.transition.length} onChange={length => {const current=targetDoc();if(current)applyEdit(setTransition(current, item.id, { kind: item.transition!.kind, length }),'Transition',`transition-${item.id}`)}} />}
            {item.start <= 0 && <p className="edit-hint">Nothing comes before this picture.</p>}
          </fieldset>
        </>}
        {tab === 'Timing' && isText(item) && <>
          <div className="ui-field"><span>Starts at (s)</span>
            <Figure label="Starts at, in seconds" value={item.start} min={0} decimals={1} step={0.1}
              onChange={start => {const current=targetDoc();if(current)applyEdit(updateText(current, item.id, { start }),'Text',`start-${item.id}`)}} /></div>
          <div className="ui-field"><span>Shown for (s)</span>
            <Figure label="Shown for, in seconds" value={item.length} min={0.2} max={3600} decimals={1} step={0.1}
              onChange={length => {const current=targetDoc();if(current)applyEdit(updateText(current, item.id, { length }),'Text',`length-${item.id}`)}} />
            {overhang(doc, item) > 0.05 && <p className="edit-hint" role="status">This ends {overhang(doc, item).toFixed(1)} s after the last picture, so the edit runs {overhang(doc, item).toFixed(1)} s longer.</p>}</div>
        </>}
        {tab === 'Shape' && isShape(item) && <fieldset><legend>Shape</legend>
          <Choice bare label="Shape" value={item.shape} options={SHAPES.map(entry => ({ value: entry.kind as string, label: entry.label }))} onChange={shape => act('edit-shape', { item: item.id, shape })} />
          <Keyed item={item} name="fill" at={at} update={animate}><label className="studio-choice">Fill<input type="color" value={channelAt(item, 'fill', at) as string} onChange={event => put('fill', event.target.value) || act('edit-shape', { item: item.id, color: event.target.value })} /></label></Keyed>
          <Toggle label="Gradient" on={item.fill.kind === 'gradient'} onChange={on => act('edit-shape', { item: item.id, color2: on ? '#d28bff' : 'none' })} />
          {item.fill.kind === 'gradient' && <>
            <label className="studio-choice">Second color<input type="color" value={item.fill.to} onChange={event => act('edit-shape', { item: item.id, color2: event.target.value })} /></label>
            <Slider label="Angle" shown={Math.round(item.fill.angle) + '°'} min={-180} max={180} step={5} value={item.fill.angle} onChange={angle => act('edit-shape', { item: item.id, angle })} />
          </>}
          <Keyed item={item} name="width" at={at} update={animate}><Slider label="Width %" shown={String(Math.round(now('width')))} min={2} max={200} step={1} value={now('width')} onChange={width => put('width', width) || act('edit-shape', { item: item.id, width })} /></Keyed>
          <Keyed item={item} name="height" at={at} update={animate}><Slider label="Height %" shown={String(Math.round(now('height')))} min={2} max={200} step={1} value={now('height')} onChange={height => put('height', height) || act('edit-shape', { item: item.id, height })} /></Keyed>
          {(item.shape === 'polygon' || item.shape === 'star') && <Slider label={item.shape === 'star' ? 'Points' : 'Sides'} shown={String(item.sides)} min={3} max={12} step={1} value={item.sides} onChange={sides => act('edit-shape', { item: item.id, sides })} />}
          {item.shape === 'rectangle' && <Slider label="Rounded corners" shown={Math.round(item.corner) + '%'} min={0} max={50} step={1} value={item.corner} onChange={corner => act('edit-shape', { item: item.id, corner })} />}
          <Slider label="Outline" shown={String(Math.round(item.stroke?.width ?? 0))} min={0} max={40} step={1} value={item.stroke?.width ?? 0} onChange={outlineWidth => act('edit-shape', { item: item.id, outlineWidth })} />
          {item.stroke && <label className="studio-choice">Outline color<input type="color" value={item.stroke.color} onChange={event => act('edit-shape', { item: item.id, outline: event.target.value })} /></label>}
        </fieldset>}
        {tab === 'Effects' && isLayer(item) && <fieldset><legend>Effect layer</legend>
          <Choice bare label="Effect" value={item.effect} options={LAYER_EFFECTS.map(entry => ({ value: entry.kind as string, label: entry.label }))} onChange={effect => act('edit-layer', { item: item.id, effect })} />
          <Keyed item={item} name="amount" at={at} update={animate}><Slider label="Strength" shown={Math.round(now('amount')) + '%'} min={0} max={100} step={1} value={now('amount')} onChange={amount => put('amount', amount) || act('edit-layer', { item: item.id, amount })} /></Keyed>
          <p className="edit-hint">Changes everything beneath it on the timeline for as long as it lasts.</p>
        </fieldset>}
        {tab === 'Timing' && (isShape(item) || isLayer(item)) && <>
          <div className="ui-field"><span>Starts at (s)</span>
            <Figure label="Starts at, in seconds" value={item.start} min={0} decimals={1} step={0.1} onChange={start => act('move', { item: item.id, start })} /></div>
          <div className="ui-field"><span>Lasts (s)</span>
            <Figure label="Lasts, in seconds" value={item.length} min={0.2} max={3600} decimals={1} step={0.1} onChange={length => act('set-length', { item: item.id, length })} /></div>
        </>}
        {tab === 'Audio' && item.kind === 'audio' && <p className="edit-hint">{mediaById(doc, item.media)?.name}. Drag it on the timeline to place it; Delete removes it.</p>}
        {tab === 'Audio' && isClip(item) && !item.props?.muted && <div className="edit-actions">
          <button type="button" className="button outline small" title="Put this clip's sound on its own audio item" onClick={() => act('separate-audio', { item: item.id })}><Music2 size={13} aria-hidden="true" /> Separate audio</button>
        </div>}
      </>}</InspectorTabs>
    </aside>}
  </>
}
