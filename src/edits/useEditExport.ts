import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { EditDocument } from '../edit-doc.ts'
import type { editCapabilities } from '../edit-capabilities.ts'
import { creditsText } from '../edit-credits'
import { exportEdit } from '../edit-export'
import type { ExportStage } from '../export-state'
import type { Preferences } from '../preferences'
import { message } from './edits-format.ts'

/** Exporting the open edit to a video file; pressed again while it runs, it cancels. */
export function useEditExport({ doc, able, preferences, pause, setNotice }: {
  doc: EditDocument | null
  able: ReturnType<typeof editCapabilities>
  preferences: Preferences
  pause: () => void
  setNotice: Dispatch<SetStateAction<string>>
}) {
  const [exporting,setExporting]=useState<ExportStage|null>(null)
  const controller=useRef<AbortController|null>(null)
  const render=async()=>{
    if(controller.current){if(exporting?.stage!=='canceling'){controller.current.abort();setExporting({stage:'canceling'})}return}
    if(!doc)return
    if(!able.renderer.on){setNotice(able.renderer.why);return}
    pause()
    const job=new AbortController()
    controller.current=job
    setExporting({stage:'rendering',percent:0})
    try{
      const path=await exportEdit(doc,job.signal,stage=>{if(!job.signal.aborted)setExporting(stage)},{height:preferences.editResolution,fps:preferences.editFps,...(preferences.editLoudness?{loudness:preferences.editLoudness}:{})})
      if(path){
        const credits=creditsText(doc)
        let saved=false
        if(credits){try{await invoke('write_credits',{video:path,text:credits});saved=true}catch{/* the export itself is done */}}
        setNotice('Exported to '+path+(saved?'. Credits for the sounds used are saved beside it.':credits?'. Some sounds in this edit need a credit; use Copy credits in the Audio shelf.':''))
      }
    }catch(error){setNotice(job.signal.aborted?'Export cancelled.':message(error))}
    finally{controller.current=null;setExporting(null)}
  }
  return { exporting, render }
}
