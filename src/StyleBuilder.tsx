import { ArrowLeft } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { EFFECTS, MAX_TRANSITION, MIN_TRANSITION, TRANSITIONS } from './edit-doc'
import { captionStyles, withCaptionStyle } from './edit-caption-look'
import { FONTS, filters, ranges, titles, type Props } from './edit-properties'
import type { Recipe } from './edit-styles'
import { CaptionSettings, ColourField } from './edits/CaptionSettings'
import { artNames } from './style-art'
import { artName } from './style-sample'
import { BothShapes } from './styles/BothShapes'
import { CardFields } from './styles/CardFields'
import { LookFields } from './styles/LookFields'
import { FixedItems } from './styles/FixedItems'
import { fontLabel } from './styles/font-names'
import { OwnFontButton } from './styles/OwnFontButton'
import { addStyleFile } from './styles/store'
import { TITLE_LOOKS } from './edit-title-styles'
import { Choice, Slider, Toggle } from './ui/controls'

const list = (names: readonly string[]) => names.map(value => ({ value, label: value }))
const merged = (old: Props | undefined, patch: Props): Props | undefined => {
  const next = Object.fromEntries(Object.entries({ ...old, ...patch }).filter(([, value]) => value !== undefined)) as Props
  return Object.keys(next).length ? next : undefined
}
const Part = ({ name, children }: { name: string; children: ReactNode }) => <fieldset className="caption-group"><legend>{name}</legend>{children}</fieldset>

