import { useState } from 'react'
import { BEHIND } from '../edit-properties'
import type { Recipe } from '../edit-styles'
import { GradeFields } from '../grade/GradePanel'
import { MasterFields } from '../edits/MasterPanel'
import { Slider, Toggle } from '../ui/controls'
import { ADJUST, type Zoom } from './look'

/** The picture and sound a style sets: its colors, the room behind the person, movement at the cuts and the mix. */
export function LookFields({ recipe, onChange }: { recipe: Recipe; onChange: (patch: Partial<Recipe>) => void }) {
  const [part, pick] = useState<'grade' | 'roomGrade'>('grade')
  const apart = recipe.behind?.with === 'own', which = apart ? part : 'grade'
  const zoom: Zoom = recipe.zoom ?? { to: 108, x: 50, y: 40, push: 2 }
  const music = recipe.music ?? { gain: -6, dip: -12 }
  const move = (key: keyof Zoom, label: string, min: number, max: number, step = 1) => <Slider label={label} shown={zoom[key] + '%'} min={min} max={max} step={step} value={zoom[key]} onChange={value => onChange({ zoom: { ...zoom, [key]: value } })} />
  return <>
    <fieldset className="caption-group"><legend>Colors</legend>
      {recipe.match && <><p className="edit-hint">This style remembers how faces look in its approved edit. Under Colors, a new video can be matched to it.</p>
        <button type="button" className="text-button" onClick={() => onChange({ match: undefined })}>Forget the approved look</button></>}
      <Toggle label="Color the person and their background apart" on={apart} title="The person is outlined on this computer" onChange={on => onChange(on ? { behind: { ...BEHIND, with: 'own', repair: 70 } } : { behind: undefined, roomGrade: undefined })} />
      {apart && <div className="grade-part" role="group" aria-label="What to color">{(['grade', 'roomGrade'] as const).map(name => <button key={name} type="button" className="button small outline" aria-pressed={which === name} onClick={() => pick(name)}>{name === 'grade' ? 'Person' : 'Background'}</button>)}</div>}
      <GradeFields key={which} grade={recipe[which]} onChange={grade => onChange({ [which]: grade })} onDone={() => {}} />
      {recipe.adjust && <>{ADJUST.map(key => <Slider key={key} label={key[0].toUpperCase() + key.slice(1)} shown={String(Math.round(recipe.adjust?.[key] ?? 0))} min={-50} max={50} step={1} value={recipe.adjust?.[key] ?? 0} onChange={value => onChange({ adjust: { ...recipe.adjust, [key]: value } })} />)}
        <button type="button" className="text-button" onClick={() => onChange({ adjust: undefined })}>Leave these four alone</button></>}
      <Slider label="Film grain" shown={(recipe.grain ?? 0) + '%'} min={0} max={100} step={1} value={recipe.grain ?? 0} onChange={grain => onChange({ grain: grain || undefined })} />
    </fieldset>
    <fieldset className="caption-group"><legend>Movement</legend>
      <Toggle label="Closer on every other shot" on={!!recipe.zoom} title="Hides the jump where a pause was cut out" onChange={on => onChange({ zoom: on ? zoom : undefined })} />
      {recipe.zoom && <>{move('to', 'Closer shot', 100, 150, 0.5)}{move('push', 'Slow drift closer', 0, 15, 0.1)}{move('x', 'Held around, sideways', 0, 100)}{move('y', 'Held around, up and down', 0, 100)}</>}
    </fieldset>
    <fieldset className="caption-group"><legend>Sound</legend>
      <Toggle label="Studio voice" on={!!recipe.voice} title="Evens out the voice and makes it clearer" onChange={on => onChange({ voice: on || undefined })} />
      <MasterFields master={recipe.master} onChange={master => onChange({ master })} />
      <Toggle label="Set how music sits" on={!!recipe.music} onChange={on => onChange({ music: on ? music : undefined })} />
      {recipe.music && <>
        <Slider label="Music volume" shown={music.gain + ' dB'} min={-40} max={6} step={0.5} value={music.gain} onChange={gain => onChange({ music: { ...music, gain } })} />
        <Slider label="Lowered under speech" shown={music.dip + ' dB'} min={-40} max={0} step={0.5} value={music.dip} onChange={dip => onChange({ music: { ...music, dip } })} />
        <Toggle label="End with the song’s own ending" on={!!music.ending} title="Starts the song later, so that it finishes where the video does" onChange={on => { const { ending: _old, ...rest } = music; onChange({ music: on ? { ...rest, ending: true } : rest }) }} />
      </>}
    </fieldset>
  </>
}
