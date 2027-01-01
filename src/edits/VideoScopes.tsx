import { useEffect, useRef, useState } from 'react'
import { Choice } from '../ui/controls'

export function VideoScopes(){
  const [mode,setMode]=useState('Off')
  const target=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const canvas=target.current
    if(!canvas || mode==='Off') return
    const sample=document.createElement('canvas')
    sample.width=256;sample.height=144
    const source=sample.getContext('2d',{willReadFrequently:true})!, ctx=canvas.getContext('2d')!
    const draw=()=>{
      const frame=document.querySelector<HTMLCanvasElement>('.edits-view:not([hidden]) .edit-stage canvas')
      if(!frame?.width||!frame.height)return
      source.drawImage(frame,0,0,256,144)
      const data=source.getImageData(0,0,256,144).data
      ctx.fillStyle='#101316';ctx.fillRect(0,0,256,160)
      ctx.fillStyle='#354046'
      for(let y=0;y<=160;y+=40)ctx.fillRect(0,Math.min(y,159),256,1)
      const bins=new Uint32Array(256)
      // Written straight into the pixels: a shape for each of these dots would hold up playback.
      const plot=ctx.getImageData(0,0,256,160),out=plot.data
      const dot=(x:number,y:number,r:number,g:number,b:number,alpha:number)=>{
        x=Math.round(x);y=Math.round(y)
        if(x<0||y<0||x>255||y>159)return
        const k=4*(y*256+x)
        out[k]+=alpha*(r-out[k]);out[k+1]+=alpha*(g-out[k+1]);out[k+2]+=alpha*(b-out[k+2])
      }
      for(let i=0;i<data.length;i+=4){
        const r=data[i],g=data[i+1],b=data[i+2],l=.2126*r+.7152*g+.0722*b
        if(mode==='RGB parade'){
          const x=(i/4)%256/3
          dot(x,159-r*159/255,255,80,85,.2)
          dot(x+85.33,159-g*159/255,85,255,125,.2)
          dot(x+170.67,159-b*159/255,100,150,255,.2)
        }else if(mode==='Histogram') bins[Math.round(l)]++
        else if(mode==='Waveform') dot((i/4)%256,159-l*159/255,150,255,196,.22)
        else dot(128+(b-l)*.32,80-(r-l)*.38,150,255,196,.22)
      }
      if(mode!=='Histogram')ctx.putImageData(plot,0,0)
      if(mode==='Histogram'){
        const max=Math.max(...bins)
        ctx.fillStyle='#96ffc4'
        bins.forEach((n,i)=>ctx.fillRect(i,160,1,-159*Math.sqrt(n/max)))
      }
      ctx.font='10px monospace'
      ctx.fillStyle='#fff'
      if(mode==='RGB parade'||mode==='Waveform'){
        for(let i=0;i<=4;i++)ctx.fillText(String(100-i*25),2,Math.max(10,Math.min(158,i*40+3)))
      }else if(mode==='Histogram'){
        for(const v of [0,64,128,192,255])ctx.fillText(String(v),Math.min(v,236),157)
      }else{
        ctx.strokeStyle='#999'
        ctx.beginPath();ctx.moveTo(128,0);ctx.lineTo(128,160);ctx.moveTo(0,80);ctx.lineTo(256,80);ctx.stroke()
        for(const [i,name] of ['R','Y','G','C','B','M'].entries()){
          const r=[1,1,0,0,0,1][i],g=[0,1,1,1,0,0][i],b=[0,0,0,1,1,1][i],l=.2126*r+.7152*g+.0722*b
          ctx.fillText(name,125+(b-l)*.32*191,83-(r-l)*.38*191)
        }
      }
    }
    draw()
    const timer=setInterval(draw,200)
    return ()=>clearInterval(timer)
  },[mode])
  return <>
    <Choice label="Video scopes" value={mode} options={['Off','Waveform','RGB parade','Histogram','Vectorscope'].map(value=>({value,label:value}))} onChange={setMode}/>
    {mode!=='Off'&&<><canvas aria-label={mode} width={256} height={160} ref={target} style={{width:'100%'}}/>
      <small>{mode==='RGB parade'?'R / G / B · 0–100%':mode==='Waveform'?'Rec. 709 luma · 0–100 IRE':mode==='Histogram'?'Luma · 0–255 · square root scale':'Rec. 709 · 75% targets'}</small></>}
  </>
}
