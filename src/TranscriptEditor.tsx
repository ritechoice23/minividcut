import { Choice } from './ui/controls'
import { useMemo, useRef, useState } from 'react'
import { AudioLines, ChevronLeft, ChevronRight, Play, Scissors, X } from 'lucide-react'
import type { CaptionCue } from './captions'
import { stamp } from './clip'
import type { Range } from './clip'
import { FindReplace, type Finder } from './FindReplace'
import { findWords, type FindOptions } from './replace-words'
import { planTranscriptEdit, selectionRange, transcriptWords } from './transcript-edit'

const PAGE_SIZE = 160
type Selection = { anchor: number; focus: number }

type Props = {
  cues: readonly CaptionCue[]; segments: Range[]; clipName?: string; listening: number | null
  disabled: boolean; canPreview: boolean; canListen: boolean; noAudio: boolean
  onClose: () => void; onListen: () => void; onPreview: (segments: Range[]) => void; onApply: (segments: Range[]) => void
  /** Writes words differently everywhere they are said, or only at one moment, and answers how many places changed. */
  onReplace: (find: string, text: string, options: FindOptions, at?: number) => number
}

export function TranscriptEditor({ cues, segments, clipName, listening, disabled, canPreview, canListen, noAudio,
  onClose, onListen, onPreview, onApply, onReplace }: Props) {
  const words = useMemo(() => transcriptWords(cues, segments), [cues, segments])
  const [pageIndex, setPage] = useState(0)
  const [focusIndex, setFocusIndex] = useState(0)
  const [selection, setSelection] = useState<(Selection & { words: typeof words }) | null>(null)
  const [action, setAction] = useState<'remove' | 'keep'>('remove')
  const pointerAnchor = useRef<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const active = selection?.words === words ? selection : null
  const choice = active && selectionRange(words, active.anchor, active.focus)
  const edit = choice && planTranscriptEdit(segments, choice)
  const locked = disabled || listening !== null
  const removable = Boolean(edit && edit.removed > 0.000001 && edit.remove.length)
  const trimmable = Boolean(clipName && edit && edit.keep.length && (edit.keep.length !== segments.length ||
    edit.keep.some((part, index) => part.start !== segments[index]?.start || part.end !== segments[index]?.end)))
  const keeping = Boolean(clipName) && action === 'keep'
  const canApply = keeping ? trimmable : removable
  const preview = edit && (keeping ? edit.keep : edit.join)
  const result = edit && (keeping ? edit.keep : edit.remove)
  const pages = Math.max(1, Math.ceil(words.length / PAGE_SIZE))
  const page = Math.min(pageIndex, pages - 1)
  const start = page * PAGE_SIZE
  const end = Math.min(words.length, start + PAGE_SIZE)
  const focused = focusIndex >= start && focusIndex < end ? focusIndex : start
  const select = (anchor: number, focus: number) => setSelection({ anchor, focus, words })
  const [finder, setFinder] = useState<Finder>({ find: '', options: { whole: false } })
  const [hit, setHit] = useState(-1)
  const matches = useMemo(() => findWords(words, finder.find, finder.options), [words, finder])
  const here = hit < 0 ? undefined : matches[Math.min(hit, matches.length - 1)]
  const found = useMemo(() => new Set(matches.flatMap(({ from, to }) => Array.from({ length: to - from + 1 }, (_, step) => from + step))), [matches])
  const goTo = (step: number) => {
    if (!matches.length) return
    const next = hit < 0 ? 0 : (hit + step + matches.length) % matches.length
    setHit(next)
    setPage(Math.floor(matches[next].from / PAGE_SIZE))
    requestAnimationFrame(() => list.current?.querySelector(`button[data-word="${matches[next].from}"]`)?.scrollIntoView({ block: 'nearest' }))
  }
  const apply = (remaining: Range[]) => { onApply(remaining); setSelection(null) }

  return <section className="sheet right transcript-sheet" id="transcript-panel" aria-labelledby="transcript-title"
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
    <header className="sheet-head"><div><h2 id="transcript-title" className="display-title">Transcript</h2>
      <p>{clipName ? `Editing ${clipName}` : 'Editing the whole video'}</p></div>
      <button type="button" className="icon-button compact" aria-label="Close transcript" onClick={onClose}><X size={16} /></button>
    </header>
    <div className="sheet-body transcript-body">
      {listening !== null ? <p role="status">Transcribing… {Math.round(listening * 100)}%</p> :
        words.length ? <p className="sheet-note">Click or drag across words. Shift-click to extend.</p> :
          <p className="sheet-note">{noAudio ? 'This video has no audio to transcribe.' : canListen ? 'Transcribe the video to select words.' : 'No speech was found in this footage.'}</p>}
      {!noAudio && canListen && listening === null && <button type="button" className="button outline small transcript-listen" disabled={locked} onClick={onListen}>
        <AudioLines size={13} /> {words.length ? 'Transcribe remaining audio' : 'Transcribe video'}</button>}
      {words.length > 0 && listening === null && <FindReplace finder={finder} onFinder={next => { setFinder(next); setHit(-1) }} found={matches.length}
        current={here ? matches.indexOf(here) : -1} onStep={goTo} disabled={locked}
        onReplace={(text, all) => onReplace(finder.find, text, finder.options, all || !here ? undefined : (words[here.from].start + words[here.from].end) / 2)} />}
      {words.length > 0 && <div className="transcript-words" ref={list} role="group" aria-label="Transcript words"
        onPointerUp={event => {
          const anchor = pointerAnchor.current
          pointerAnchor.current = null
          const target = (event.target as Element).closest<HTMLButtonElement>('button[data-word]')
          if (anchor !== null && target && anchor !== Number(target.dataset.word) && !locked) select(anchor, Number(target.dataset.word))
        }}>
        {words.slice(start, end).map((word, offset) => {
          const index = start + offset
          const pressed = active !== null && index >= Math.min(active.anchor, active.focus) && index <= Math.max(active.anchor, active.focus)
          return <button key={`${word.start}:${word.end}`} type="button" data-word={index} tabIndex={index === focused ? 0 : -1}
            className={found.has(index) ? here && index >= here.from && index <= here.to ? 'found here' : 'found' : undefined}
            disabled={locked} aria-pressed={pressed} title={stamp(word.start, true)}
            onFocus={() => setFocusIndex(index)} onPointerDown={event => {
              pointerAnchor.current = event.button === 0 && event.pointerType === 'mouse' ? index : null
            }} onClick={event => select(event.shiftKey ? active?.anchor ?? index : index, index)}
            onKeyDown={event => {
              const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0
              if (!step) return
              event.preventDefault()
              event.stopPropagation()
              const next = Math.min(end - 1, Math.max(start, index + step))
              if (event.shiftKey) select(active?.anchor ?? index, next)
              list.current?.querySelector<HTMLButtonElement>(`button[data-word="${next}"]`)?.focus()
            }}>{word.text}</button>
        })}
      </div>}
      {pages > 1 && <nav className="transcript-pages" aria-label="Transcript pages">
        <button type="button" className="icon-button compact" aria-label="Previous transcript page" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={16} /></button>
        <small>{stamp(words[start].start)} · {page + 1} of {pages}</small>
        <button type="button" className="icon-button compact" aria-label="Next transcript page" disabled={page + 1 === pages} onClick={() => setPage(page + 1)}><ChevronRight size={16} /></button>
      </nav>}
    </div>
    {words.length > 0 && <footer className="sheet-foot transcript-actions">
      <small role="status">{choice ? `${stamp(choice.start, true)} to ${stamp(choice.end, true)}` : 'Select words to make an edit.'}
        {!keeping && edit && !edit.remove.length ? ' A cut must leave some footage.' : ''}</small>
      <div>
        {clipName && <Choice inline label="Transcript edit" value={action} disabled={locked}
          options={[{ value: 'remove', label: 'Remove words' }, { value: 'keep', label: 'Keep only these words' }]}
          onChange={value => setAction(value === 'keep' ? 'keep' : 'remove')} />}
        <button type="button" className="button outline small" aria-label={keeping ? 'Preview keeping only selected words' : 'Preview cut'}
          disabled={locked || !canPreview || !canApply || !preview?.length}
          onClick={() => preview && onPreview(preview)}><Play size={13} /> Preview</button>
        <button type="button" className="button primary small" aria-label={keeping ? 'Keep only selected words' : 'Remove selected words'}
          disabled={locked || !canApply} onClick={() => result && apply(result)}><Scissors size={13} /> {clipName ? 'Apply' : 'Remove'}</button>
      </div>
    </footer>}
  </section>
}
