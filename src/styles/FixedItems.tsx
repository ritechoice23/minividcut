import { useState } from 'react'
import { ImagePlus, Plus, Trash2 } from 'lucide-react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { titles } from '../edit-properties'
import type { Recipe } from '../edit-styles'
import { Choice, Slider } from '../ui/controls'
import { MAX_FIXED, type Fixed, type When } from './fixed'
import { HOLDS, type Hold, type Place, type Spot } from './place'
import { addStyleFile } from './store'

const WHERE: Record<Hold, string> = {
  'top-left': 'Top left', top: 'Top', 'top-right': 'Top right', left: 'Left', center: 'Middle', right: 'Right', 'bottom-left': 'Bottom left', bottom: 'Bottom', 'bottom-right': 'Bottom right',
}
const SHAPES = [{ value: 'both', label: 'Both shapes' }, { value: 'tall', label: 'Only tall' }, { value: 'wide', label: 'Only wide' }] as const

/** Where something sits, for both shapes or for one of them. */
export function PlaceFields({ place, onChange }: { place: Place; onChange: (place: Place) => void }) {
  const [shape, pick] = useState<'both' | 'tall' | 'wide'>('both')
  const spot: Spot = shape === 'both' ? place : { ...place, ...place[shape] }
  const set = (patch: Partial<Spot>) => onChange(shape === 'both' ? { ...place, ...patch } : { ...place, [shape]: { ...place[shape], ...patch } })
  const own = shape !== 'both' && !!place[shape]
  return <>
    <Choice label="Place applies to" value={shape} options={SHAPES.map(entry => ({ value: entry.value as 'both' | 'tall' | 'wide', label: entry.label + (entry.value !== 'both' && place[entry.value] ? ' (changed)' : '') }))} onChange={pick} />
    <Choice label="Keeps to" value={spot.hold} options={HOLDS.map(hold => ({ value: hold, label: WHERE[hold] }))} onChange={hold => set({ hold })} />
    <Slider label="Size" shown={spot.size + '%'} min={1} max={60} step={0.5} value={spot.size} title="Height, in percent of the shorter side of the video" onChange={size => set({ size })} />
    <Slider label="Sideways" shown={spot.x + '%'} min={-30} max={50} step={0.5} value={spot.x} title="Distance from the edge it keeps to" onChange={x => set({ x })} />
    <Slider label="Up and down" shown={spot.y + '%'} min={-30} max={50} step={0.5} value={spot.y} title="Distance from the edge it keeps to" onChange={y => set({ y })} />
    {own && <button type="button" className="text-button" onClick={() => { const { [shape]: _gone, ...rest } = place; onChange(rest as Place) }}>Use the same place in both shapes</button>}
  </>
}

/** What a style shows in every video: words or a picture that keep to a corner or an edge. */
export function FixedItems({ recipe, onChange }: { recipe: Recipe; onChange: (patch: Partial<Recipe>) => void }) {
  const [problem, say] = useState('')
  const list = recipe.fixed ?? []
  const keep = (fixed: Fixed[], more: Partial<Recipe> = {}) => onChange({ ...more, fixed: fixed.length ? fixed : undefined })
  const change = (id: string, patch: Partial<Fixed>) => keep(list.map(entry => entry.id === id ? { ...entry, ...patch } as Fixed : entry))
  const freshId = () => { for (let at = 1; ; at++) if (!list.some(entry => entry.id === `item-${at}`)) return `item-${at}` }
  const place: Place = { hold: 'top-left', x: 0, y: 0, size: 5 }
  const addPicture = async () => {
    say('')
    try {
      if (!isTauri()) throw Error('Pictures can be added in the desktop app.')
      const path = await open({ title: 'Choose a picture, such as a logo', multiple: false, filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
      if (typeof path !== 'string') return
      const info = await invoke<{ width: number; height: number }>('probe_media', { path })
      const id = recipe.id ?? crypto.randomUUID()
      const added = await addStyleFile(id, path)
      keep([...list, { id: freshId(), kind: 'picture', file: added.name, width: info.width, height: info.height, when: 'all', place: { ...place, size: 12 } }], { id, folder: added.path.replace(/[\\/]files[\\/][^\\/]+$/, '') })
    } catch (error) { say(error instanceof Error ? error.message : String(error)) }
  }
  return <fieldset className="caption-group"><legend>In every video</legend>
    {list.map(entry => <div key={entry.id} className="style-fixed">
      <div className="style-fixed-head">
        {entry.kind === 'text'
          ? <input type="text" aria-label="Words to show" maxLength={200} value={entry.text} onChange={event => { if (event.target.value.trim()) change(entry.id, { text: event.target.value }) }} />
          : <b>{entry.file}</b>}
        <button type="button" className="icon-button" title="Remove" aria-label={`Remove ${entry.kind === 'text' ? entry.text : entry.file}`} onClick={() => keep(list.filter(other => other !== entry))}><Trash2 size={13} aria-hidden="true" /></button>
      </div>
      {entry.kind === 'text' && <Choice label="Text style" value={entry.title} options={titles.map(value => ({ value, label: value }))} onChange={title => change(entry.id, { title })} />}
      <Choice label="Shows" value={entry.when} options={[{ value: 'all' as When, label: 'The whole video' }, { value: 'start' as When, label: 'At the start' }, { value: 'end' as When, label: 'At the end' }]} onChange={when => change(entry.id, { when })} />
      {entry.when !== 'all' && <Slider label="For" shown={(entry.seconds ?? 5) + ' s'} min={0.5} max={30} step={0.5} value={entry.seconds ?? 5} onChange={seconds => change(entry.id, { seconds })} />}
      <PlaceFields place={entry.place} onChange={next => change(entry.id, { place: next })} />
    </div>)}
    {problem && <p className="edit-hint" role="alert">{problem}</p>}
    <div className="style-tools">
      <button type="button" className="button outline small" disabled={list.length >= MAX_FIXED} onClick={() => keep([...list, { id: freshId(), kind: 'text', text: 'Your name', title: 'Name tag', when: 'all', place }])}><Plus size={13} aria-hidden="true" /> Words</button>
      <button type="button" className="button outline small" disabled={list.length >= MAX_FIXED} onClick={() => void addPicture()}><ImagePlus size={13} aria-hidden="true" /> Picture</button>
    </div>
  </fieldset>
}
