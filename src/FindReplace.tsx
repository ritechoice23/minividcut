import { CaseSensitive, ChevronDown, ChevronUp, Replace, WholeWord } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { FindOptions } from './replace-words.ts'
import './find-replace.css'

export type Finder = { find: string; options: FindOptions }
const MAX = 200

/** Finds words and writes them differently, in Edits and in Clips. The places found are counted and stepped through by the owner. */
export function FindReplace({ finder, onFinder, found, current, onStep, onReplace, disabled = false, hint }: {
  finder: Finder
  onFinder: (finder: Finder) => void
  /** How many places match. */
  found: number
  /** The place shown now, or -1. */
  current?: number
  onStep?: (step: 1 | -1) => void
  /** Replaces the place shown now, or all of them, and answers how many were written. */
  onReplace: (text: string, all: boolean) => number
  disabled?: boolean
  /** Shown while nothing is searched for. */
  hint?: ReactNode
}) {
  const [text, write] = useState('')
  const [said, say] = useState('')
  const { find, options } = finder
  const searching = !!find.trim()
  const change = (next: Partial<Finder>) => { say(''); onFinder({ ...finder, ...next }) }
  const replace = (all: boolean) => {
    const count = onReplace(text.trim(), all)
    say(count ? text.trim() ? `Replaced ${count}` : `Took out ${count}` : 'Nothing was replaced')
  }
  const here = (current ?? -1) >= 0
  return <div className="find-replace" role="search" aria-label="Find and replace words">
    <div className="find-field">
      <input type="search" aria-label="Find words" placeholder="Find" maxLength={MAX} value={find}
        onChange={event => change({ find: event.target.value })}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); onStep?.(event.shiftKey ? -1 : 1) } }} />
      <button type="button" aria-label="Match capital letters" title="Match capital letters" aria-pressed={!!options.matchCase} onClick={() => change({ options: { ...options, matchCase: !options.matchCase } })}><CaseSensitive size={15} aria-hidden="true" /></button>
      <button type="button" aria-label="Whole words only" title="Whole words only" aria-pressed={!!options.whole} onClick={() => change({ options: { ...options, whole: !options.whole } })}><WholeWord size={15} aria-hidden="true" /></button>
    </div>
    {searching && onStep && <div className="find-steps">
      <button type="button" className="icon-button" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={!found} onClick={() => onStep(-1)}><ChevronUp size={14} aria-hidden="true" /></button>
      <button type="button" className="icon-button" aria-label="Next match" title="Next (Enter)" disabled={!found} onClick={() => onStep(1)}><ChevronDown size={14} aria-hidden="true" /></button>
    </div>}
    {searching && <div className="find-with">
      <input aria-label="Replace with" placeholder="Replace with" maxLength={MAX} value={text} onChange={event => { say(''); write(event.target.value) }}
        onKeyDown={event => { if (event.key === 'Enter' && text.trim() && found) { event.preventDefault(); replace(!here) } }} />
      {onStep && <button type="button" disabled={disabled || !here || !text.trim()} title={here ? 'Replace this one and go to the next' : 'Press Enter in Find to pick a place first'} onClick={() => replace(false)}>Replace</button>}
      <button type="button" className="all" disabled={disabled || !found} title={text.trim() ? undefined : 'Takes these words out of the captions. The sound stays'} onClick={() => replace(true)}>
        <Replace size={13} aria-hidden="true" /> {text.trim() ? 'Replace all' : 'Take out all'}</button>
    </div>}
    <small role="status">{said || (searching ? found ? here ? `${current! + 1} of ${found}` : `${found} found` : 'No matches' : hint)}</small>
  </div>
}
