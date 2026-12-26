import { memo, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Captions, Eye, EyeOff, Film, Layers, Lock, LockOpen, Music2, Plus, Type, Volume2, VolumeX, X } from 'lucide-react'
import { BENDS, SoundLane } from './SoundLane'
import { WordsLane } from './WordsLane'
import { MEDIA_DRAG, mediaUrl } from './edit-url.ts'
import { MEDIA_DROP, type MediaDrop, type MediaPart, TIMELINE_SPOT, type SpotQuestion } from './media-drag.ts'
import {
  editDuration, EFFECTS, isClip, isTimed, isOverlay, isText, isVisual, LAYER_EFFECTS, SHAPES, laneOf, mediaById, trackHasWords, trackWords, TRANSITIONS,
  type EditDocument, type Item, type Lane, type Media, type Track, type TrackSwitch,
} from './edit-doc.ts'
import { MAX_TIMELINE_ZOOM, panTimeline, snapTime, timelineWindow, zoomAround } from './timeline.ts'
import { stripShots } from './edit-film.ts'
import { useFilm } from './edits/useFilm.ts'
import { MoveBars } from './edits/MoveBars'
import { KeyMarks } from './edits/KeyMarks'
import type { Keys } from './edit-keys.ts'
import { VolumeLine } from './edits/VolumeLine'
import type { Level } from './edit-levels.ts'
import { played, sourceAt, sourceEnd } from './edit-time.ts'
import { markersOf, snapItem, snapPoints } from './edit-markers.ts'
import { rulerLabel } from './timeline-axis.ts'

export type TimelineView = { zoom: number; start: number }

/** Room left after the last item, in seconds, so there is always somewhere to drop the next one. */
const TAIL = 6
const MIN_SPAN = 10
const DRAG_FROM = 4
const SNAP_PIXELS = 7

/** The length of the axis the timeline draws: the edit plus room to add more. */
export const timelineTotal = (doc: EditDocument) => Math.max(MIN_SPAN, editDuration(doc) + TAIL)

