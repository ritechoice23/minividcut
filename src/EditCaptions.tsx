import { Choice } from './ui/controls'
import {useState} from 'react'
import {fixCue,setMediaTranscript,type EditDocument,type Media} from './edit-doc'
import {invoke,isTauri} from '@tauri-apps/api/core'
import {open,save} from '@tauri-apps/plugin-dialog'
import {parseSubtitles,toAss,toSrt} from './subtitles'
import {withTranslation} from './edit-translation'
import {type CaptionCue} from './captions'

export function EditCaptions({doc,media,commit}:{doc:EditDocument;media:Media;commit:(next:EditDocument)=>void}){
 const [query,search]=useState('')
 const [note,say]=useState('')
 const [open_,unfold]=useState(!media.transcript.length)
 const language=media.language??''
 const active=media.translations?.find(t=>t.language===language)
 const lines=active?.cues??media.transcript
 const change=(index:number,cue:CaptionCue,text:string)=>{
   if(!text.trim()||cue.text===text.trim())return
   const next=fixCue({...doc,media:doc.media.map(m=>m.id===media.id?{...m,transcript:lines}:m)},media.id,cue,text)
   const cues=next.media.find(m=>m.id===media.id)!.transcript
   commit(active?withTranslation(doc,media.id,language,cues):{...doc,media:doc.media.map(m=>m.id===media.id?{...m,transcript:m.transcript.map((c,k)=>index===k?cues[index]:c)}:m)})
 }
 const importFile=async()=>{
   say('')
   try{
     if(!isTauri())throw Error('Importing subtitles works in the desktop app.')
     const path=await open({title:'Choose a subtitle file',multiple:false,filters:[{name:'Subtitles',extensions:['srt','vtt','ass','ssa']}]})
     if(typeof path!=='string')return
     const cues=parseSubtitles(path,await invoke<string>('edit_read_subtitles',{path}))
     if(!cues.length)throw Error('No subtitles were found in that file.')
     const over=cues.filter(cue=>cue.start>=media.duration).length
     commit(setMediaTranscript(doc,media.id,cues.filter(cue=>cue.start<media.duration)))
     say(`Loaded ${cues.length-over} subtitle lines`+(over?`; ${over} after the end of the clip were left out.`:'.'))
   }catch(error){say(error instanceof Error?error.message:String(error))}
 }
 const exportFile=async(format:'srt'|'ass')=>{
   say('')
   try{
     if(!isTauri())throw Error('Saving subtitles works in the desktop app.')
     const path=await save({title:'Save subtitles',defaultPath:media.name.replace(/\.[^.]+$/,'')+'.'+format,filters:[{name:format==='ass'?'Advanced SubStation':'SubRip',extensions:[format]}]})
     if(!path)return
     await invoke('edit_subtitles',{path,text:format==='ass'?toAss(lines,doc.format):toSrt(lines)})
     say('Saved '+path)
   }catch(error){say(error instanceof Error?error.message:String(error))}
 }
 return <details className="studio-cues" open={open_} onToggle={e=>unfold(e.currentTarget.open)}><summary>Caption text · {lines.length} {lines.length===1?'line':'lines'}</summary>{open_&&<>
  <div className="reference-editor">
   <button type="button" className="button outline small" onClick={()=>void importFile()}>Import subtitles (SRT, VTT, ASS)</button>
   {!!lines.length&&<><button type="button" className="button outline small" onClick={()=>void exportFile('srt')}>Save as SRT</button><button type="button" className="button outline small" onClick={()=>void exportFile('ass')}>Save as ASS</button></>}
   {note&&<p className="edit-hint" role="status">{note}</p>}
  </div>
  <Choice label="Caption language" value={language} options={[{value:'',label:'Original'},...(media.translations??[]).map(t=>({value:t.language,label:t.language}))]}
    onChange={value=>commit({...doc,media:doc.media.map(m=>m.id===media.id?{...m,language:value}:m)})} />
  <input type="search" aria-label="Search captions" placeholder="Find captions" value={query} onChange={e=>search(e.target.value)}/>
  {lines.map((cue,j)=>cue.text.toLowerCase().includes(query.toLowerCase())&&<label key={language+j+cue.text}>
    {cue.start.toFixed(2)} – {cue.end.toFixed(2)} s
    <textarea defaultValue={cue.text} maxLength={200} onBlur={e=>change(j,cue,e.target.value)}/>
  </label>)}
 </>}</details>
}
