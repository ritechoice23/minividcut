import type { Director } from '../useDirector'
import { DEFAULT_TRANSITION, EFFECTS, findItem, isClip, isVisual, SHAPES, setTransition, toggleEffect, topVisualAt, TRANSITIONS, type EditDocument } from '../edit-doc.ts'
import { lookOf, placeTitle, setLook } from '../edit-workspace'
import { captionTargets } from '../edit-tiles'
import { exportSrt } from '../EditAnalysis'
import { findStyle, type Group, type Recipe } from '../edit-styles'
import { setProps } from '../edit-render'
import type { Args } from '../edit-actions'
import type { PickAsset } from '../EditShelf'
import { withCaptionStyle } from '../edit-caption-look'
import { captionScope } from './caption-scope'
import { graphicOf } from '../edit-graphics.ts'
import { message } from './edits-format.ts'

/**
 * What a tile picked in the library does: a style, a sound, a shape, a title, or a
 * transition, effect, caption look or filter for the selected picture (else the one showing).
 */
export function assetPicker({ run, doc, selected, time, wordTrack, scope, able, director, applyEdit, act, place, previewStyle, select, reveal, targetTrack, seek, hint, setLibrary, setNotice }: {
  run: Director['run']
  doc: EditDocument | null
  selected: string | null
  time: number
  /** The track whose words the captions and the SRT export use. */
  wordTrack: string
  /** The visual item the assistant is asked about, if one is selected. */
  scope: string | undefined
  able: { assistant: { on: boolean } }
  director: Director
  applyEdit: (next: EditDocument, label?: string) => boolean
  act: (id: string, args?: Args) => boolean
  place: (mediaId: string) => void
  previewStyle: (recipe: Recipe, picks?: Group[], target?: number) => void
  select: (id: string | null, more?: boolean) => void
  reveal: { current: string | null }
  targetTrack: (current: EditDocument) => string
  seek: (time: number) => void
  hint: (text: string) => void
  setLibrary: (shelf: undefined) => void
  setNotice: (text: string) => void
}): PickAsset {
  return (tab,label)=>{
    const active=run?.draft??doc
    if(!active)return
    const focus=findItem(active,selected)
    const apply=(draft:EditDocument)=>applyEdit(draft,label)
    if(tab==='Captions'&&label==='SRT'){void exportSrt(active,wordTrack).catch(e=>setNotice(message(e)));return}
    if(tab==='Styles'){const recipe=findStyle(label);if(recipe){if(able.assistant.on){setLibrary(undefined);director.style(recipe,scope)}else previewStyle(recipe)}return}
    if(tab==='Audio'){place(label);return}
    if(tab==='Shapes'){
      const kind=SHAPES.find(x=>x.label===label)?.kind
      if(kind)act('add-shape',{shape:kind})
      return
    }
    if(tab==='Elements'){
      if(act('add-element',{element:label})&&graphicOf(label)?.back)hint('It is behind everything. To see it behind a person, select their clip and use Remove the background under Cutout.')
      return
    }
    if(tab==='Text'){
      if(focus?.kind==='text'&&!focus.props?.sticker){
        apply(setProps(active,focus.id,{title:label}));return
      }
      const track=targetTrack(active)
      const added=placeTitle(active,label,{track,start:time})
      if(!added||!apply(added.doc))return
      reveal.current = added.id
      select(added.id)
      return
    }
    if(tab==='Captions'){
      const targets=new Set(captionTargets(active.items.filter(isClip).map(i=>i.id),focus?.id,captionScope()))
      if(!targets.size){hint('Put a video on the timeline first.');return}
      apply({...active,items:active.items.map(i=>isClip(i)&&targets.has(i.id)?{...i,props:withCaptionStyle(i.props,label)}:i)})
      hint(active.media.some(m=>m.transcript.length)?'':'Generate a transcript for this video to see captions.')
      return
    }
    const visual=focus&&isVisual(focus)?focus:topVisualAt(active,time)
    if(!visual){hint('Select a picture on the timeline first.');return}
    select(visual.id)
    if(tab==='Transitions'){
      const entry=TRANSITIONS.find(x=>x.label===label)
      if(!active.items.some(i=>i.track===visual.track&&isVisual(i)&&Math.abs(i.start+i.length-visual.start)<.001)){
        hint('Select the incoming shot at a cut between two pictures.');return
      }
      if(entry)apply(setTransition(active,visual.id,visual.transition?.kind===entry.kind?null:{kind:entry.kind,length:DEFAULT_TRANSITION}))
      seek(visual.start)
    }else if(tab==='Effects'){
      const entry=EFFECTS.find(x=>x.label===label)
      if(entry)apply(toggleEffect(active,visual.id,entry.kind))
    }else apply(setLook(active,visual.id,lookOf(visual)===label?'':label))
  }
}
