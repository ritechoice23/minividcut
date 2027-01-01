import { useEffect, useMemo, useRef, useLayoutEffect, useState } from 'react'
import { titleDrop, titleLook, titleSize } from './edit-title-styles.ts'
import { EditGuides } from './EditGuides'
import { snapToCentre, type Guide } from './edit-guides'
import { captionMap, outlineComing, paint } from './edit-canvas'
import { graphicOf } from './edit-graphics'
import { OutlineNote, useOutlines } from './edits/OutlineNote'
import { useEditFonts } from './styles/fonts'
import { CUE_SECONDS } from './edit-clock'
import { useDesignImages } from './DesignPreview'
import { isOverlay, isText, mediaById, type EditDocument, type Item } from './edit-doc'
import {position} from './edit-properties'
import {shownAt} from './edit-motion'
import {PathPoints} from './edits/PathPoints'
import type {Path} from './edit-path'
import {active, frameLayers} from './edit-render'
import { mediaUrl } from './edit-url'
import type { useEditPlayback } from './useEditPlayback'

const onItsWay = (video?: HTMLVideoElement) => !!video && !video.error && video.readyState < 2 && (video.seeking || video.networkState === HTMLMediaElement.NETWORK_LOADING)

export function EditCanvas({
  doc,
  playback,
  selected,
  onChange,
  onError,
  original, guide, resize, onPath,
}: {
  doc: EditDocument
  playback: ReturnType<typeof useEditPlayback>
  selected?: Item
  onChange: (x: number, y: number, done: boolean) => void
  onError: (s: string) => void
  original: boolean
  guide:Guide
  resize:(value:number,done:boolean)=>void
  onPath:(path:Path|undefined,done:boolean)=>void
}) {
  const [division,divide]=useState(50)
  const handle=useRef<{x:number;scale:number}|null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const images = useRef(new Map<string, HTMLImageElement>())
  const cues = useMemo(() => captionMap(doc), [doc])
  const artwork = useDesignImages(doc.items.flatMap(i => i.kind === 'clip' ? i.design ?? [] : []))
  const [loaded, refresh] = useState(0)
  const outlines = useOutlines(doc)
  const fonts = useEditFonts(doc)
  const { time, playing, align, players, register, onFrame } = playback
  const drag = useRef<{ x: number; y: number } | null>(null)
  const [centre, setCentre] = useState({ x: false, y: false })
  const props=(selected?shownAt(doc,selected,time).item.props:undefined)??{}
  const pos=position(props,0)
  const portrait = doc.format === 'portrait'
  const draw = (time: number) => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    // Footage that is moving to another place has no picture for a moment. What was drawn last stays until it has.
    if (frameLayers(doc, time).some(({ item }) => item.kind === 'clip' && onItsWay(players.current.get(item.id) as HTMLVideoElement | undefined))) return
    const source = (id: string) => images.current.get(id) ?? (players.current.get(id) as HTMLVideoElement | undefined)
    if (outlineComing(doc, time, source)) return
    paint(
      ctx,
      doc,
      time,
      source,
      cues, false, artwork.images,
    )
    if(original){
      ctx.save();ctx.beginPath();ctx.rect(0,0,ctx.canvas.width*division/100,ctx.canvas.height);ctx.clip()
      paint(ctx,doc,time,id=>images.current.get(id)??players.current.get(id) as HTMLVideoElement|undefined,cues,true,artwork.images)
      ctx.restore()
    }
  }
  const latest = useRef(draw)
  latest.current = draw
  useEffect(() => playing ? onFrame(at => latest.current(at)) : undefined, [playing, onFrame])
  // While it plays the clock draws every frame itself; this draws what changed in between, and everything while it stands still.
  useLayoutEffect(() => latest.current(time), [playing ? 0 : time, playing, doc, loaded, cues, players, original, division, artwork, outlines, fonts])
  return (
    <>
      {doc.items.map((i) => {
        if (isOverlay(i) || time < i.start - CUE_SECONDS || time > i.start + i.length + 1.55) return null
        const media = mediaById(doc, i.media)!
        const src = mediaUrl(media.previewPath || media.path)
        const fail = () => onError('Unable to preview ' + media.name + '. Check its location and codec.')
        if (i.kind === 'image')
          return (
            <img
              key={i.id}
              hidden
              alt=""
              crossOrigin="anonymous"
              src={src}
              onError={fail}
              ref={(el) => {
                if (el) images.current.set(i.id, el)
                else images.current.delete(i.id)
              }}
              onLoad={() => refresh((n) => n + 1)}
            />
          )
        const Tag = i.kind === 'clip' ? 'video' : 'audio'
        return (
          <Tag
            key={i.id}
            hidden
            ref={(el) => register(i.id, el)}
            src={src}
            loop={i.kind === 'audio' && i.loop}
            playsInline
            crossOrigin="anonymous"
            preload="auto"
            onLoadedMetadata={() => align(time, playing)}
            onLoadedData={() => refresh((n) => n + 1)}
            onSeeked={() => refresh((n) => n + 1)}
            onError={fail}
          />
        )
      })}
      <canvas
        ref={canvas}
        width={portrait ? 540 : 960}
        height={portrait ? 960 : 540}
        style={{ width: '100%', height: '100%', display: 'block', cursor: selected ? 'move' : 'default' }}
        onPointerDown={(e) => {
          if (!selected || selected.kind === 'audio') return
          const rect = e.currentTarget.getBoundingClientRect()
          drag.current = {
            x: e.clientX - (pos.x * rect.width) / 100,
            y: e.clientY - (pos.y * rect.height) / 100,
          }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          const rect = e.currentTarget.getBoundingClientRect()
          const clamp = (v: number) => Math.max(-100, Math.min(100, Math.round(v * 100)))
          const snapped = e.altKey
            ? { x: clamp((e.clientX - drag.current.x) / rect.width), y: clamp((e.clientY - drag.current.y) / rect.height), onX: false, onY: false }
            : snapToCentre(clamp((e.clientX - drag.current.x) / rect.width), clamp((e.clientY - drag.current.y) / rect.height))
          setCentre({ x: snapped.onX, y: snapped.onY })
          onChange(snapped.x, snapped.y, false)
        }}
        onLostPointerCapture={() => {
          drag.current = null
          setCentre({ x: false, y: false })
          onChange(0, 0, true)
        }}
      />
      <OutlineNote doc={doc} />
      <EditGuides guide={guide} portrait={portrait} centre={centre}/>
      {selected&&isText(selected)&&!graphicOf(props.sticker)?.back&&!titleLook(props.title).card&&active(selected,time)&&!original&&<div className="studio-bounds" style={{
        left:50+pos.x+'%',top:50+pos.y+titleDrop(props.title)+'%',
        width:Math.min(92,(props.sticker?2.2:selected.text.length*.7)*titleSize(props,doc.format)/480*(portrait?16/9:9/16)*100)+'%',
        height:titleSize(props,doc.format)*(props.sticker?2.3:1.25)/4.8+'%',transform:'translate(-50%,-50%) rotate('+pos.rotation+'deg) scale('+pos.scale/100+')'}}>
        <button title="Scale overlay" aria-label="Scale overlay" onPointerDown={e=>{handle.current={x:e.clientX,scale:pos.scale};e.currentTarget.setPointerCapture(e.pointerId)}}
          onPointerMove={e=>{if(handle.current)resize(Math.max(5,Math.min(400,handle.current.scale+e.clientX-handle.current.x)),false)}}
          onLostPointerCapture={()=>{handle.current=null;resize(0,true)}}
          onKeyDown={e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.stopPropagation();resize(Math.min(400,Math.max(5,pos.scale+(e.key==='ArrowRight'?2:-2))),false)}}}/>
      </div>}
      {selected?.props?.path&&!selected.props.follow&&!original&&!playing&&<PathPoints path={selected.props.path} aspect={portrait?9/16:16/9} onChange={onPath}/>}
      {original&&<>
        <div className="compare-guide" style={{left:division+'%'}}/>
        <input className="compare-slider" aria-label="Before and after divider" min={0} max={100} type="range" value={division} onChange={e=>divide(+e.target.value)}/>
        <span className="compare-label">Before</span><span className="compare-label after">After</span>
      </>}
      {!doc.items.length && <div className="edit-stage-empty">Add a video to get started</div>}
    </>
  )
}
