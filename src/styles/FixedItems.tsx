import { useState } from 'react'
import { ImagePlus, Plus, Trash2 } from 'lucide-react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { titles } from '../edit-properties'
import type { Recipe } from '../edit-styles'
import { Choice, Slider, Toggle } from '../ui/controls'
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

/** The field can be empty while it is typed in. Words that were cleared come back when it is left. */
function Words({ text, onChange }: { text: string; onChange: (text: string) => void }) {
  const [draft, type] = useState<string>()
  return <input type="text" aria-label="Words to show" maxLength={200} value={draft ?? text} onBlur={() => type(undefined)} onChange={event => { type(event.target.value); if (event.target.value.trim()) onChange(event.target.value) }} />
}

/** What a style shows in every video: words or a picture that keep to a corner or an edge. */
export function FixedItems({ recipe, onChange }: { recipe: Recipe; onChange: (patch: Partial<Recipe>) => void }) {
  const [problem, say] = useState('')
  const list = recipe.fixed ?? []
  const keep = (fixed: Fixed[], more: Partial<Recipe> = {}) => onChange({ ...more, fixed: fixed.length ? fixed : undefined })
  const change = (id: string, patch: Partial<Fixed>) => keep(list.map(entry => entry.id === id ? { ...entry, ...patch } as Fixed : entry))
  const freshId = () => { for (let at = 1; ; at++) if (!list.some(entry => entry.id === `item-${at}`)) return `item-${at}` }
  const place: Place = { hold: 'top-left', x: 0, y: 0, size: 5 }
  const addPicture = async (film?: 'before' | 'after') => {
    say('')
    try {
      if (!isTauri()) throw Error('Pictures can be added in the desktop app.')
      const path = await open({ title: film ? `Choose ${film === 'before' ? 'an opening' : 'a closing'} video` : 'Choose a picture, such as a logo', multiple: false, filters: [film ? { name: 'Videos', extensions: ['mp4', 'mov', 'webm'] } : { name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
      if (typeof path !== 'string') return
      const info = await invoke<{ width: number; height: number; duration: number }>('probe_media', { path })
      const id = recipe.id ?? crypto.randomUUID()
      const added = await addStyleFile(id, path)
      keep([...list, film ? { id: freshId(), kind: 'video', file: added.name, width: info.width, height: info.height, seconds: Math.round(info.duration * 1000) / 1000, when: film, place } : { id: freshId(), kind: 'picture', file: added.name, width: info.width, height: info.height, when: 'all', place: { ...place, size: 12 } }], { id, folder: added.path.replace(/[\\/]files[\\/][^\\/]+$/, '') })
    } catch (error) { say(error instanceof Error ? error.message : String(error)) }
  }
  return <fieldset className="caption-group"><legend>In every video</legend>
    {list.map(entry => <div key={entry.id} className="style-fixed">
      <div className="style-fixed-head">
        {entry.kind === 'text'
          ? <Words text={entry.text} onChange={text => change(entry.id, { text })} />
          : <b>{entry.kind === 'shade' ? 'Shade for words' : entry.file}</b>}
        <button type="button" className="icon-button" title="Remove" aria-label={`Remove ${entry.kind === 'text' ? entry.text : entry.kind === 'shade' ? 'the shade' : entry.file}`} onClick={() => keep(list.filter(other => other !== entry))}><Trash2 size={13} aria-hidden="true" /></button>
      </div>
      {entry.kind === 'text' && <Choice label="Text style" value={entry.title} options={titles.map(value => ({ value, label: value }))} onChange={title => change(entry.id, { title })} />}
      {entry.kind === 'shade' && <>
        <label className="studio-choice">Color<input type="color" value={entry.color} onChange={event => change(entry.id, { color: event.target.value })} /></label>
        <Choice label="Grows from" value={entry.from} options={[{ value: 'bottom', label: 'The bottom' }, { value: 'top', label: 'The top' }, { value: 'left', label: 'The left' }, { value: 'right', label: 'The right' }, { value: 'all', label: 'The whole frame' }]} onChange={from => change(entry.id, { from })} />
        <Slider label="Reaches" shown={entry.size + '%'} min={5} max={100} step={1} value={entry.size} onChange={size => change(entry.id, { size })} />
        <Slider label="Strength" shown={entry.opacity + '%'} min={1} max={100} step={1} value={entry.opacity} onChange={opacity => change(entry.id, { opacity })} />
      </>}
      {entry.kind === 'picture' && <Toggle label="Fill the whole frame" on={!!entry.cover} onChange={on => change(entry.id, { cover: on || undefined })} />}
      {entry.kind === 'picture' && entry.cover && <Choice label="Blending" value={entry.blend ?? ''} options={[{ value: '', label: 'Normal' }, { value: 'multiply', label: 'Darken' }, { value: 'screen', label: 'Lighten' }, { value: 'overlay', label: 'Contrast' }]} onChange={blend => change(entry.id, { blend: blend || undefined })} />}
      {entry.kind !== 'video' && <Toggle label="Stands behind the person" on={!!entry.behind} title="Needs the background of the person as a layer of its own" onChange={on => change(entry.id, { behind: on || undefined })} />}
      {entry.kind === 'video' ? <p className="edit-hint">{entry.when === 'before' ? 'Plays before the first shot.' : 'Plays after the last shot.'}</p> : <Choice label="Shows" value={entry.when} options={[{ value: 'all' as When, label: 'The whole video' }, { value: 'start' as When, label: 'At the start' }, { value: 'end' as When, label: 'At the end' }]} onChange={when => change(entry.id, { when })} />}
      {entry.kind !== 'video' && entry.when !== 'all' && <Slider label="For" shown={(entry.seconds ?? 5) + ' s'} min={0.5} max={30} step={0.5} value={entry.seconds ?? 5} onChange={seconds => change(entry.id, { seconds })} />}
      {(entry.kind === 'text' || (entry.kind === 'picture' && !entry.cover)) && <PlaceFields place={entry.place} onChange={next => change(entry.id, { place: next })} />}
    </div>)}
    {problem && <p className="edit-hint" role="alert">{problem}</p>}
    <div className="style-tools">
      <button type="button" className="button outline small" disabled={list.length >= MAX_FIXED} onClick={() => keep([...list, { id: freshId(), kind: 'text', text: 'Your name', title: 'Name tag', when: 'all', place }])}><Plus size={13} aria-hidden="true" /> Words</button>
      <button type="button" className="button outline small" disabled={list.length >= MAX_FIXED} onClick={() => void addPicture()}><ImagePlus size={13} aria-hidden="true" /> Picture</button>
      <button type="button" className="button outline small" disabled={list.length >= MAX_FIXED} onClick={() => keep([...list, { id: freshId(), kind: 'shade', color: '#0c0c14', opacity: 75, from: 'bottom', size: 45, when: 'all', place }])}><Plus size={13} aria-hidden="true" /> Shade</button>
      <button type="button" className="button outline small" disabled={list.length >= MAX_FIXED || list.some(entry => entry.when === 'before')} onClick={() => void addPicture('before')}><Plus size={13} aria-hidden="true" /> Opening video</button>
      <button type="button" className="button outline small" disabled={list.length >= MAX_FIXED || list.some(entry => entry.kind === 'video' && entry.when === 'after')} onClick={() => void addPicture('after')}><Plus size={13} aria-hidden="true" /> Closing video</button>
    </div>
  </fieldset>
}
