import { useState } from 'react'
import { Choice } from '../ui/controls'
import { cardKinds, cardName, isVerse, MAX_HEAD, type CardKind, type Cards, type Moment } from './moments'

export type LineCardActions = {
  as: (line: number, kind: CardKind) => void
  change: (id: string, patch: Partial<Pick<Moment, 'head' | 'shown' | 'place'>>) => void
}
const PLACES = [{ value: '', label: 'From the style' }, { value: 'top', label: 'Top' }, { value: 'middle', label: 'Middle' }, { value: 'bottom', label: 'Bottom' }] as const

function Words({ label, value, placeholder, onSave }: { label: string; value: string; placeholder: string; onSave: (value: string) => void }) {
  const [typed, type] = useState(value)
  return <label className="line-card-field">{label}<input type="text" maxLength={MAX_HEAD} value={typed} placeholder={placeholder} onChange={event => type(event.target.value)}
    onBlur={event => { const now = event.currentTarget.value.trim(); if (now !== value) onSave(now) }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /></label>
}

/** How one caption line shows: as a normal caption or as a card, with what belongs to that card. */
export function LineCard({ line, moment, words, cards, on }: { line: number; moment?: Moment; /** The cards of the edit, for kinds its style brought. */ cards?: Cards; words: string; on: LineCardActions }) {
  return <div className="line-card">
    <Choice label="Show as" value={moment?.as ?? 'normal'} title="Select a few words in the line first to show only those"
      options={[{ value: 'normal', label: 'Normal caption' }, ...cardKinds(cards).map(kind => ({ value: kind, label: cardName(kind, cards) }))]} onChange={kind => on.as(line, kind)} />
    {moment && <>
      {words && <p className="edit-hint">Card: “{words}”</p>}
      {isVerse(moment.as, cards)
        ? <><Words key={moment.id + 'head'} label="Reference" value={moment.head ?? ''} placeholder="Book, chapter and verse" onSave={head => on.change(moment.id, { head })} />
          <p className="edit-hint">Check the words against your Bible. They come from what was said.</p></>
        : <Words key={moment.id + 'shown'} label="Written as" value={moment.shown ?? ''} placeholder={words} onSave={shown => on.change(moment.id, { shown })} />}
      {moment.as === 'reference' && <Words key={moment.id + 'version'} label="Label" value={moment.head ?? ''} placeholder="Such as the version of the Bible" onSave={head => on.change(moment.id, { head })} />}
      <Choice label="Where" value={moment.place ?? ''} options={PLACES.map(entry => ({ value: entry.value as string, label: entry.label }))} onChange={place => on.change(moment.id, { place: (place || undefined) as Moment['place'] })} />
    </>}
  </div>
}
