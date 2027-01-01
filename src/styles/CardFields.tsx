import { useState } from 'react'
import type { Recipe } from '../edit-styles'
import { TITLE_LOOKS } from '../edit-title-styles'
import { ColourField } from '../edits/CaptionSettings'
import { Choice } from '../ui/controls'
import { PlaceFields } from './FixedItems'
import { CARD_KINDS, CARD_NAMES, CARDS, type CardKind, type CardLook } from './moments'

const looks = TITLE_LOOKS.filter(look => look.card).map(look => ({ value: look.name, label: look.name }))

/** How each kind of card looks in a style: its design, its place in both shapes and its colors. */
export function CardFields({ recipe, onChange }: { recipe: Recipe; onChange: (patch: Partial<Recipe>) => void }) {
  const [kind, pick] = useState<CardKind>('word')
  const look = recipe.cards?.[kind] ?? CARDS[kind]
  const set = (patch: Partial<CardLook>) => onChange({ cards: { ...recipe.cards, [kind]: { ...look, ...patch } } })
  const back = () => { const { [kind]: _gone, ...rest } = recipe.cards ?? {}; onChange({ cards: Object.keys(rest).length ? rest : undefined }) }
  const own = TITLE_LOOKS.find(entry => entry.name === look.title)
  return <fieldset className="caption-group"><legend>Cards for spoken words</legend>
    <Choice label="Card" value={kind} options={CARD_KINDS.map(value => ({ value, label: CARD_NAMES[value] }))} onChange={pick} />
    <Choice label="Design" value={look.title} options={looks} onChange={title => set({ title })} />
    <ColourField label="Letters" value={look.set?.color ?? own?.color ?? '#ffffff'} onChange={color => set({ set: { ...look.set, color } })} />
    <ColourField label="Label, line and spoken word" value={look.set?.boxColor ?? own?.card?.accent ?? '#ffffff'} onChange={boxColor => set({ set: { ...look.set, boxColor } })} />
    <PlaceFields place={look.place} onChange={place => set({ place })} />
    {recipe.cards?.[kind] && <button type="button" className="text-button" onClick={back}>Back to the normal {CARD_NAMES[kind].toLowerCase()}</button>}
  </fieldset>
}
