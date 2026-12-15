import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { editDuration, isClip, timelineCaptions, timelineWords, videoClips, type EditDocument, type Item } from './edit-doc.ts'
import { visibleWords } from './timeline.ts'
import { stamp } from './clip.ts'

export type WordSelection = { anchor: number; focus: number }

const TICKS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]
const LABEL_WIDTH = 104
const ROWS = [
  { id: 'text', label: 'Text', hint: 'pop-ups, titles' },
  { id: 'video', label: 'Video', hint: 'your footage' },
  { id: 'captions', label: 'Captions', hint: 'from the words' },
  { id: 'words', label: 'Words', hint: 'click to select' },
  { id: 'voice', label: 'Voice', hint: 'footage audio' },
] as const

const effectLabel: Record<string, string> = { 'punch-in': 'punch-in', 'slow-zoom': 'slow zoom', 'colour-pop': 'colour', 'black-white': 'b&w' }

export const EditTimeline = memo(function EditTimeline({ doc, time, zoom, selected, wordSelection, onSeek, onSelect, onMoveText, onWords }: {
  doc: EditDocument
  time: number
  zoom: number
  selected: string | null
  wordSelection: WordSelection | null
  onSeek: (time: number) => void
  onSelect: (id: string | null) => void
  onMoveText: (id: string, start: number, done: boolean) => void
  onWords: (index: number, extend: boolean) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(800)
  const [scrollLeft, setScrollLeft] = useState(0)
  const duration = Math.max(editDuration(doc), 0.1)

  useEffect(() => {
    const node = scroller.current
    if (!node) return
    const measure = () => setWidth(Math.max(200, node.clientWidth - 2))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const pps = (width / duration) * zoom
  const total = duration * pps

  // Keep the playhead on screen while it moves.
  useEffect(() => {
    const node = scroller.current
    if (!node || zoom <= 1) return
    const x = time * pps
    if (x < node.scrollLeft + 20 || x > node.scrollLeft + node.clientWidth - 40) node.scrollLeft = Math.max(0, x - node.clientWidth / 3)
  }, [time, pps, zoom])

  const words = useMemo(() => timelineWords(doc).map((word, index) => ({ ...word, index })), [doc])
  const captions = useMemo(() => timelineCaptions(doc), [doc])
  const shown = useMemo(() => visibleWords(words, scrollLeft / pps, (scrollLeft + width) / pps), [words, scrollLeft, width, pps])
  const step = TICKS.find(value => value * pps >= 64) ?? TICKS[TICKS.length - 1]
  const ticks = Array.from({ length: Math.floor(duration / step) + 1 }, (_, index) => index * step)

  const timeAt = (clientX: number) => {
    const box = canvas.current?.getBoundingClientRect()
    return box ? Math.max(0, Math.min(duration, (clientX - box.left) / pps)) : 0
  }
  const scrub = (event: ReactPointerEvent) => {
    if (event.button !== 0) return
    const target = event.currentTarget as HTMLElement
    target.setPointerCapture(event.pointerId)
    onSeek(timeAt(event.clientX))
    const move = (next: PointerEvent) => onSeek(timeAt(next.clientX))
    const stop = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', stop); target.removeEventListener('pointercancel', stop) }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', stop)
    target.addEventListener('pointercancel', stop)
  }

  const dragText = (event: ReactPointerEvent, item: Item) => {
    event.stopPropagation()
    onSelect(item.id)
    if (event.button !== 0 || isClip(item)) return
    const target = event.currentTarget as HTMLElement
    target.setPointerCapture(event.pointerId)
    const from = event.clientX
    const origin = item.start
    let moved = false
    const move = (next: PointerEvent) => {
      moved = true
      onMoveText(item.id, Math.max(0, Math.min(duration - 0.2, origin + (next.clientX - from) / pps)), false)
    }
    const stop = () => {
      target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', stop); target.removeEventListener('pointercancel', stop)
      if (moved) onMoveText(item.id, -1, true)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', stop)
    target.addEventListener('pointercancel', stop)
  }

  const selection = wordSelection ? [Math.min(wordSelection.anchor, wordSelection.focus), Math.max(wordSelection.anchor, wordSelection.focus)] : null
  const clips = videoClips(doc)

  return <div className="edit-timeline">
    <div className="edit-tl-labels" style={{ width: LABEL_WIDTH }}>
      <div className="edit-tl-ruler-spacer" />
      {ROWS.map(row => <div key={row.id} className="edit-tl-label"><b>{row.label}</b><small>{row.hint}</small></div>)}
    </div>
    <div className="edit-tl-scroll" ref={scroller} onScroll={event => setScrollLeft(event.currentTarget.scrollLeft)}>
      <div className="edit-tl-canvas" ref={canvas} style={{ width: total }}>
        <div className="edit-tl-ruler" onPointerDown={scrub}>
          {ticks.map(tick => <span key={tick} style={{ left: tick * pps }}>{stamp(tick).replace(/^00:/, '')}</span>)}
        </div>
        <div className="edit-tl-row" onPointerDown={event => { if (event.target === event.currentTarget) { onSelect(null); onSeek(timeAt(event.clientX)) } }}>
          {doc.items.filter(item => item.kind === 'text').map(item => <div key={item.id} role="button" tabIndex={0}
            className={`edit-block text${selected === item.id ? ' selected' : ''}`} style={{ left: item.start * pps, width: Math.max(8, item.length * pps) }}
            onPointerDown={event => dragText(event, item)} onKeyDown={event => { if (event.key === 'Enter') onSelect(item.id) }}>
            {item.kind === 'text' ? item.text : ''}
          </div>)}
        </div>
        <div className="edit-tl-row" onPointerDown={event => { if (event.target === event.currentTarget) { onSelect(null); onSeek(timeAt(event.clientX)) } }}>
          {clips.map((clip, index) => <div key={clip.id} role="button" tabIndex={0}
            className={`edit-block clip${selected === clip.id ? ' selected' : ''}`} style={{ left: clip.start * pps, width: Math.max(4, clip.length * pps) }}
            onPointerDown={event => { event.stopPropagation(); onSelect(clip.id); onSeek(timeAt(event.clientX)) }}
            onKeyDown={event => { if (event.key === 'Enter') onSelect(clip.id) }}>
            <span>Clip {index + 1}</span>
            {clip.effects.length > 0 && <em className="edit-fx">{clip.effects.map(kind => effectLabel[kind]).join(' · ')}</em>}
            {clip.transition && <i className="edit-transition" title={`Transition in: ${clip.transition.kind}`}
              style={{ width: Math.max(14, clip.transition.length * pps) }}><ArrowLeftRight size={11} aria-hidden="true" /></i>}
          </div>)}
        </div>
        <div className="edit-tl-row" onPointerDown={scrub}>
          {captions.map((line, index) => <div key={index} className="edit-block caption" style={{ left: line.start * pps, width: Math.max(4, (line.end - line.start) * pps) }}>{line.text}</div>)}
        </div>
        <div className="edit-tl-row">
          {shown.map(word => <button key={word.index} type="button"
            className={`edit-word${selection && word.index >= selection[0] && word.index <= selection[1] ? ' selected' : ''}`}
            style={{ left: word.start * pps, width: Math.max(3, (word.end - word.start) * pps) }}
            onClick={event => onWords(word.index, event.shiftKey)}>{(word.end - word.start) * pps > 26 ? word.text : ''}</button>)}
          {!words.length && <span className="edit-lane-note">No words yet. Transcribe to see them here.</span>}
        </div>
        <div className="edit-tl-row" onPointerDown={scrub}>
          {clips.map(clip => <div key={clip.id} className="edit-block voice" style={{ left: clip.start * pps, width: Math.max(4, clip.length * pps) }} />)}
        </div>
        <div className="edit-playhead" style={{ left: Math.min(time, duration) * pps }} aria-hidden="true" />
      </div>
    </div>
  </div>
})
