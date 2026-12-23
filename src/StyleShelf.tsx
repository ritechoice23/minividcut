import { ArrowLeft, ChevronLeft, ChevronRight, Copy, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { ReferenceStyle } from './EditAnalysis'
import { keepPresets, MAX_PRESETS, presets } from './edit-director'
import { recipes, type Recipe } from './edit-styles'
import { ShelfFilter } from './edits/ShelfFilter'
import { StyleBuilder } from './StyleBuilder'
import { stillPreferred, StyleSample } from './StyleSample'
import { artName, styleDetails } from './style-sample.ts'

/** One style in a list. It moves while it is pointed at, unless the person prefers things still. */
export function StyleCard({ recipe, pressed, title, onClick }: { recipe: Recipe; pressed?: boolean; title: string; onClick: () => void }) {
  const [playing, play] = useState(false)
  const start = () => { if (!stillPreferred()) play(true) }
  const stop = () => play(false)
  return <button type="button" className="style-card" aria-pressed={pressed} title={title} onClick={onClick}
    onPointerEnter={start} onPointerLeave={stop} onFocus={start} onBlur={stop}>
    <StyleSample recipe={recipe} playing={playing} onStop={stop} />
    <span>{recipe.name}</span>
  </button>
}

function StylePage({ recipe, own, canTry, back, move, onTry, onAdd, onEdit, onCopy, onDelete }: {
  recipe: Recipe; own: boolean; canTry: boolean; back: () => void; move: (by: number) => void; onTry: () => void; onAdd: () => void
  onEdit: () => void; onCopy: () => void; onDelete: () => void
}) {
  const [playing, play] = useState(() => !stillPreferred())
  return <section className="style-page" aria-label={recipe.name}>
    <div className="style-nav">
      <button type="button" className="text-button" autoFocus onClick={back}><ArrowLeft size={14} aria-hidden="true" /> All styles</button>
      <span>
        <button type="button" className="icon-button" aria-label="Previous style" title="Previous style" onClick={() => move(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
        <button type="button" className="icon-button" aria-label="Next style" title="Next style" onClick={() => move(1)}><ChevronRight size={16} aria-hidden="true" /></button>
      </span>
    </div>
    <div className="style-stage">
      <StyleSample recipe={recipe} playing={playing} onStop={() => play(false)} />
      <button type="button" className="icon-button" aria-label={playing ? 'Pause the sample' : 'Play the sample'} title={playing ? 'Pause' : 'Play'} onClick={() => play(!playing)}>
        {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}</button>
    </div>
    <h3 aria-live="polite">{recipe.name}</h3>
    <dl>{styleDetails(recipe).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {canTry
      ? <button type="button" className="button primary" onClick={onTry}>Try on my video</button>
      : <button type="button" className="button primary" onClick={onAdd}><Plus size={14} aria-hidden="true" /> Add a video to try this</button>}
    <div className="style-tools">
      {own && <button type="button" className="button outline small" onClick={onEdit}><Pencil size={13} aria-hidden="true" /> Edit</button>}
      <button type="button" className="button outline small" onClick={onCopy}><Copy size={13} aria-hidden="true" /> {own ? 'Duplicate' : 'Make it mine'}</button>
      {own && <button type="button" className="button outline small" onClick={onDelete}><Trash2 size={13} aria-hidden="true" /> Delete</button>}
    </div>
    {canTry && <p className="edit-hint">You see it as a preview first. Nothing changes until you keep it.</p>}
  </section>
}

const FAMILIES = [...new Set(recipes.map(recipe => recipe.category))]
const blank = (): Recipe => ({ version: 1, name: '', category: 'Saved', shot: 5, transition: 'crossfade', filter: '', title: 'Bold', caption: 'Highlight', art: 'Talking head' })

/** The Styles panel: every style on its own scene, a page for each before it touches the timeline, and the maker of own styles. */
export function StyleShelf({ canTry, onStyle, onAdd }: { canTry: boolean; onStyle: (recipe: Recipe) => void; onAdd: () => void }) {
  const [saved, reload] = useState(presets)
  const [open, show] = useState<number | null>(null)
  const [making, make] = useState<{ start: Recipe; replaces?: string; note?: string }>()
  const [query, search] = useState('')
  const [family, choose] = useState('All')
  const [note, say] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const place = useRef({ scroll: 0, card: -1 })
  const all = [...recipes, ...saved]
  // Coming back lands on the same card at the same place.
  useLayoutEffect(() => {
    if (!body.current) return
    if (open !== null || making) { body.current.scrollTop = 0; return }
    if (place.current.card < 0) return
    body.current.scrollTop = place.current.scroll
    body.current.querySelector<HTMLElement>(`[data-style="${place.current.card}"] .style-card`)?.focus({ preventScroll: true })
  }, [open, making])
  const enter = (index: number) => { say(''); place.current = { scroll: body.current?.scrollTop ?? 0, card: index }; show(index) }
  const freeName = (name: string) => {
    const used = new Set(all.map(recipe => recipe.name.toLowerCase()))
    for (let at = 1; ; at++) { const next = at === 1 ? name : `${name} ${at}`; if (!used.has(next.toLowerCase())) return next }
  }
  const begin = (start: Recipe, more: { replaces?: string; note?: string } = {}) => {
    if (!more.replaces && saved.length >= MAX_PRESETS) { say(`You have ${MAX_PRESETS} styles of your own. Delete one first.`); return }
    say('')
    make({ start, ...more })
  }
  const store = (recipe: Recipe) => {
    const rest = saved.filter(entry => entry.name !== making?.replaces)
    if (!keepPresets([{ ...recipe, category: 'Saved' }, ...rest])) return 'The style could not be saved on this computer.'
    reload(presets())
    make(undefined)
    place.current.card = recipes.length
    show(recipes.length)
  }
  const remove = (recipe: Recipe) => {
    if (!window.confirm(`Delete the style ${recipe.name}?`)) return
    if (!keepPresets(saved.filter(entry => entry.name !== recipe.name))) { say('The style could not be deleted.'); return }
    place.current.card = -1
    reload(presets())
    show(null)
  }
  const wanted = query.trim().toLowerCase()
  const fits = (recipe: Recipe) => wanted ? [recipe.name, recipe.category, ...styleDetails(recipe).map(detail => detail.value)].join(' ').toLowerCase().includes(wanted) : family === 'All' || recipe.category === family
  const card = (recipe: Recipe, index: number) => fits(recipe) && <div key={`${index}${recipe.name}`} data-style={index}><StyleCard recipe={recipe} title={`See what ${recipe.name} looks like`} onClick={() => enter(index)} /></div>
  const current = open !== null ? all[open] : undefined
  return <>
    <div className="shelf-head"><h2>Styles</h2>
      {!making && !current && <button type="button" className="button primary small" onClick={() => begin({ ...blank(), name: freeName('My style') })}><Plus size={14} aria-hidden="true" /> New style</button>}</div>
    <div className="edit-panel-body studio-shelf" ref={body}>
      {making
        ? <StyleBuilder key={making.start.name + making.replaces} start={making.start} note={making.note} canTry={canTry} onTry={onStyle} onSave={store} onBack={() => make(undefined)}
          taken={all.map(recipe => recipe.name.toLowerCase()).filter(name => name !== making.replaces?.toLowerCase())} />
        : current
          ? <StylePage key={open} recipe={current} own={open! >= recipes.length} canTry={canTry} back={() => show(null)} onAdd={onAdd} onTry={() => onStyle(current)}
            onEdit={() => begin(current, { replaces: current.name })} onDelete={() => remove(current)}
            onCopy={() => begin({ ...current, name: freeName(`My ${current.name.replace(/^My /, '')}`), category: 'Saved', art: artName(current) })}
            move={by => { const next = (open! + by + all.length) % all.length; place.current.card = next; show(next) }} />
          : <>
            <div className="style-start">
              <ReferenceStyle onDraft={(recipe, found) => begin({ ...recipe, name: freeName(recipe.name) }, { note: found })} />
            </div>
            {note && <p className="edit-hint" role="status">{note}</p>}
            <ShelfFilter what="styles" families={FAMILIES} family={wanted ? '' : family} choose={name => { choose(name); search('') }} query={query} search={search} />
            {saved.length > 0 && (wanted ? saved.some(fits) : family === 'All') && <>
              <h3 className="shelf-title">Your styles</h3>
              <div className="style-cards">{saved.map((recipe, at) => card(recipe, recipes.length + at))}</div>
              <h3 className="shelf-title">Ready to use</h3>
            </>}
            <div className="style-cards">{recipes.map(card)}</div>
            {!all.some(fits) && <p className="edit-hint">No style matches that.</p>}
          </>}
    </div>
  </>
}
