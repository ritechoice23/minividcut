import { useMemo, useRef, useLayoutEffect, useState } from 'react'
import { captionMap, paint } from './edit-canvas'
import { isText, mediaById, type EditDocument, type Item } from './edit-doc'
import { mediaUrl } from './edit-url'
import type { useEditPlayback } from './useEditPlayback'

export function EditCanvas({
  doc,
  playback,
  selected,
  onChange,
  onError,
  original,
}: {
  doc: EditDocument
  playback: ReturnType<typeof useEditPlayback>
  selected?: Item
  onChange: (x: number, y: number, done: boolean) => void
  onError: (s: string) => void
  original: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const images = useRef(new Map<string, HTMLImageElement>())
  const cues = useMemo(() => captionMap(doc), [doc])
  const [loaded, refresh] = useState(0)
  const { time, playing, align, players, register } = playback
  const drag = useRef<{ x: number; y: number } | null>(null)
  const portrait = doc.format === 'portrait'
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    paint(
      ctx,
      doc,
      time,
      (id) => images.current.get(id) ?? (players.current.get(id) as HTMLVideoElement | undefined),
      cues,
      original,
    )
  }, [time, doc, loaded, cues, players, original])
  return (
    <>
      {doc.items.map((i) => {
        if (isText(i) || time < i.start - 0.5 || time > i.start + i.length + 1.55) return null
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
            x: e.clientX - ((selected.props?.x ?? 0) * rect.width) / 100,
            y: e.clientY - ((selected.props?.y ?? 0) * rect.height) / 100,
          }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          const rect = e.currentTarget.getBoundingClientRect()
          const clamp = (v: number) => Math.max(-100, Math.min(100, Math.round(v * 100)))
          onChange(
            clamp((e.clientX - drag.current.x) / rect.width),
            clamp((e.clientY - drag.current.y) / rect.height),
            false,
          )
        }}
        onLostPointerCapture={() => {
          drag.current = null
          onChange(0, 0, true)
        }}
      />
      {!doc.items.length && <div className="edit-stage-empty">Add a video to get started</div>}
    </>
  )
}
