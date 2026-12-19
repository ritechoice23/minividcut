import { Choice } from './ui/controls'
import {useState} from 'react'
import {fixCue,type EditDocument,type Media} from './edit-doc'
import {withTranslation} from './edit-translation'
import {type CaptionCue} from './captions'

export function EditCaptions({doc,media,commit}:{doc:EditDocument;media:Media;commit:(next:EditDocument)=>void}){
 const [query,search]=useState('')
 const language=media.language??''
 const active=media.translations?.find(t=>t.language===language)
 const lines=active?.cues??media.transcript
 const change=(index:number,cue:CaptionCue,text:string)=>{
   if(!text.trim()||cue.text===text.trim())return
   const next=fixCue({...doc,media:doc.media.map(m=>m.id===media.id?{...m,transcript:lines}:m)},media.id,cue,text)
   const cues=next.media.find(m=>m.id===media.id)!.transcript
   commit(active?withTranslation(doc,media.id,language,cues):{...doc,media:doc.media.map(m=>m.id===media.id?{...m,transcript:m.transcript.map((c,k)=>index===k?cues[index]:c)}:m)})
 }
 if(!lines.length)return null
 return <details className="studio-cues"><summary>Edit caption text · {lines.length}</summary>
  <Choice label="Caption language" value={language} options={[{value:'',label:'Original'},...(media.translations??[]).map(t=>({value:t.language,label:t.language}))]}
    onChange={value=>commit({...doc,media:doc.media.map(m=>m.id===media.id?{...m,language:value}:m)})} />
  <input type="search" aria-label="Search captions" placeholder="Find captions" value={query} onChange={e=>search(e.target.value)}/>
  {lines.map((cue,j)=>cue.text.toLowerCase().includes(query.toLowerCase())&&<label key={language+j+cue.text}>
    {cue.start.toFixed(2)} – {cue.end.toFixed(2)} s
    <textarea defaultValue={cue.text} maxLength={200} onBlur={e=>change(j,cue,e.target.value)}/>
  </label>)}
 </details>
}
