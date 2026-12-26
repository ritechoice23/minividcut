import { MOD } from '../shared/keys.ts'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent, ReactNode, RefObject } from 'react'
import {
  ArrowLeftRight, Circle, Crop, Expand, Maximize, Move, PanelLeft, PanelRight, RectangleHorizontal, RectangleVertical,
  RotateCcw, RotateCw, Square, SquareStack, Undo2, Video,
} from 'lucide-react'
import { paint } from './client'
import { canPan, capacity, drag, framingSlack, isFull, panBy, PRESETS, snap, type Guide, type Handle, type Preset, type Slack } from './layout'
import { Switcher } from './Switcher'
import { isPicture, type Session, type Tile } from './types'

const DIAGRAMS: Record<Preset, number[][]> = {
  solo: [[0, 0, 70, 42]],
  side: [[0, 0, 33, 42], [36, 0, 34, 42]],
  stacked: [[0, 0, 70, 19], [0, 22, 70, 20]],
  pip: [[0, 0, 70, 42], [43, 22, 24, 17]],
  spotlight: [[0, 0, 45, 42], [48, 0, 22, 20], [48, 22, 22, 20]],
  grid: [[0, 0, 33, 19], [36, 0, 34, 20], [0, 22, 34, 20], [36, 22, 34, 20]],
}

export type StageActions = {
  orient: (portrait: boolean) => void; choose: (preset: Preset) => void
  /** Shows one source by itself, and goes back to the layout. */
  alone: (id: string) => void; layout: () => void; swap: () => void; select: (id: string) => void
  /** `first` marks the start of a drag, so the whole drag is undone at once. */
  place: (tiles: Tile[], first: boolean) => void
  /** Moves the picture inside its tile, rather than the tile inside the frame. */
  pan: (id: string, panX: number, panY: number, first: boolean) => void
  undo: () => void; reset: () => void; raise: (id: string, forward: boolean) => void; round: (id: string, circle: boolean) => void
  hide: (id: string) => void; crop: (id: string) => void; expand: (id: string) => void; addCamera: () => void; share: () => void; reconnect: (id: string) => void; panel: (side: 'left' | 'right') => void
}