/** Makes or changes a style of the person's own. It needs no video: the sample shows every setting on a drawn scene. */
export function StyleBuilder({ start, taken, note, canTry, onTry, onSave, onBack }: {
  start: Recipe
  /** Names other styles already have, in lower case. */
  taken: readonly string[]
  /** Where the first settings came from. */
  note?: string
  canTry: boolean
  onTry: (recipe: Recipe) => void
  /** Says what went wrong, or nothing when it was kept. */
  onSave: (recipe: Recipe) => Promise<string | undefined>
  onBack: () => void
}) {
  const [recipe, change] = useState<Recipe>(() => ({ ...start, art: artName(start) }))
  const [saving, busy] = useState(false)
  const [problem, tell] = useState('')
  const set = (patch: Partial<Recipe>) => { tell(''); change(current => ({ ...current, ...patch })) }
  const name = recipe.name.trim()
  const save = async () => {
    if (!name) { tell('Give the style a name first.'); return }
    if (taken.includes(name.toLowerCase())) { tell('Another style already has that name.'); return }
    busy(true)
    const wrong = await onSave({ ...recipe, name })
    // When it was kept this form is gone.
    if (wrong) { tell(wrong); busy(false) }
  }
  const title = recipe.titleSet ?? {}
  const own = (recipe.fonts ?? []).map(font => font.name)
  return <section className="style-page style-builder" aria-label="Style settings">
    <div className="style-nav"><button type="button" className="text-button" autoFocus onClick={onBack}><ArrowLeft size={14} aria-hidden="true" /> All styles</button></div>
    <div className="style-builder-top">
      <BothShapes recipe={recipe} />
    </div>
    {note && <p className="edit-hint">{note}</p>}
    <label className="style-name">Name<input type="text" maxLength={60} value={recipe.name} placeholder="My style" onChange={event => set({ name: event.target.value })} /></label>
    <Choice label="Sample scene" value={artName(recipe)} options={list(artNames)} onChange={art => set({ art })} />
    <Part name="Pace">
      <Slider label="A new shot about every" shown={recipe.shot + ' s'} min={0.5} max={30} step={0.5} value={recipe.shot} onChange={shot => set({ shot })} />
      <Toggle label="Cut on the beat of the music" on={!!recipe.beats} onChange={beats => set({ beats })} />
    </Part>
    <Part name="Between shots">
      <Choice label="Transition" value={recipe.transition} options={[{ value: 'none' as Recipe['transition'], label: 'Straight cut' }, ...TRANSITIONS.map(entry => ({ value: entry.kind as Recipe['transition'], label: entry.label, detail: entry.family }))]} onChange={transition => set({ transition })} />
      {recipe.transition !== 'none' && <Slider label="Length" shown={(recipe.blend ?? 0.4).toFixed(1) + ' s'} min={MIN_TRANSITION} max={MAX_TRANSITION} step={0.1} value={recipe.blend ?? 0.4} onChange={blend => set({ blend })} />}
    </Part>
    <Part name="Picture">
      <Choice label="Color look" value={recipe.filter} options={[{ value: '', label: 'As filmed' }, ...list(Object.keys(filters))]} onChange={filter => set({ filter })} />
      {recipe.filter && <Slider label="Strength" shown={(recipe.intensity ?? 80) + '%'} min={0} max={100} step={5} value={recipe.intensity ?? 80} onChange={intensity => set({ intensity })} />}
      <Choice label="Effect" value={recipe.effect ?? ''} options={[{ value: '', label: 'None' }, ...EFFECTS.map(entry => ({ value: entry.kind as string, label: entry.label, detail: entry.family }))]} onChange={kind => set({ effect: EFFECTS.find(entry => entry.kind === kind)?.kind })} />
    </Part>
    <LookFields recipe={recipe} onChange={set} />
    <Part name="Titles">
      <Choice label="Title style" value={recipe.title} options={titles.map(value => ({ value, label: value, detail: TITLE_LOOKS.find(look => look.name === value)?.family }))} onChange={look => set({ title: look })} />
      <Choice label="Typeface" value={title.font ?? ''} options={[{ value: '', label: 'From the look' }, ...list(FONTS), ...own.map(value => ({ value, label: fontLabel(value) }))]} onChange={font => set({ titleSet: merged(title, { font: font || undefined }) })} />
      <OwnFontButton keep={async path => { const id = recipe.id ?? crypto.randomUUID(); set({ id }); return addStyleFile(id, path) }}
        onFont={font => set({ folder: font.path.replace(/[\\/]files[\\/][^\\/]+$/, ''), fonts: [...(recipe.fonts ?? []).filter(entry => entry.name !== font.name), { name: font.name, file: font.file }], titleSet: merged(title, { font: font.name }) })} />
      <Slider label="Size" shown={String(title.size ?? ranges.size[2])} min={ranges.size[0]} max={ranges.size[1]} step={1} value={title.size ?? ranges.size[2]} onChange={size => set({ titleSet: merged(title, { size }) })} onReset={() => set({ titleSet: merged(title, { size: undefined }) })} />
      <ColourField label={title.color ? 'Letters' : 'Letters (from the look)'} value={title.color ?? '#ffffff'} onChange={color => set({ titleSet: merged(title, { color }) })} />
      <Choice label="How they arrive" value={title.animation ?? 'Fade'} options={list(['None', 'Fade', 'Rise', 'Pop'])} onChange={animation => set({ titleSet: merged(title, { animation: animation as Props['animation'] }) })} />
      <Toggle label="Second title near the end" on={!!recipe.closing} onChange={closing => set({ closing })} />
    </Part>
    <Part name="Captions">
      <Choice label="Caption style" value={recipe.caption} options={[...list(captionStyles), { value: 'Off', label: 'No captions' }]} onChange={caption => set({ caption })} />
    </Part>
    {recipe.caption !== 'Off' && <CaptionSettings props={withCaptionStyle({}, recipe.caption, recipe.captionSet)} fonts={own} onChange={patch => set({ captionSet: merged(recipe.captionSet, patch) })} />}
    <CardFields recipe={recipe} onChange={set} />
    <FixedItems recipe={recipe} onChange={set} />
    <div className="style-save">
      {problem && <p className="edit-hint" role="alert">{problem}</p>}
      <button type="button" className="button primary" disabled={saving} onClick={() => void save()}>Save style</button>
      {canTry && <button type="button" className="button outline" onClick={() => onTry({ ...recipe, name: name || 'My style' })}>Try on my video</button>}
    </div>
  </section>
}
