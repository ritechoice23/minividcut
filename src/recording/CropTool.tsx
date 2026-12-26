import { MOD } from '../shared/keys.ts'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { Check, RotateCcw, X } from 'lucide-react'
import { paint } from './client'
import { drag, drawRegion, FULL, isFull, shaped, stretch, type Edge } from './layout'
import { isScreen, type Rect, type Source } from './types'

const EDGES: Edge[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se']
type Shape = 'free' | 'layout' | '16:9' | '9:16' | '4:3' | '1:1'
const SHAPES: { id: Shape; label: string; ratio: number | null }[] = [
  { id: 'free', label: 'Free', ratio: null }, { id: 'layout', label: 'Match layout', ratio: null }, { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 }, { id: '4:3', label: '4:3', ratio: 4 / 3 }, { id: '1:1', label: 'Square', ratio: 1 },
]

/**
 * Shows everything a source delivers and lets one region of it be picked. Nothing reaches the
 * recording until Apply, so it can be used in the middle of a take.
 */
export function CropTool({ source, crop, space, onApply, onCancel }: {
  source: Source; crop: Rect
  /** Width over height of the place this source has in the layout, when it has one. */
  space: number | null
  onApply: (crop: Rect) => void; onCancel: () => void
}) {
  const screen = isScreen(source.kind)
  const canvas = useRef<HTMLCanvasElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const held = useRef<{ pointer: number; edge: Edge | 'move' | 'draw'; x: number; y: number; rect: Rect } | null>(null)
  const [rect, setRect] = useState(() => screen && isFull(crop) ? { x: .1, y: .1, w: .8, h: .8 } : crop)
  const [drawing, setDrawing] = useState(screen && isFull(crop))
  const [shape, setShape] = useState<Shape>('free')
  const [seen, setSeen] = useState(false)
  useEffect(() => paint('whole', picture => {
    const target = canvas.current
    if (!target) return
    if (target.width !== picture.width || target.height !== picture.height) { target.width = picture.width; target.height = picture.height }
    target.getContext('2d')?.drawImage(picture, 0, 0)
    setSeen(true)
  }), [])
  useEffect(() => { box.current?.focus() }, [])

  const [width, height] = [source.width || 16, source.height || 9]
  const ratioOf = (id: Shape) => id === 'layout' ? space : SHAPES.find(item => item.id === id)?.ratio ?? null
  // Regions are measured in shares of the source, so a shape in pixels has to be converted.
  const ratio = ratioOf(shape)
  const kept = ratio && ratio * height / width
  const choose = (id: Shape) => {
    setShape(id)
    const next = ratioOf(id)
    if (next) setRect(shaped(isFull(rect) ? FULL : rect, next * height / width))
  }

  const at = (event: PointerEvent) => {
    const bounds = area.current!.getBoundingClientRect()
    return { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height }
  }
  const grab = (event: PointerEvent, edge: Edge | 'move' | 'draw') => {
    if (event.button !== 0 || !seen) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    held.current = { pointer: event.pointerId, edge, ...at(event), rect }
  }
  const pull = (event: PointerEvent) => {
    const start = held.current
    if (!start || start.pointer !== event.pointerId) return
    const now = at(event)
    const [dx, dy] = [now.x - start.x, now.y - start.y]
    if (start.edge === 'move') setRect(drag(start.rect, 'move', dx, dy, false, false))
    else if (start.edge !== 'draw') setRect(stretch(start.rect, start.edge, dx, dy, kept))
    else if (Math.hypot(dx, dy) > .015) {
      // Dragging outside the region draws a new one from that corner.
      setRect(drawRegion(start.x, start.y, now.x, now.y, kept))
    }
  }
  const release = () => { if (held.current) setDrawing(false); held.current = null }
  const keys = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 10 : 1
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
    if (!dx && !dy) return
    event.preventDefault()
    setRect(event.ctrlKey || event.metaKey ? stretch(rect, dx ? 'e' : 's', dx / width, dy / height, kept) : drag(rect, 'move', dx / width, dy / height, false, false))
  }
  const pixels = `${Math.round(rect.w * width)} × ${Math.round(rect.h * height)}`
  const percent = (value: number) => `${value * 100}%`
  const pointer = { onPointerMove: pull, onPointerUp: release, onPointerCancel: release }

  return <div className="rec-crop" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onCancel() }
    if (event.key === 'Enter' && event.target === box.current && seen) onApply(rect)
  }}>
    <div className="rec-stage">
      <div ref={area} className="rec-crop-area" data-menu="crop" style={{ width: `min(100cqw - 24px, (100cqh - 24px) * ${width / height})`, aspectRatio: `${width} / ${height}` }}
        onPointerDown={event => grab(event, 'draw')} {...pointer}>
        <canvas ref={canvas} aria-hidden="true" />
        {!seen && <p className="rec-hint">Waiting for a picture…</p>}
        <div ref={box} className={drawing ? "rec-crop-box drawing" : "rec-crop-box"} tabIndex={0} role="group"
          aria-label={`Region ${pixels}. Arrow keys move it, ${MOD} with arrow keys resizes it, Enter applies it.`}
          style={{ left: percent(rect.x), top: percent(rect.y), width: percent(rect.w), height: percent(rect.h) }}
          onKeyDown={keys} onPointerDown={event => grab(event, drawing || isFull(rect) ? 'draw' : 'move')} {...pointer}>
          <span className="rec-crop-size">{pixels}</span>
          {EDGES.map(edge => <span key={edge} className={`rec-edge ${edge}`} aria-hidden="true" onPointerDown={event => grab(event, edge)} {...pointer} />)}
        </div>
      </div>
    </div>
    <div className="rec-crop-bar">
      <p><b>{screen ? 'Choose an area' : 'Crop'} · {source.label}</b>
        <small>{screen ? (drawing ? 'Drag anywhere to draw an area.' : 'Drag to move. Resize with the handles.') : 'Drag the box, or draw a new one. Only this part of the camera is recorded.'}</small></p>
      <span className="rec-mono">X {Math.round(rect.x * width)} · Y {Math.round(rect.y * height)} · {pixels}</span>
      <button type="button" className="ui-button" aria-pressed={drawing} onClick={() => setDrawing(!drawing)}>{drawing ? 'Move box' : 'Draw area'}</button>
      <button type="button" className="ui-button" disabled={isFull(rect)} onClick={() => { setRect(FULL); setShape('free') }}><RotateCcw size={15} /> Whole {screen ? 'screen' : 'picture'}</button>
      <button type="button" className="ui-button" onClick={onCancel}><X size={15} /> Cancel</button>
      <button type="button" className="ui-button primary" disabled={!seen} onClick={() => onApply(rect)}><Check size={15} /> Apply</button>
      <div className="ui-tabs" role="group" aria-label="Shape">
        {SHAPES.filter(item => item.id !== 'layout' || space).map(item => <button key={item.id} type="button" aria-pressed={shape === item.id} onClick={() => choose(item.id)}>{item.label}</button>)}
      </div>
    </div>
  </div>
}
