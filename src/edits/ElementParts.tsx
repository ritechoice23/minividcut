import { useState } from 'react'
import type { Item } from '../edit-doc.ts'
import { graphicOf } from '../edit-graphics.ts'
import type { Props } from '../edit-properties'

const SWATCHES = ['#ffd25e', '#f0b93a', '#e5483b', '#d23b33', '#2f7d4a', '#2b6fe0', '#ffffff', '#2b211c']

/** The parts of a graphic, each with a color of its own. */
export function ElementParts({ item, update }: { item: Item; update: (props: Props, key?: string) => void }) {
  const graphic = graphicOf(item.props?.sticker)
  const [picked, pick] = useState('')
  if (!graphic) return null
  const colors = { ...graphic.parts, ...item.props?.parts }
  const names = Object.keys(graphic.parts)
  const part = names.includes(picked) ? picked : names[0]
  const paint = (color: string) => {
    const { [part]: _, ...others } = item.props?.parts ?? {}
    const parts = color === graphic.parts[part] ? others : { ...others, [part]: color }
    update({ parts: Object.keys(parts).length ? parts : undefined }, `${item.id}part${part}`)
  }
  return <fieldset className="element-parts"><legend>Parts</legend>
    {names.map(name => <button type="button" key={name} className="element-part" aria-pressed={name === part} onClick={() => pick(name)}><i style={{ background: colors[name] }} />{name}</button>)}
    <span className="element-part-title">{part} color</span>
    <div className="element-swatches">
      {SWATCHES.map(color => <button type="button" key={color} aria-label={`${part} ${color}`} aria-pressed={colors[part].toLowerCase() === color} style={{ background: color }} onClick={() => paint(color)} />)}
      <input type="color" aria-label={`Another color for ${part}`} title="Another color" value={colors[part]} onChange={event => paint(event.target.value)} />
    </div>
    <button type="button" className="button outline small" disabled={!item.props?.parts} onClick={() => update({ parts: undefined }, `${item.id}parts`)}>Put colors back</button>
  </fieldset>
}
