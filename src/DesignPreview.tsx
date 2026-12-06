import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { captionDimensions } from './caption-artwork'
import { loadDesignImage } from './design-assets'
import { layoutDesign, paintDesign } from './design-artwork'
import { designLayerName, moveDesignLayer } from './design-layers'
import type { DesignBox, DesignLayer } from './design-layers'
import type { Format } from './preferences'

type ImageState = { image?: ImageBitmap; missing?: true }

export function useDesignImages(layers: readonly DesignLayer[]) {
  const files = layers.flatMap(layer => layer.kind === 'image' ? [layer.assetId] : [])
  const key = [...new Set(files)].sort().join(',')
  const [assets, setAssets] = useState<Record<string, ImageState>>({})
  useEffect(() => {
    let active = true
    const loaded: ImageBitmap[] = []
    setAssets({})
    for (const id of key ? key.split(',') : []) {
      void loadDesignImage(id, 720).then(image => {
        if (!active) { image.close(); return }
        loaded.push(image)
        setAssets(current => ({ ...current, [id]: { image } }))
      }, () => {
        if (active) setAssets(current => ({ ...current, [id]: { missing: true } }))
      })
    }
    return () => {
      active = false
      loaded.forEach(image => image.close())
    }
  }, [key])
  return useMemo(() => {
    const images = new Map<string, ImageBitmap>()
    const missing = new Set<string>()
    for (const [id, asset] of Object.entries(assets)) {
      if (asset.image) images.set(id, asset.image)
      if (asset.missing) missing.add(id)
    }
    return { images, missing }
  }, [assets])
}

type Props = {
  layers: readonly DesignLayer[]
  images: ReadonlyMap<string, ImageBitmap>
  format: Format
  selectedId?: string | null
  editable?: boolean
  onSelect?: (id: string) => void
  onChange?: (layer: DesignLayer) => void
}

type Drag = {
  layer: DesignLayer
  box: DesignBox
  x: number
  y: number
  width: number
  height: number
  resize: boolean
}

export const DesignPreview = memo(function DesignPreview({ layers, images, format, selectedId, editable, onSelect, onChange }: Props) {
  const surface = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [pending, setPending] = useState<DesignLayer | null>(null)
  const [boxes, setBoxes] = useState<{ id: string; name: string; box: DesignBox }[]>([])
  const { width, height } = captionDimensions(format)
  useLayoutEffect(() => {
    const context = surface.current?.getContext('2d')
    if (!context) return
    const items = layoutDesign(context, layers.map(layer => editable && pending?.id === layer.id ? pending : layer), format, images)
    context.clearRect(0, 0, width, height)
    paintDesign(context, items)
    setBoxes(editable ? items.map(({ layer, box }) => ({ id: layer.id, name: designLayerName(layer), box })) : [])
  }, [editable, pending, layers, format, images, width, height])

  function begin(event: PointerEvent<HTMLButtonElement>, id: string, box: DesignBox, resize: boolean) {
    if (event.button !== 0 || !editable || !stage.current) return
    const layer = layers.find(item => item.id === id)
    if (!layer) return
    event.stopPropagation()
    event.preventDefault()
    onSelect?.(id)
    const rect = stage.current.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    // The stage stays mounted when selection moves to another layer.
    stage.current.setPointerCapture(event.pointerId)
    drag.current = { layer, box, x: event.clientX, y: event.clientY, width: rect.width, height: rect.height, resize }
  }

  function dragLayer(event: PointerEvent<HTMLDivElement>): DesignLayer | null {
    const start = drag.current
    if (!start) return null
    const dx = (event.clientX - start.x) / start.width
    const dy = (event.clientY - start.y) / start.height
    if (Math.abs(dx * start.width) + Math.abs(dy * start.height) < 3) return null
    if (start.resize) {
      const min = start.layer.kind === 'text' ? 0.03 : 0.02
      const max = start.layer.kind === 'text' ? 0.2 : 1
      const base = Math.max(start.box.width / width, 0.005)
      const size = Math.max(min, Math.min(max, start.layer.size * (1 + dx / base)))
      return { ...start.layer, size }
    }
    return moveDesignLayer(start.layer, (start.box.x + start.box.width / 2) / width + dx,
      (start.box.y + start.box.height / 2) / height + dy)
  }

  function end(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    if (!drag.current) return
    event.stopPropagation()
    const next = commit && editable ? dragLayer(event) : null
    drag.current = null
    setPending(null)
    if (next) onChange?.(next)
  }

  const selected = boxes.find(item => item.id === selectedId)
  const boxStyle = (box: DesignBox) => ({
    left: `${box.x / width * 100}%`, top: `${box.y / height * 100}%`,
    width: `${box.width / width * 100}%`, height: `${box.height / height * 100}%`,
  })
  return <div ref={stage} className="design-preview" onPointerMove={event => {
    if (!drag.current) return
    event.stopPropagation()
    setPending(dragLayer(event))
  }} onPointerUp={event => end(event, true)} onLostPointerCapture={event => end(event, false)}
      onPointerCancel={event => end(event, false)}>
    <canvas className="caption-artwork" ref={surface} width={width} height={height} aria-hidden="true" />
    {editable && boxes.map(({ id, name, box }) => <button key={id} type="button"
      className={`design-preview-target${id === selectedId ? ' selected' : ''}`} style={boxStyle(box)}
      aria-label={`Select ${name} in preview`} onClick={event => { event.stopPropagation(); onSelect?.(id) }}
      onPointerDown={event => begin(event, id, box, false)} />)}
    {editable && selected && <button className="design-resize" type="button" tabIndex={-1} aria-label="Drag to resize selected layer"
      style={{ left: `${(selected.box.x + selected.box.width) / width * 100}%`,
        top: `${(selected.box.y + selected.box.height) / height * 100}%` }}
      onPointerDown={event => begin(event, selected.id, selected.box, true)} />}
  </div>
})
