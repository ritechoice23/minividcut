import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Time the production reader, compositor and encoder. Exclude native audio and disk I/O.
const dir = mkdtempSync(join(tmpdir(), 'edit-bench-'))
let browser, server
try {
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=size=1920x1080:rate=30:duration=40','-c:v','libx264','-preset','ultrafast','-g','60','-movflags','faststart',join(dir,'fixture.mp4')])
  writeFileSync(join(dir,'bench.html'), '<!doctype html><link rel="icon" href="data:,"><title>Export test</title>')
  server = await createServer({configFile:false,cacheDir:join(dir,"cache"),optimizeDeps:{entries:["src/edit-export.ts"]}, publicDir:dir, server:{watch:null,hmr:false,host:'127.0.0.1',port:0}})
  await server.listen()
  setTimeout(()=>browser?.close(),300000).unref()
  browser = await chromium.launch({channel:'chrome',headless:true})
  const page = await browser.newPage()
  await page.goto(server.resolvedUrls.local[0]+'bench.html')
  page.on('console', msg => console.error(msg.text().slice(0,120)))
  for (const name of process.argv.slice(2).length ? process.argv.slice(2) : ['reverse','key','cuts']) {
    console.log(await page.evaluate(async name => {
      const D = await import('/src/edit-doc.ts')
      const {exportEdit} = await import('/src/edit-export.ts')
      if(name==='vision'){
        const {surfacePicture}=await import('/src/edit-surface.ts')
        const {clonePatch}=await import('/src/edit-vision.ts')
        const input=document.createElement('canvas')
        input.width=160;input.height=90
        const ctx=input.getContext('2d',{willReadFrequently:true})
        ctx.fillStyle='green';ctx.fillRect(0,0,160,90)
        ctx.fillStyle='red';ctx.fillRect(62,32,20,20)
        clonePatch(ctx,60,30,24,24,{x:20,y:50})
        if(ctx.getImageData(70,42,1,1).data[0])throw Error('Texture repair failed')
        const output=surfacePicture(input,[{x:.25,y:.2},{x:.8,y:.1},{x:.7,y:.9},{x:.1,y:.7}])
        ctx.clearRect(0,0,160,90);ctx.drawImage(output,0,0)
        if(!ctx.getImageData(80,45,1,1).data[1]||ctx.getImageData(0,0,1,1).data[3])throw Error('Perspective mapping failed')
        return {name,passed:true}
      }
      let frames = 0, encoded
      window.__TAURI_INTERNALS__ = {
        convertFileSrc: path => path,
        invoke: async (command,args,options) => {
          if(command==='probe_media') return {bytes:42,modified:1}
          if(command==='edit_export_start') { encoded=args.encoded; frames=0 }
          if(command==='edit_export_frame') frames+=Number(options.headers.frames)
        }
      }
      const {doc,id}=D.addMedia({...D.newEdit({id:name,name,now:1}),format:'landscape'},
        {kind:'video',name:'fixture',path:location.origin+'/fixture.mp4',duration:40,width:1920,height:1080})
      const base=D.placeMedia(doc,id,{track:doc.tracks[0].id,start:0}).doc.items.at(-1)
      const cases={
        resume:[[0,2,4,{}]],
        cuts:Array.from({length:150},(_,i)=>[i*.2,(i*7.3)%38,.2,{}]),
        key:[[0,1,4,{chroma:{color:'#00ff00',tolerance:30,softness:20},grade:{exposure:.25}}]],
        reverse:[[0,1,2,{reverse:true}],[2,1,1,{freeze:true}]]
      }
      const {FrameReader}=await import('/src/edit-reader.ts')
      const read=FrameReader.prototype.at
      if(name==='serial')FrameReader.prototype.at=function(t){return read.call(this,t)}
      const items=cases[name==='serial'?'cuts':name].map(([start,sourceStart,length,props],i)=>({...base,id:'i'+i,start,sourceStart,length,props}))
      if(name==='resume'){
        const controller=new AbortController()
        const settings={height:720,fps:30,range:{start:1,end:3},recover:true}
        const {FrameReader}=await import('/src/edit-reader.ts')
        const initial=FrameReader.prototype.at
        let first
        FrameReader.prototype.at=function(t){first??=t;return initial.call(this,t)}
        try{
          await exportEdit({...doc,items},controller.signal,s=>{if(s.percent>=60)controller.abort()},settings,'bench')
        }catch(error){if(!controller.signal.aborted)throw error}
        if(first!==3)throw Error('Wrong range start '+first)
        first=undefined
        await exportEdit({...doc,items},new AbortController().signal,()=>{},settings,'bench')
        FrameReader.prototype.at=initial
        if(frames!==60||!(first>3))throw Error('Expected a partial restart, got '+first+' with '+frames+' frames')
        return {name,frames,first}
      }
      if(name==='key'){
        const {gradePicture}=await import('/src/grade/render.ts')
        const input=document.createElement('canvas')
        input.width=64;input.height=32
        const ctx=input.getContext('2d')
        ctx.fillStyle='#00ff00';ctx.fillRect(0,0,32,32)
        ctx.fillStyle='#ff0000';ctx.fillRect(32,0,32,32)
        const result=gradePicture(input,64,32,items[0].props.grade,'probe',items[0].props.chroma).getContext('2d')
        if(result.getImageData(5,5,1,1).data[3]>5||result.getImageData(55,5,1,1).data[3]<250)throw Error('Wrong key alpha')
      }
      const t=performance.now()
      await exportEdit({...doc,items},new AbortController().signal,()=>{},undefined,'bench')
      FrameReader.prototype.at=read
      if(frames!==({serial:900,cuts:900,key:120,reverse:90})[name]) throw Error('Wrong frame count '+frames)
      return {name,frames,encoded,ms:Math.round(performance.now()-t)}
    },name))
  }
} finally {
  await browser?.close()
  await server?.close()
  rmSync(dir,{recursive:true,force:true})
}
