import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import type { EditDocument } from '../edit-doc.ts'
import type { editCapabilities } from '../edit-capabilities.ts'
import { creditsText } from '../edit-credits'
import { exportEdit } from '../edit-export'
import type { ExportStage } from '../export-state'
import type { Preferences } from '../preferences'
import { message } from './edits-format.ts'
import { store } from './edit-store.ts'

/** Exporting the open edit, or several saved ones together. Pressed again while it runs, it cancels. */
export function useEditExport({ doc, able, preferences, pause, setNotice }: {
  doc: EditDocument | null
  able: ReturnType<typeof editCapabilities>
  preferences: Preferences
  pause: () => void
  setNotice: Dispatch<SetStateAction<string>>
}) {
  const [exporting,setExporting]=useState<ExportStage|null>(null)
  const controller=useRef<AbortController|null>(null)
  const options=()=>({height:preferences.editResolution,fps:preferences.editFps,...(preferences.editLoudness?{loudness:preferences.editLoudness}:{})})
  const saveCredits=async(edit:EditDocument,path:string)=>{
    const credits=creditsText(edit)
    if(!credits)return ''
    try{await invoke('write_credits',{video:path,text:credits});return 'saved'}catch{return 'unsaved'/* the export itself is done */}
  }
  /** Exports saved edits one after the other into a folder the person picks. One that fails does not stop the rest. */
  const renderAll=async(ids:readonly string[])=>{
    if(controller.current||!ids.length)return
    if(!able.renderer.on){setNotice(able.renderer.why);return}
    pause()
    const job=new AbortController()
    controller.current=job
    let done=0
    const failed:string[]=[]
    try{
      const folder=await open({directory:true,title:'Choose where to save the videos'})
      if(typeof folder!=='string')return
      setExporting({stage:'rendering',percent:0})
      for(const [at,id] of ids.entries()){
        if(job.signal.aborted)break
        let name='A video'
        try{
          const edit=await store.load(id)
          if(!edit)throw Error('it could not be read')
          name=edit.name
          await Promise.all(edit.media.map(media=>media.path&&invoke('allow_asset',{path:media.path}).catch(()=>null)))
          setNotice(`Exporting ${at+1} of ${ids.length}: ${name}`)
          const path=await exportEdit(edit,job.signal,stage=>{
            if(!job.signal.aborted)setExporting({stage:'rendering',percent:Math.floor((at*100+(stage.stage==='rendering'?stage.percent:99))/ids.length)})
          },options(),folder)
          if(path){done++;await saveCredits(edit,path)}
        }catch(error){if(!job.signal.aborted)failed.push(`${name}: ${message(error)}`)}
      }
      setNotice([job.signal.aborted?`Export cancelled. ${done} of ${ids.length} were finished.`:`Exported ${done} of ${ids.length} to ${folder}.`,...failed].join(' '))
    }catch(error){setNotice(message(error))}
    finally{controller.current=null;setExporting(null)}
  }
  const render=async()=>{
    if(controller.current){if(exporting?.stage!=='canceling'){controller.current.abort();setExporting({stage:'canceling'})}return}
    if(doc)await renderDraft(doc)
  }
  /** Exports this edit, saved or not. It never disturbs an export that is already running. */
  const renderDraft=async(edit:EditDocument)=>{
    if(controller.current){setNotice('Another export is still running. Export this one when it is done.');return}
    if(!able.renderer.on){setNotice(able.renderer.why);return}
    pause()
    const job=new AbortController()
    controller.current=job
    setExporting({stage:'rendering',percent:0})
    try{
      const path=await exportEdit(edit,job.signal,stage=>{if(!job.signal.aborted)setExporting(stage)},options())
      if(path){
        const credits=await saveCredits(edit,path)
        setNotice('Exported to '+path+(credits==='saved'?'. Credits for the sounds used are saved beside it.':credits?'. Some sounds in this edit need a credit; use Copy credits in the Audio shelf.':''))
      }
    }catch(error){setNotice(job.signal.aborted?'Export cancelled.':message(error))}
    finally{controller.current=null;setExporting(null)}
  }
  return { exporting, render, renderAll, renderDraft }
}