export function Stage({ session, portrait, preset, single, layoutName, order, tiles, selected, arranging, canUndo, setArranging, frame, cropper, actions }: {
  session: Session; portrait: boolean
  /** Empty once places were set by hand, or while one source is shown alone. */
  preset: Preset | null
  /** One source fills the frame. */
  single: boolean; layoutName: string
  order: string[]; tiles: Tile[]; selected: string | null
  arranging: boolean; canUndo: boolean; setArranging: (on: boolean) => void
  frame: RefObject<HTMLDivElement | null>
  /** The crop tool, which takes the place of the preview while it is open. */
  cropper: ReactNode; actions: StageActions
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const held = useRef<{ pointer: number; handle: Handle | 'pan'; x: number; y: number; tiles: Tile[]; id: string; moved: boolean; slack: Slack } | null>(null)
  const [guides, setGuides] = useState<Guide[]>([])
  useEffect(() => paint('', picture => {
    const target = canvas.current
    if (!target) return
    if (target.width !== picture.width || target.height !== picture.height) { target.width = picture.width; target.height = picture.height }
    target.getContext('2d')?.drawImage(picture, 0, 0)
  }), [])

  const { phase, output, sources } = session
  const setup = phase === 'setup'
  const label = (id: string) => sources.find(source => source.id === id)?.label ?? 'Source'
  const long = output.resolution * 16 / 9
  const size = portrait ? `${output.resolution} × ${long}` : `${long} × ${output.resolution}`
  const chosen = tiles.find(tile => tile.source === selected)
  const front = tiles.length > 1 && tiles.at(-1)?.source === selected

  /** How much of this source is out of sight, which is what there is to drag through. */
  const slackOf = (tile: Tile) => {
    const source = sources.find(item => item.id === tile.source)
    return framingSlack(tile, { width: source?.width ?? 0, height: source?.height ?? 0 }, portrait)
  }
  const grab = (event: PointerEvent, tile: Tile, handle: Handle | 'pan') => {
    if (event.button !== 0) return
    const slack = slackOf(tile)
    // Arranging moves the tile. Otherwise dragging moves the picture inside it, when there
    // is anything to move.
    if (handle === 'pan' ? arranging || !canPan(slack) : !arranging) return
    actions.select(tile.source)
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    held.current = { pointer: event.pointerId, handle, x: event.clientX, y: event.clientY, tiles, id: tile.source, moved: false, slack }
  }
  const pull = (event: PointerEvent) => {
    const start = held.current
    const bounds = frame.current?.getBoundingClientRect()
    if (!start || start.pointer !== event.pointerId || !bounds) return
    if (!start.moved && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 3) return
    const first = !start.moved
    start.moved = true
    const tile = start.tiles.find(item => item.source === start.id)!
    // Shift moves the picture a fifth as far, for placing a face exactly.
    const fine = start.handle === 'pan' && event.shiftKey ? .2 : 1
    const [dx, dy] = [(event.clientX - start.x) / bounds.width * fine, (event.clientY - start.y) / bounds.height * fine]
    if (start.handle === 'pan') {
      const { panX, panY } = panBy(tile, start.slack, dx, dy)
      actions.pan(start.id, panX, panY, first)
      return
    }
    let rect = drag(tile.rect, start.handle, dx, dy, portrait, tile.circle)
    // Holding Alt places freely.
    if (start.handle === 'move' && !event.altKey) {
      const snapped = snap(rect, start.tiles.filter(item => item !== tile).map(item => item.rect), portrait)
      rect = snapped.rect
      setGuides(snapped.guides)
    }
    actions.place(start.tiles.map(item => item === tile ? { ...item, rect } : item), first)
  }
  const release = () => { held.current = null; setGuides([]) }
  const keys = (event: KeyboardEvent, tile: Tile) => {
    const step = event.shiftKey ? .05 : .01
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
    if (!arranging) {
      // The same keys move the picture when the tiles themselves are not being arranged.
      const slack = slackOf(tile)
      if (!dx && !dy) return
      if (!canPan(slack)) return
      event.preventDefault()
      const { panX, panY } = panBy(tile, slack, dx, dy)
      actions.pan(tile.source, panX, panY, !event.repeat)
      return
    }
    if (dx || dy) {
      event.preventDefault()
      const rect = drag(tile.rect, event.ctrlKey || event.metaKey ? 'se' : 'move', dx, dy, portrait, tile.circle)
      actions.place(tiles.map(item => item === tile ? { ...item, rect } : item), !event.repeat)
    } else if (event.key === ']' || event.key === '[') actions.raise(tile.source, event.key === ']')
    else if (event.key === 'Delete') actions.hide(tile.source)
  }
  const explain = (id: Preset) => {
    const names = order.map(label)
    const left = names.slice(capacity(id))
    return names.length ? `Shows ${names.slice(0, capacity(id)).join(', ')}${left.length ? `. Hides ${left.join(', ')}` : ''}` : undefined
  }

  return <div data-menu="stage" className={`rec-center${arranging ? ' arranging' : ''}`} onKeyDown={event => {
    if (!arranging) return
    if (event.key === 'Escape') { event.stopPropagation(); setArranging(false) }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); event.stopPropagation(); actions.undo() }
  }}>
    <div className="rec-head-bar" inert={Boolean(cropper)}>
      <button type="button" className="ui-icon rec-drawer left" aria-label="Video, audio and live" title="Video, audio and live" onClick={() => actions.panel('left')}><PanelLeft size={16} /></button>
      <strong className={phase === 'recording' ? 'live' : phase === 'paused' ? 'held' : undefined} role="status">
        {phase === 'recording' ? '● Recording' : phase === 'paused' ? 'Paused' : session.live.on ? 'Not recording' : 'Live preview'}</strong>
      {session.live.on && <span className="rec-live-badge" role="status" title={`Streaming to ${session.live.destinations.filter(item => item.state === 'live').length} of ${session.live.destinations.filter(item => item.on).length}`}>LIVE</span>}
      <span className="rec-mono">{size}</span><i />
      <div className="ui-tabs" role="group" aria-label="Orientation">
        {[false, true].map(tall => <button key={String(tall)} type="button" aria-pressed={portrait === tall} disabled={!setup && portrait !== tall}
          title={setup ? undefined : 'Locked while recording'} onClick={() => actions.orient(tall)}>
          {tall ? <><RectangleVertical size={16} /> Portrait</> : <><RectangleHorizontal size={16} /> Landscape</>}</button>)}
      </div>
      <button type="button" className="ui-icon rec-expand" aria-label="Full screen preview" title="Full screen preview" onClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen()
        else void frame.current?.requestFullscreen()
      }}><Maximize size={16} /></button>
      <button type="button" className="ui-icon rec-drawer right" aria-label="Source and recording settings" title="Source and recording settings" onClick={() => actions.panel('right')}><PanelRight size={16} /></button>
    </div>
    {cropper}
    <div className="rec-stage" hidden={Boolean(cropper)}>
      <div ref={frame} className={`rec-frame${portrait ? ' portrait' : ''}`}>
        <canvas ref={canvas} hidden={!tiles.length} role="img" aria-label={`Preview of ${tiles.map(tile => label(tile.source)).join(', ')}`} />
        {!tiles.length && <div className="rec-empty">
          <Video size={30} aria-hidden="true" />
          <h2>{sources.some(source => isPicture(source.kind)) ? 'Every source is hidden' : 'Set up your recording'}</h2>
          <p>Use Add in Video to choose a video source.</p>
        </div>}
        {tiles.map(tile => {
          const source = sources.find(item => item.id === tile.source)
          const broken = source && (source.failure || source.status === 'lost') ? source : null
          const { x, y, w, h } = tile.rect
          const movable = !arranging && canPan(slackOf(tile))
          return <div key={tile.source} data-menu={`tile:${tile.source}`} className={`rec-tile${tile.circle ? ' circle' : ''}${selected === tile.source ? ' selected' : ''}`}
            style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}>
            <button type="button" className={`rec-tile-body${movable ? ' movable' : ''}`}
              aria-label={arranging
                ? `Move ${label(tile.source)}. Arrow keys move it and ${MOD} with arrow keys resizes it.`
                : movable ? `${label(tile.source)}. Drag to place the picture, or use the arrow keys.` : `Select ${label(tile.source)}`}
              onPointerDown={event => grab(event, tile, arranging ? 'move' : 'pan')} onPointerMove={pull} onPointerUp={release} onPointerCancel={release}
              onClick={() => actions.select(tile.source)} onDoubleClick={() => actions.crop(tile.source)} onKeyDown={event => keys(event, tile)} />
            {broken && <div className="rec-lost"><b>{broken.label} is off</b><span>{broken.failure?.message ?? 'No picture is arriving.'}</span>
              <button type="button" className="ui-button" onClick={() => actions.reconnect(broken.id)}><RotateCw size={14} /> Reconnect</button></div>}
            {arranging && selected === tile.source && (['nw', 'ne', 'sw', 'se'] as const).map(handle => <span key={handle} className={`rec-handle ${handle}`} aria-hidden="true"
              onPointerDown={event => grab(event, tile, handle)} onPointerMove={pull} onPointerUp={release} onPointerCancel={release} />)}
          </div>
        })}
        {guides.map(guide => <span key={guide.axis} className={`rec-guide ${guide.axis}`} style={{ [guide.axis === 'x' ? 'left' : 'top']: `${guide.at * 100}%` }} />)}
        {phase === 'countdown' && <div className="rec-countdown" role="timer" aria-live="assertive">{session.countdown || 1}</div>}
      </div>
    </div>
    {!cropper && <><Switcher sources={sources} tiles={tiles} single={single} layoutName={layoutName} arranging={arranging} show={actions.alone} layout={actions.layout} />
    <div className="rec-row rec-layout-head"><strong>Layout</strong><i />
      {arranging ? <>
        <button type="button" className="ui-link" disabled={!canUndo} onClick={actions.undo}><Undo2 size={16} /> Undo</button>
        <button type="button" className="ui-link" disabled={!chosen || tiles.length < 2} onClick={() => chosen && actions.raise(chosen.source, !front)}>
          <SquareStack size={16} /> {front ? 'Send back' : 'Bring forward'}</button>
        <button type="button" className="ui-link" disabled={!chosen} onClick={() => chosen && actions.round(chosen.source, !chosen.circle)}>
          {chosen?.circle ? <><Square size={16} /> Rectangle</> : <><Circle size={16} /> Circle</>}</button>
        <button type="button" className="ui-link" disabled={!chosen} title="Choose which part of this source is recorded" onClick={() => chosen && actions.crop(chosen.source)}><Crop size={16} /> Crop</button>
        <button type="button" className="ui-link" disabled={!chosen || isFull(chosen.rect)} title="Fill the whole frame, behind the others" onClick={() => chosen && actions.expand(chosen.source)}><Expand size={16} /> Expand</button>
        <button type="button" className="ui-link" onClick={actions.reset}><RotateCcw size={16} /> Reset</button>
      </> : <button type="button" className="ui-link" disabled={order.length < 2} onClick={actions.swap}><ArrowLeftRight size={16} /> {single ? 'Next source' : 'Swap sources'}</button>}
      <button type="button" className={`ui-link${arranging ? ' on' : ''}`} aria-pressed={arranging} disabled={!tiles.length} onClick={() => setArranging(!arranging)}>
        <Move size={16} /> {arranging ? 'Done' : 'Arrange'}</button>
    </div>
    <div className="rec-layouts" role="group" aria-label="Layout">
      {PRESETS.map(({ id, label: name }) => <button key={id} type="button" data-menu={`layout:${id}`} aria-pressed={preset === id} title={explain(id)} onClick={() => actions.choose(id)}>
        <span><svg viewBox="0 0 70 42" aria-hidden="true">{DIAGRAMS[id].map(([x, y, width, height]) =>
          <rect key={`${x} ${y} ${width}`} x={x} y={y} width={width} height={height} rx="4" />)}</svg></span>{name}</button>)}
    </div></>}
  </div>
}
