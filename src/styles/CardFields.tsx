import { useState } from 'react'
import { Plus } from 'lucide-react'
import { ALIGNS, FONTS, WEIGHTS, type Props } from '../edit-properties'
import type { Recipe } from '../edit-styles'
import { TITLE_LOOKS } from '../edit-title-styles'
import { ColourField } from '../edits/CaptionSettings'
import { Choice, Slider, Toggle } from '../ui/controls'
import { CARD_ARRIVALS, CARD_LETTERS, CARD_NUMBERS, CARD_SAID, type CardNumber, type CardPlay } from './card-play'
import { fontLabel } from './font-names'
import { PlaceFields } from './FixedItems'
import { cardKinds, CARDS, cardName, lookOf, MAX_CARD_KINDS, type CardKind, type CardLook } from './moments'

const looks = TITLE_LOOKS.filter(look => look.card).map(look => ({ value: look.name, label: look.name }))
const plain = (list: readonly string[]) => list.map(value => ({ value, label: value }))

/** How each kind of card looks in a style: its design, its place in both shapes, its letters and how it behaves. */
export function CardFields({ recipe, onChange }: { recipe: Recipe; onChange: (patch: Partial<Recipe>) => void }) {
  const [picked, pick] = useState<CardKind>('word')
  const kinds = cardKinds(recipe.cards), kind = kinds.includes(picked) ? picked : 'word'
  const look = lookOf(kind, recipe.cards), play = look.play ?? {}, builtIn = !!CARDS[kind]
  const set = (patch: Partial<CardLook>) => onChange({ cards: { ...recipe.cards, [kind]: { ...look, ...patch } } })
  const letters = (patch: Props) => set({ set: Object.fromEntries(Object.entries({ ...look.set, ...patch }).filter(([, value]) => value !== undefined)) as Props })
  const does = (patch: CardPlay) => set({ play: Object.fromEntries(Object.entries({ ...play, ...patch }).filter(([, value]) => value !== undefined)) as CardPlay })
  const back = () => { const { [kind]: _gone, ...rest } = recipe.cards ?? {}; onChange({ cards: Object.keys(rest).length ? rest : undefined }) }
  const add = () => {
    let id = ''
    for (let at = 1; !id; at++) if (!kinds.includes(`card-${at}`)) id = `card-${at}`
    onChange({ cards: { ...recipe.cards, [id]: { ...look, name: `My card ${id.slice(5)}` } } })
    pick(id)
  }
  const own = TITLE_LOOKS.find(entry => entry.name === look.title)
  const slider = (name: CardNumber, label: string, normal: number, unit = '%', zero?: string) => {
    const [min, max] = CARD_NUMBERS[name], value = play[name] ?? normal
    return <Slider label={label} shown={!value && zero ? zero : value + unit} min={min} max={max} step={1} value={value} onChange={next => does({ [name]: next })} onReset={() => does({ [name]: undefined })} title="Double-click to go back to the design" />
  }
  return <fieldset className="caption-group"><legend>Cards for spoken words</legend>
    <Choice label="Card" value={kind} options={kinds.map(value => ({ value, label: cardName(value, recipe.cards) }))} onChange={pick} />
    {!builtIn && <label className="style-name">Name of this card<input type="text" maxLength={40} value={look.name ?? ''} onChange={event => set({ name: event.target.value })} /></label>}
    <Choice label="Design" value={look.title} options={looks} onChange={title => set({ title })} />
    <div className="caption-pair">
      <Choice label="Typeface" value={look.set?.font ?? ''} options={[{ value: '', label: 'From the design' }, ...[...FONTS, ...(recipe.fonts ?? []).map(font => font.name)].map(value => ({ value, label: fontLabel(value) }))]} onChange={font => letters({ font: font || undefined })} />
      <Choice label="Weight" value={look.set?.weight ?? ''} options={[{ value: '', label: 'From the design' }, ...plain(WEIGHTS)]} onChange={weight => letters({ weight: weight || undefined })} />
    </div>
    <div className="caption-pair">
      <Choice label="Capitals" value={play.letters ?? ''} options={[{ value: '', label: 'From the design' }, ...plain(CARD_LETTERS)]} onChange={value => does({ letters: (value || undefined) as CardPlay['letters'] })} />
      <Choice label="Rows" value={look.set?.align ?? ''} options={[{ value: '', label: 'From its place' }, ...plain(ALIGNS)]} onChange={align => letters({ align: align || undefined })} />
    </div>
    <ColourField label="Letters" value={look.set?.color ?? own?.color ?? '#ffffff'} onChange={color => letters({ color })} />
    <ColourField label="Label, line and spoken word" value={look.set?.boxColor ?? own?.card?.accent ?? '#ffffff'} onChange={boxColor => letters({ boxColor })} />
    {own?.card?.head?.label && <ColourField label="Letters on the label" value={play.labelColor ?? own.card.head.color} onChange={labelColor => does({ labelColor })} />}
    {own?.card?.panel && <Slider label="Box behind" shown={(look.set?.boxOpacity ?? own.card.panel.opacity) + '%'} min={0} max={100} step={5} value={look.set?.boxOpacity ?? own.card.panel.opacity} onChange={boxOpacity => letters({ boxOpacity })} />}
    <Slider label="Letter spacing" shown={String(look.set?.tracking ?? 0)} min={-10} max={50} step={1} value={look.set?.tracking ?? 0} onChange={tracking => letters({ tracking })} />
    {slider('leading', 'Space between rows', 120)}
    {slider('wide', 'Widest', 0, '%', 'From the design')}
    <PlaceFields place={look.place} onChange={place => set({ place })} />
    <Choice label="The word being said" value={play.said ?? ''} options={[{ value: '', label: 'From the design' }, ...plain(CARD_SAID)]} onChange={said => does({ said: (said || undefined) as CardPlay['said'] })} />
    {slider('rest', 'Words still to come', 100)}
    <Choice label="How it arrives" value={play.arrive ?? ''} options={[{ value: '', label: 'From the design' }, ...plain(CARD_ARRIVALS)]} onChange={arrive => does({ arrive: (arrive || undefined) as CardPlay['arrive'] })} />
    {slider('page', 'Words at a time', 0, '', 'All of them')}
    {own?.card?.head && <>
      {slider('labelSize', 'Size of the label', Math.round(own.card.head.size * 100))}
      {own.card.head.label && slider('labelRound', 'Round corners of the label', 28)}
      <Toggle label="Label under the words" on={!!play.labelBelow} onChange={labelBelow => does({ labelBelow: labelBelow || undefined })} />
    </>}
    {slider('shadow', 'Shadow behind the letters', 69)}
    {slider('shade', 'Darken the picture behind it', 0)}
    {!!play.shade && <ColourField label="Shade" value={play.shadeColor ?? '#000000'} onChange={shadeColor => does({ shadeColor })} />}
    <div className="style-tools">
      {kinds.length < MAX_CARD_KINDS && <button type="button" className="button outline small" onClick={add}><Plus size={13} aria-hidden="true" /> Another kind of card</button>}
      {recipe.cards?.[kind] && <button type="button" className="text-button" onClick={back}>{builtIn ? `Back to the normal ${cardName(kind).toLowerCase()}` : 'Remove this kind'}</button>}
    </div>
  </fieldset>
}
