import type { FileOptions } from '../edit-render.ts'
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { videoDir } from '@tauri-apps/api/path'
import { open } from '@tauri-apps/plugin-dialog'
import { serializeEdit, type EditDocument } from '../edit-doc.ts'
import type { editCapabilities } from '../edit-capabilities.ts'
import { creditsText } from '../edit-credits'
import { exportEdit } from '../edit-export'
import { makeUploads, type Account, type PostChoice } from '../edit-upload.ts'
import type { ExportStage } from '../export-state'
import type { Preferences } from '../preferences'
import { message } from './edits-format.ts'
import { store } from './edit-store.ts'
import { addUploads, choose, startUploads } from './upload-store.ts'

export type EditExporter = ReturnType<typeof useEditExport>
/** What an edit looks and sounds like, without the words for posting it. The same twice means the same video. */
const contentOf = (edit: EditDocument, options: object) => JSON.stringify([serializeEdit({ ...edit, post: undefined, thumbs: undefined, lines: undefined, updatedAt: 0 }), options])

/** Exporting the open edit to a file or for posting, or several saved ones together. */
export function useEditExport({ doc, able, preferences, pause, setNotice }: {
  doc: EditDocument | null
  able: ReturnType<typeof editCapabilities>
  preferences: Preferences
  pause: () => void
  setNotice: Dispatch<SetStateAction<string>>
}) {
  const [exporting,setExporting]=useState<ExportStage|null>(null)
  /** Whether the export window is open. */
  const [shown,show]=useState(false)
  /** What the running export is for. */
  const [purpose,setPurpose]=useState<{edit:string;post:boolean}|null>(null)
  /** How the last export of an edit ended. */
  const [ended,setEnded]=useState<{edit:string;path?:string;text:string;bad?:boolean}|null>(null)
  const made=useRef<{content:string;path:string}|null>(null)
  const controller=useRef<AbortController|null>(null)
  useEffect(()=>{void startUploads()},[])
  /** Asked for the post text or a thumbnail: the window opens with posting on. */
  useEffect(()=>{const open=()=>{if(doc)choose(doc.id,{on:true});show(true)};window.addEventListener('minividcut:post',open);return()=>window.removeEventListener('minividcut:post',open)},[doc?.id])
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
            if(!job.signal.aborted)setExporting({stage:'rendering',percent:Math.floor((at*100+(stage.stage==='rendering'?stage.percent:stage.stage==='outlining'||stage.stage==='mastering'?0:99))/ids.length)})
          },options(),folder)
          if(path){done++;await saveCredits(edit,path)}
        }catch(error){if(!job.signal.aborted)failed.push(`${name}: ${message(error)}`)}
      }
      setNotice([job.signal.aborted?`Export cancelled. ${done} of ${ids.length} were finished.`:`Exported ${done} of ${ids.length} to ${folder}.`,...failed].join(' '))
    }catch(error){setNotice(message(error))}
    finally{controller.current=null;setExporting(null)}
  }
  const [paused,setPaused]=useState(false)
  const gate=useRef<{wait:Promise<void>;resume:()=>void}|null>(null)
  const resume=()=>{gate.current?.resume();gate.current=null;setPaused(false)}
  const hold=()=>{
    if(gate.current){resume();return}
    let release!:()=>void
    const wait=new Promise<void>(resolve=>{release=resolve})
    gate.current={wait,resume:release}
    setPaused(true)
  }
  const cancel=()=>{if(controller.current&&exporting?.stage!=='canceling'){resume();controller.current.abort();setExporting({stage:'canceling'})}}
  /** Runs one export. `work` gets the signal and gives back what to say; it says nothing when the person closed a window. */
  const run=async(edit:EditDocument,post:boolean,work:(job:AbortController)=>Promise<{path?:string;text:string}|undefined>)=>{
    if(controller.current){setNotice('Another export is still running. Export this one when it is done.');return}
    if(!able.renderer.on){setNotice(able.renderer.why);return}
    pause()
    const job=new AbortController()
    controller.current=job
    setEnded(null)
    setPurpose({edit:edit.id,post})
    setExporting({stage:'rendering',percent:0})
    try{
      const end=await work(job)
      if(end){setEnded({edit:edit.id,...end});setNotice(end.text)}
    }catch(error){
      const text=job.signal.aborted?'Export canceled.':message(error)
      setEnded({edit:edit.id,text,bad:!job.signal.aborted})
      setNotice(text)
    }finally{resume();controller.current=null;setExporting(null);setPurpose(null)}
  }
  const make=async(edit:EditDocument,job:AbortController,folder?:string,file?:FileOptions)=>{
    const settings={...options(),...file}
    const content=contentOf(edit,settings)
    const path=await exportEdit(edit,job.signal,stage=>{if(!job.signal.aborted)setExporting(stage)},settings,folder,()=>gate.current?.wait)
    if(path)made.current={content,path}
    return path
  }
  /** Exports this edit, saved or not, to a file the person picks. */
  const renderDraft=(edit:EditDocument,file?:FileOptions)=>run(edit,false,async job=>{
    const path=await make(edit,job,undefined,file)
    if(!path)return
    const credits=file?.copy?'':await saveCredits(edit,path)
    return {path,text:'Exported to '+path+(credits==='saved'?'. Credits for the sounds used are saved beside it.':credits?'. Some sounds in this edit need a credit; use Copy credits in the Audio panel.':'')}
  })
  /** Makes the video in the Videos folder, then sends it to the accounts that were picked. Words and accounts are the ones of the moment Post was pressed. */
  const post=(edit:EditDocument,choice:PostChoice,accounts:readonly Account[],thumbnail:(signal:AbortSignal)=>Promise<Uint8Array|undefined>)=>run(edit,true,async job=>{
    const bytes=await thumbnail(job.signal)
    job.signal.throwIfAborted()
    // The same video is not made twice: pressing Post after Save sends that file.
    const before=made.current?.content===contentOf(edit,options())?made.current.path:undefined
    const there=before&&(await invoke<boolean[]>('youtube_files_exist',{paths:[before]}).catch(()=>[false]))[0]
    const path=there?before:await make(edit,job,await videoDir())
    job.signal.throwIfAborted()
    if(!path)return
    const picture=bytes&&await invoke<string>('youtube_keep_thumbnail',bytes)
    // Stopped at the last moment still means stopped.
    job.signal.throwIfAborted()
    addUploads(makeUploads(edit,choice,accounts,{path,...(picture&&{picture}),batch:crypto.randomUUID(),now:Date.now()}))
    return {path,text:`Saved to ${path}.`}
  })
  return { paused, hold, exporting, purpose, ended, shown, show, cancel, renderAll, renderDraft, post }
}