/** What a shape or an effect layer is called on the timeline; undefined for anything else. */
const overlayName = (item: Item) => item.kind === 'shape' ? SHAPES.find(entry => entry.kind === item.shape)?.label : item.kind === 'layer' ? `${LAYER_EFFECTS.find(entry => entry.kind === item.effect)?.label} layer` : undefined
const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds))
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`
}
const MARKER_STATE = { todo: 'to do', ready: 'ready to check', approved: 'approved' } as const
const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]

type Props = {
  doc: EditDocument
  time: number
  view: TimelineView
  selected: string | null
  /** Items an AI preview changed, highlighted so the person can see (and grab) them. */
  changed?: ReadonlySet<string>
  /** The timeline range the latest AI step touched, drawn as a band on the ruler. */
  frame?: { at: number; until: number } | null
  /** Loudness per media id, drawn in the audio lanes. */
  peaks: Readonly<Record<string, readonly number[]>>
  /** 0 to 1 for each media being transcribed. */
  transcribing: Readonly<Record<string, number>>
  onView: (view: TimelineView) => void
  onSeek: (time: number) => void
  multi:string[]
  onTrack:(id:string)=>void
  onSelect: (id: string | null, more?:boolean) => void
  onMove: (id: string, start: number, track: string, done: boolean) => void
  /** Drags one edge of an item to a timeline time; `done` ends the gesture. */
  onVolume?: (id: string, levels: Level[] | undefined, done: boolean) => void
  onMoveLength?: (id: string, phase: 'in' | 'out', length: number, done: boolean) => void
  /** A keyframe was dragged to another time. */
  onKeys?: (id: string, keys: Keys, done: boolean) => void
  onResize?: (id: string, edge: 'in' | 'out', at: number, done: boolean) => void
  /** Media whose file is no longer where the edit remembers it, and the way to point it at the file again. */
  missing?: ReadonlySet<string>
  onRelink?: (media: string) => void
  /** A word picked on the captions lane (shift extends); absent when words cannot be picked here. */
  onPickWord?: (track: string, start: number, extend: boolean) => void
  /** The picked words as a time range on one track, shown selected on its captions lane. */
  picked?: { track: string; start: number; end: number } | null
  onDropMedia: (media: string, track: string, start: number, title?: string, part?: MediaPart) => void
  onToggle:(id:string,key:TrackSwitch)=>void
  /** Off when the magnet in the toolbar is released, so an item lands exactly where it is dropped. */
  snap: boolean
  onAddTrack: () => void
  onRemoveTrack: (id: string) => void
  onTranscribe: (media: string) => void
  /** A marker was double clicked (rename) or clicked with Alt (remove). */
  onMarker?: (id: string, what: 'rename' | 'remove') => void
  onMarkerMenu?: (id: string, event: React.MouseEvent) => void
  /** Items boxed in by a Shift drag across empty lane space. */
  onSelectMany?: (ids: string[]) => void
}

type Drag = { id: string; lane: Lane; startX: number; origin: number; moved: boolean }
type TrimDrag = { id: string; edge: 'in' | 'out' }

export const EditTimeline = memo(function EditTimeline(props: Props) {
  const { doc, time, view, selected, peaks, transcribing, snap, onView, onSeek, onSelect, onMove, onDropMedia, onAddTrack, onRemoveTrack, onTranscribe } = props
  const body = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  const drag = useRef<Drag | null>(null)
  const trimCtx = useRef<TrimDrag | null>(null)
  const scrub = useRef(false)
  /** The time an item being dragged is snapping to, drawn as a line. */
  const [snapLine, setSnapLine] = useState<number | null>(null)
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)

  const total = timelineTotal(doc)
  const win = timelineWindow(total, view.zoom, view.start)
  const span = win.span
  const pct = (t: number) => 100 * (t - win.start) / span
  const timeAt = (clientX: number) => {
    const box = body.current?.getBoundingClientRect()
    return box && box.width > 0 ? win.start + span * Math.min(1, Math.max(0, (clientX - box.left) / box.width)) : 0
  }

  useEffect(() => {
    const element = body.current
    if (!element) return
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    setWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [])

  // Ctrl and the wheel zoom around the pointer; Shift and the wheel (or a sideways wheel) pan.
  const latest = useRef({ view, total })
  latest.current = { view, total }
  useEffect(() => {
    const element = root.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      const { view: current, total: length } = latest.current
      const box = (body.current ?? element).getBoundingClientRect()
      const fraction = box.width > 0 ? Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) : 0
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        const zoom = Math.min(MAX_TIMELINE_ZOOM, Math.max(1, current.zoom * (event.deltaY < 0 ? 1.25 : 0.8)))
        const old = timelineWindow(length, current.zoom, current.start)
        const anchor = old.start + old.span * fraction
        onView({ zoom, start: zoom === 1 ? 0 : zoomAround(length, zoom, anchor, fraction) })
      } else if (current.zoom > 1 && (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))) {
        event.preventDefault()
        const amount = (event.shiftKey ? event.deltaY : event.deltaX) / Math.max(1, box.width)
        onView({ zoom: current.zoom, start: panTimeline(length, current.zoom, current.start, amount) })
      }
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [onView])

  const words = useMemo(() => Object.fromEntries(doc.tracks.map(track => [track.id, trackWords(doc, track.id)])), [doc])

  // ------------------------------------------------------------ pictures
  /** The visible part of each clip, with the moments its strip shows. */
  const strips = useMemo(() => new Map(doc.items.flatMap(item => {
    const media = isClip(item) ? mediaById(doc, item.media) : undefined
    const from = Math.max(item.start, win.start), to = Math.min(item.start + item.length, win.end)
    if (!isClip(item) || !media || to <= from) return []
    const [first, last] = item.props?.freeze ? [item.sourceStart, item.sourceStart]
      : item.props?.reverse ? [sourceEnd(item) - played(item.props, to - item.start), sourceEnd(item) - played(item.props, from - item.start)]
      : [sourceAt(item, from), sourceAt(item, to)]
    return [[item.id, stripShots({ path: media.path, duration: media.duration, from: first, to: last, width: (to - from) / span * width, reverse: item.props?.reverse })] as const]
  })), [doc, win.start, win.end, span, width])
  const film = useFilm(useMemo(() => [...strips.values()], [strips]))

  // -------------------------------------------------------------- pointers
  const scrubTo = (event: ReactPointerEvent) => onSeek(timeAt(event.clientX))
  const startScrub = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    scrub.current = true
    scrubTo(event)
  }
  const moveScrub = (event: ReactPointerEvent) => { if (scrub.current) scrubTo(event) }
  const endScrub = () => { scrub.current = false }

  const trackAt = (x: number, y: number, fallback: string) => {
    for (const element of document.elementsFromPoint(x, y)) {
      const track = element instanceof HTMLElement ? element.closest<HTMLElement>('[data-track]')?.dataset.track : undefined
      if (track) return track
    }
    return fallback
  }

  const startDrag = (event: ReactPointerEvent<HTMLElement>, item: Item) => {
    if (event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id: item.id, lane: laneOf(item), startX: event.clientX, origin: item.start, moved: false }
    onSelect(item.id,event.shiftKey||event.ctrlKey||event.metaKey)
  }
  const moveDrag = (event: ReactPointerEvent<HTMLElement>, item: Item) => {
    const state = drag.current
    if (!state || state.id !== item.id) return
    if (!state.moved && Math.abs(event.clientX - state.startX) < DRAG_FROM) return
    state.moved = true
    const box = body.current?.getBoundingClientRect()
    if (!box) return
    const shifted = state.origin + (event.clientX - state.startX) / box.width * span
    const threshold = snap ? SNAP_PIXELS / box.width * span : 0
    const hit = threshold ? snapItem(Math.max(0, shifted), item.length, snapPoints(doc, new Set([item.id]), time), threshold) : { start: Math.max(0, shifted), at: null }
    setSnapLine(hit.at)
    onMove(item.id, hit.start, trackAt(event.clientX, event.clientY, item.track), false)
  }
  const endDrag = (event: ReactPointerEvent<HTMLElement>, item: Item) => {
    const state = drag.current
    drag.current = null
    setSnapLine(null)
    if (!state || state.id !== item.id) return
    if (state.moved) onMove(item.id, item.start, item.track, true)
    else onSeek(timeAt(event.clientX))
  }

  // Edge handles: dragging one resizes the item (shorten, or extend into the source).
  const startTrim = (event: ReactPointerEvent<HTMLElement>, item: Item, edge: 'in' | 'out') => {
    if (event.button !== 0 || !props.onResize) return
    event.stopPropagation()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    trimCtx.current = { id: item.id, edge }
    onSelect(item.id)
  }
  /** The time under the pointer for a keyframe, kept to the playhead, a marker or an edge when one is near. */
  const keyTimeAt = (x: number, near: boolean) => {
    const wanted = timeAt(x), wide = body.current?.getBoundingClientRect().width
    const at = near && snap && wide ? snapTime(wanted, snapPoints(doc, new Set(), time), SNAP_PIXELS / wide * span) : wanted
    setSnapLine(near && at !== wanted ? at : null)
    return at
  }
  const moveTrim = (event: ReactPointerEvent<HTMLElement>, item: Item) => {
    const state = trimCtx.current
    if (!state || state.id !== item.id) return
    const wanted = timeAt(event.clientX)
    const box = body.current?.getBoundingClientRect()
    const threshold = snap && box ? SNAP_PIXELS / box.width * span : 0
    const at = threshold ? snapTime(wanted, snapPoints(doc, new Set([item.id]), time), threshold) : wanted
    setSnapLine(at !== wanted ? at : null)
    props.onResize?.(item.id, state.edge, at, false)
  }
  const endTrim = (item: Item) => {
    const state = trimCtx.current
    trimCtx.current = null
    setSnapLine(null)
    if (!state || state.id !== item.id) return
    props.onResize?.(item.id, state.edge, 0, true)
  }

  // A file dragged in from the library by pointer lands here as an event on the lane it was dropped on.
  const root = useRef<HTMLDivElement>(null)
  const landing = useRef({ timeAt, onDropMedia })
  landing.current = { timeAt, onDropMedia }
  useEffect(() => {
    const element = root.current
    if (!element) return
    const land = (event: Event) => {
      const { media, clientX, title, part } = (event as CustomEvent<MediaDrop>).detail
      const track = (event.target as HTMLElement).closest<HTMLElement>('.et-lane[data-track]')?.dataset.track
      if (track) landing.current.onDropMedia(media, track, landing.current.timeAt(clientX), title, part)
    }
    // Files dragged in from the computer ask where they are before they land.
    const answer = (event: Event) => {
      const question = (event as CustomEvent<SpotQuestion>).detail
      const track = (event.target as HTMLElement).closest<HTMLElement>('.et-lane[data-track]')?.dataset.track
      if (track) question.spot = { track, start: landing.current.timeAt(question.clientX) }
    }
    element.addEventListener(MEDIA_DROP, land)
    element.addEventListener(TIMELINE_SPOT, answer)
    return () => { element.removeEventListener(MEDIA_DROP, land); element.removeEventListener(TIMELINE_SPOT, answer) }
  }, [])

  const dropOver = (event: ReactDragEvent) => { if (event.dataTransfer.types.includes(MEDIA_DRAG)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } }
  const dropOn = (event: ReactDragEvent, track: string) => {
    const media = event.dataTransfer.getData(MEDIA_DRAG)
    if (!media) return
    event.preventDefault()
    onDropMedia(media, track, timeAt(event.clientX))
  }

  /** Ends a Shift drag: every block the box touches is selected. */
  const finishBox = () => {
    const area = box
    setBox(null)
    if (!area || !root.current) return
    const left = Math.min(area.x0, area.x1), right = Math.max(area.x0, area.x1), top = Math.min(area.y0, area.y1), bottom = Math.max(area.y0, area.y1)
    if (right - left < 4 && bottom - top < 4) return
    const ids = [...root.current.querySelectorAll<HTMLElement>('[data-item-id]')].filter(element => {
      const r = element.getBoundingClientRect()
      return r.right >= left && r.left <= right && r.bottom >= top && r.top <= bottom
    }).map(element => element.dataset.itemId!).filter((id, index, all) => all.indexOf(id) === index)
    props.onSelectMany?.(ids)
  }

  // ------------------------------------------------------------------ view
  const wanted = Math.max(4, width / 80)
  const step = STEPS.find(candidate => span / candidate <= wanted) ?? STEPS[STEPS.length - 1]
  const marks: number[] = []
  for (let at = Math.ceil(win.start / step) * step; at < win.end; at += step) marks.push(at)

  /** One item as a block on a lane, cut off at the edges of what is in view. */
  const block = (item: Item, lane: Lane, media: Media | undefined) => {
    const from = Math.max(item.start, win.start)
    const to = Math.min(item.start + item.length, win.end)
    if (to <= from) return null
    const sourceStart = 'sourceStart' in item ? sourceAt(item, from) : 0
    const slice = to - from
    return <div key={`${item.id}:${lane}`} data-item-id={item.id} role="button" tabIndex={0}
      aria-label={`${isText(item) ? `Text ${item.text}` : overlayName(item) ? overlayName(item) : `${media?.name ?? 'Item'}, ${clock(item.start)} to ${clock(item.start + item.length)}`}${props.changed?.has(item.id) ? ', changed by the AI preview' : ''}`}
      aria-pressed={(selected === item.id||props.multi.includes(item.id))}
      className={`et-block ${item.kind}${(selected === item.id||props.multi.includes(item.id)) ? ' on' : ''}${props.changed?.has(item.id) ? ' changed' : ''}${from > item.start ? ' cut-left' : ''}${to < item.start + item.length ? ' cut-right' : ''}`}
      style={{ left: `${pct(from)}%`, width: `${100 * slice / span}%` }}
      onPointerDown={event => startDrag(event, item)} onPointerMove={event => moveDrag(event, item)}
      onPointerUp={event => endDrag(event, item)} onPointerCancel={() => { drag.current = null }}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(item.id) } }}>
      {lane === 'video' && isClip(item) && media && <div className="et-film" aria-hidden="true">
        {(strips.get(item.id) ?? []).map((shot, index, all) => {
          const seen = film.picture(shot, Math.max(1, slice / all.length * 2))
          return <span key={index} style={{ width: `${100 / all.length}%` }}>{seen && <img draggable={false} alt="" src={seen} />}</span>
        })}
      </div>}
      {lane === 'video' && isClip(item) && media && !props.missing?.has(media.id) && film.trouble(media.path) && <button type="button" className="et-missing" title={film.trouble(media.path)}
        onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); film.again(media.path) }}>Frames can’t be read · Try again</button>}
      {lane === 'video' && item.kind === 'image' && media && <div className="et-film" aria-hidden="true"><span style={{ width: '100%' }}><img draggable={false} alt="" src={mediaUrl(media.path)} /></span></div>}
      {lane === 'audio' && media && peaks[media.id] && <SoundLane peaks={peaks[media.id]} duration={media.duration}
        view={{ start: sourceStart, end: 'sourceStart' in item ? sourceAt(item, to) : slice }} bend={'sourceStart' in item && item.props?.speeds ? Array.from({ length: BENDS + 1 }, (_, at) => sourceAt(item, from + slice * at / BENDS)) : undefined} range={{ start: 0, end: 0 }} highlight={false} loop={item.kind === 'audio' && item.loop} />}
      {lane === 'audio' && isTimed(item) && props.onVolume && !item.props?.muted && !item.props?.freeze && (selected === item.id || !!item.props?.levels?.length)
        && <VolumeLine item={item} from={from} to={to} onChange={(levels, done) => props.onVolume!(item.id, levels, done)} />}
      {lane !== 'audio' && props.onMoveLength && <MoveBars item={item} from={from} to={to} timeAt={timeAt} onChange={(phase, length, done) => props.onMoveLength!(item.id, phase, length, done)} />}
      {lane !== 'audio' && props.onKeys && <KeyMarks item={item} from={from} to={to} pixel={span / width} on={selected === item.id} timeAt={keyTimeAt} onKeys={(keys, done) => props.onKeys!(item.id, keys, done)} onSeek={onSeek} />}
      {props.onResize&&from<=item.start+0.001&&<span className="et-trim in" aria-hidden="true" onPointerDown={e=>startTrim(e,item,'in')} onPointerMove={e=>moveTrim(e,item)} onPointerUp={()=>endTrim(item)} onPointerCancel={()=>endTrim(item)} />}
      {props.onResize&&to>=item.start+item.length-0.001&&<span className="et-trim out" aria-hidden="true" onPointerDown={e=>startTrim(e,item,'out')} onPointerMove={e=>moveTrim(e,item)} onPointerUp={()=>endTrim(item)} onPointerCancel={()=>endTrim(item)} />}
      {media && props.missing?.has(media.id) && <button type="button" className="et-missing" title={`${media.name} was moved or deleted. Locate it again.`}
        onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); props.onRelink?.(media.id) }}>File missing · Relink</button>}
      <span className="et-name">
        {isText(item) ? item.text : overlayName(item) ?? (lane === 'audio' && isVisual(item) ? '' : media?.name)}
        {isVisual(item) && item.transition && <em title="Transition into this picture">{TRANSITIONS.find(entry => entry.kind === item.transition!.kind)?.label}</em>}
        {isVisual(item) && item.effects.map(effect => <em key={effect}>{EFFECTS.find(entry => entry.kind === effect)?.label}</em>)}
      </span>
    </div>
  }

  /** The same lock / hide / mute buttons, in the same order, on every lane that offers them. */
  const switches = (track: Track, keys: readonly ('locked' | 'hidden' | 'muted')[]) => keys.map(key => {
    const Icon = key === 'locked' ? (track.locked ? Lock : LockOpen) : key === 'hidden' ? (track.hidden ? EyeOff : Eye) : track.muted ? VolumeX : Volume2
    return <button key={key} className="et-x" title={key} aria-label={track.name + ' ' + key} aria-pressed={!!track[key]} onClick={() => props.onToggle(track.id, key)}><Icon size={13} /></button>
  })

  const captionEye = (track: Track) => {
    const label = track.captionsHidden ? 'Show the captions in the video' : 'Hide the captions in the video. They stay on the track'
    return <button type="button" className="et-x" title={label} aria-label={label} onClick={() => props.onToggle(track.id, 'captionsHidden')}>{track.captionsHidden ? <EyeOff size={13} /> : <Eye size={13} />}</button>
  }

  const rows = [...doc.tracks].reverse().flatMap(track => {
    const items = doc.items.filter(item => item.track === track.id)
    const visuals = items.filter(isVisual)
    const sounds = items.filter(item => item.kind === 'audio')
    const number = doc.tracks.findIndex(entry => entry.id === track.id) + 1
    const texts = items.filter(isOverlay)
    const hasClips = items.some(isClip) || sounds.length > 0
    const stacked = texts.some(t => visuals.some(v => t.start < v.start + v.length && v.start < t.start + t.length))
    const lane = (kind: Lane, content: ReactNode, label: ReactNode, className = '') => [
      <div key={`${track.id}:${kind}:h`} className={`et-head ${kind} ${className}`} data-track={track.id}>{label}</div>,
      <div key={`${track.id}:${kind}`} className={`et-lane ${kind} ${className}`} data-track={track.id}
        onPointerDown={event => {
          if (event.target !== event.currentTarget) return
          if (event.shiftKey && props.onSelectMany && event.button === 0) { event.currentTarget.setPointerCapture(event.pointerId); setBox({ x0: event.clientX, y0: event.clientY, x1: event.clientX, y1: event.clientY }); return }
          onSelect(null); startScrub(event)
        }}
        onPointerMove={event => { if (box) setBox({ ...box, x1: event.clientX, y1: event.clientY }); else moveScrub(event) }}
        onPointerUp={() => { if (box) finishBox(); endScrub() }} onPointerCancel={() => { setBox(null); endScrub() }}
        onDragOver={dropOver} onDrop={event => dropOn(event, track.id)}>{content}</div>,
    ]
    return [
      ...lane('video', <>
        {texts.map(item => block(item, 'text', undefined))}
        {visuals.map(item => block(item, 'video', mediaById(doc, 'media' in item ? item.media : '')))}
        {!visuals.length && !texts.length && <span className="et-hint">Drop video, pictures or text here</span>}
      </>, <><span className="et-badge">{number}</span><button className="studio-track" title="Track settings" onClick={()=>props.onTrack(track.id)}>{track.name}</button>
        {switches(track, ['locked', 'hidden', 'muted'])}
        {doc.tracks.length > 1 && <button type="button" className="et-x" aria-label={`Remove ${track.name}`} title="Remove this track and what is on it" onClick={() => onRemoveTrack(track.id)}><X size={11} aria-hidden="true" /></button>}</>, stacked ? 'stacked' : ''),
      ...(sounds.length ? lane('audio', sounds.map(item => block(item, 'audio', mediaById(doc, 'media' in item ? item.media : ''))),
        <><span className="et-badge audio">A{number}</span><span className="et-lane-name">Audio</span><div className="titlebar-space" />
          {switches(track, ['locked', 'muted'])}</>) : []),
      ...(hasClips ? lane('captions', <WordsLane cues={words[track.id] ?? []} viewStart={win.start} viewEnd={win.end} rangeStart={props.picked?.track === track.id ? props.picked.start : 0} rangeEnd={props.picked?.track === track.id ? props.picked.end : 0}
        highlight={props.picked?.track === track.id} hasSource disabled={false} listening={(() => {
          const pending = items.filter(isTimed).map(item => transcribing[item.media]).find(value => value !== undefined)
          return pending ?? null
        })()} onSeek={(time, extend) => {
          // A caption belongs to the footage under it, so a click selects that segment as well as moving there.
          // With word picking on, a click picks the word instead (shift extends), so Delete cuts it.
          if (props.onPickWord) { props.onPickWord(track.id, time, !!extend); onSeek(time); return }
          onSeek(time)
          const under = items.find(item => isClip(item) && item.track === track.id && time + 1e-6 >= item.start && time < item.start + item.length - 1e-6)
          if (under) onSelect(under.id)
        }} onListen={() => {
          const first = items.filter(isClip).map(item => mediaById(doc, item.media)).find(media => media && !media.transcript.length)
          if (first) onTranscribe(first.id)
        }} />, <><span className="et-badge captions">CC</span><span className="et-lane-name">Captions</span><div className="titlebar-space" />{switches(track, ['locked'])}{trackHasWords(doc, track.id) && captionEye(track)}</>, !trackHasWords(doc, track.id) ? 'quiet' : track.captionsHidden ? 'unseen' : '') : []),
    ]
  })

  return <div className="edit-timeline" data-zoom={view.zoom} ref={root}>
    <div className="et-grid">
      <div className="et-corner">
        <Layers size={15} aria-hidden="true" />
        <span className="et-lane-name">{doc.tracks.length === 1 ? doc.tracks[0].name : 'Timeline'}</span>
        <div className="titlebar-space" />
        <button type="button" className="et-x" onClick={onAddTrack} aria-label="Add a track" title="Add a track on top of the others"><Plus size={14} aria-hidden="true" /></button>
      </div>
      <div className="ruler seekable et-ruler" ref={body} onPointerDown={startScrub} onPointerMove={moveScrub} onPointerUp={endScrub} onPointerCancel={endScrub}
        aria-label="Timeline ruler. Click or drag to move the playhead.">
        {props.frame && props.frame.until > Math.max(props.frame.at, win.start) && props.frame.at < win.end &&
          <span className="et-frameband" aria-hidden="true" style={{ left: `${pct(Math.max(props.frame.at, win.start))}%`, width: `${100 * (Math.min(props.frame.until, win.end) - Math.max(props.frame.at, win.start)) / span}%` }} />}
        {marks.map(at => <span key={at} className="et-mark" style={{ left: `${pct(at)}%` }}>{rulerLabel(at, step)}</span>)}
        {markersOf(doc).filter(marker => marker.at >= win.start && marker.at <= win.end).map(marker => <button key={marker.id} type="button" className={`et-marker${marker.state ? ` ${marker.state}` : ''}`} data-marker={marker.id}
          style={{ left: `${pct(marker.at)}%`, ...(marker.color ? { color: marker.color } : {}) }} title={`${marker.label || 'Marker'} · ${clock(marker.at)} ${marker.state ? ` · ${MARKER_STATE[marker.state]}` : ''} (right click for more)`}
          aria-label={`Marker ${marker.label || clock(marker.at)}${marker.state ? `, ${MARKER_STATE[marker.state]}` : ''}`}
          onPointerDown={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); if (event.altKey) props.onMarker?.(marker.id, 'remove'); else onSeek(marker.at) }}
          onDoubleClick={event => { event.stopPropagation(); props.onMarker?.(marker.id, 'rename') }}
          onContextMenu={event => { event.preventDefault(); event.stopPropagation(); props.onMarkerMenu?.(marker.id, event) }}>
          <span aria-hidden="true" />{marker.label && <em>{marker.label}</em>}</button>)}
      </div>
      {rows}
      <div className="et-playhead-layer" aria-hidden="true">
        {time >= win.start && time <= win.end && <div className="et-playhead" style={{ left: `${pct(time)}%` }} />}
        {snapLine !== null && snapLine >= win.start && snapLine <= win.end && <div className="et-snapline" style={{ left: `${pct(snapLine)}%` }} />}
      </div>
      {box && <div className="et-marquee" aria-hidden="true" style={{ left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }} />}
    </div>
  </div>
})
