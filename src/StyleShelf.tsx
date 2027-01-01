import { ArrowLeft, ChevronLeft, ChevronRight, Copy, FileDown, FileUp, Palette, Pencil, Plus, Trash2 } from 'lucide-react'
import { isTauri } from '@tauri-apps/api/core'
import { open as openFile, save as saveFile } from '@tauri-apps/plugin-dialog'
import { useLayoutEffect, useRef, useState } from 'react'
import { ReferenceStyle } from './EditAnalysis'
import { recipes, type Recipe } from './edit-styles'
import { ShelfFilter } from './edits/ShelfFilter'
import { StyleBuilder } from './StyleBuilder'
import { stillPreferred, StyleSample } from './StyleSample'
import { artName, styleDetails } from './style-sample.ts'
import { BothShapes } from './styles/BothShapes'
import { editAsStyle } from './styles/keep-edit'
import type { EditDocument } from './edit-doc'
import { copyStyle, dropStyle, exportStyle, importStyle, keepStyle, MAX_PRESETS, useLeftOut, usePresets, useStylesProblem } from './styles/store'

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

function StylePage({ recipe, own, canTry, back, move, onTry, onAdd, onEdit, onCopy, onDelete, onExport }: {
  recipe: Recipe; own: boolean; canTry: boolean; back: () => void; move: (by: number) => void; onTry: () => void; onAdd: () => void
  onEdit: () => void; onCopy: () => void; onDelete: () => void; onExport?: () => void
}) {
  const left = useLeftOut(recipe.id)
  return <section className="style-page" aria-label={recipe.name}>
    <div className="style-nav">
      <button type="button" className="text-button" autoFocus onClick={back}><ArrowLeft size={14} aria-hidden="true" /> All styles</button>
      <span>
        <button type="button" className="icon-button" aria-label="Previous style" title="Previous style" onClick={() => move(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
        <button type="button" className="icon-button" aria-label="Next style" title="Next style" onClick={() => move(1)}><ChevronRight size={16} aria-hidden="true" /></button>
      </span>
    </div>
    <BothShapes recipe={recipe} />
    <h3 aria-live="polite">{recipe.name}</h3>
    <dl>{styleDetails(recipe).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {left && <p className="edit-hint" role="status">Left out, because this version could not read it: {left.join(', ')}.</p>}
    {canTry
      ? <button type="button" className="button primary" onClick={onTry}>Try on my video</button>
      : <button type="button" className="button primary" onClick={onAdd}><Plus size={14} aria-hidden="true" /> Add a video to try this</button>}
    <div className="style-tools">
      {own && <button type="button" className="button outline small" onClick={onEdit}><Pencil size={13} aria-hidden="true" /> Edit</button>}
      <button type="button" className="button outline small" onClick={onCopy}><Copy size={13} aria-hidden="true" /> {own ? 'Duplicate' : 'Make it mine'}</button>
      {onExport && <button type="button" className="button outline small" title="Save it as one file, with its pictures and fonts, to use on another computer" onClick={onExport}><FileDown size={13} aria-hidden="true" /> Export</button>}
      {own && <button type="button" className="button outline small" onClick={onDelete}><Trash2 size={13} aria-hidden="true" /> Delete</button>}
    </div>
    {canTry && <p className="edit-hint">You see it as a preview first. Nothing changes until you keep it.</p>}
  </section>
}

const FAMILIES = [...new Set(recipes.map(recipe => recipe.category))]
const blank = (): Recipe => ({ version: 2, name: '', category: 'Saved', shot: 5, transition: 'crossfade', filter: '', title: 'Bold', caption: 'Highlight', art: 'Talking head' })

/** The Styles panel: every style on its own scene, a page for each before it touches the timeline, and the maker of own styles. */
export function StyleShelf({ doc, canTry, onStyle, onAdd }: { doc?: EditDocument; canTry: boolean; onStyle: (recipe: Recipe) => void; onAdd: () => void }) {
  const saved = usePresets()
  const trouble = useStylesProblem()
  const [open, show] = useState<number | null>(null)
  const [making, make] = useState<{ start: Recipe; replaces?: string; note?: string }>()
  const [query, search] = useState('')
  const [family, choose] = useState('All')
  const [note, say] = useState('')
  const [working, work] = useState(false)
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
  const problem = (error: unknown) => error instanceof Error ? error.message : String(error)
  const store = async (recipe: Recipe) => {
    try { await keepStyle(recipe, making?.replaces) } catch (error) { return problem(error) }
    make(undefined)
    place.current.card = recipes.length
    show(recipes.length)
  }
  const remove = async (recipe: Recipe) => {
    if (!window.confirm(`Delete the style ${recipe.name}?`)) return
    try { await dropStyle(recipe) } catch (error) { show(null); say(problem(error)); return }
    place.current.card = -1
    show(null)
  }
  const copy = async (recipe: Recipe) => {
    try { begin({ ...await copyStyle(recipe, freeName(`My ${recipe.name.replace(/^My /, '')}`)), category: 'Saved', art: artName(recipe) }) } catch (error) { show(null); say(problem(error)) }
  }
  const fromEdit = async () => {
    if (!doc || working) return
    say(''); work(true)
    try {
      const { recipe, unmatched } = await editAsStyle(doc, freeName(doc.name.slice(0, 54) || 'My style'))
      begin(recipe, { note: 'Taken from this edit: its colors, captions, cards, layers and sound.' + (unmatched ? ` Faces in new videos cannot be matched to it: ${unmatched}` : '') })
    } catch (error) { say(problem(error)) } finally { work(false) }
  }
  const bringIn = async () => {
    say('')
    try {
      const path = await openFile({ title: 'Choose a style to import', multiple: false, filters: [{ name: 'MiniVidCut style', extensions: ['zip'] }] })
      if (typeof path !== 'string') return
      const used = new Set(all.map(recipe => recipe.name.toLowerCase()))
      const { recipe, left } = await importStyle(path, name => used.has(name.toLowerCase()))
      say(`Imported ${recipe.name}.` + (left.length ? ` Left out, because this version could not read it: ${left.join(', ')}.` : ''))
    } catch (error) { say(problem(error)) }
  }
  const sendOut = async (recipe: Recipe) => {
    try {
      const path = await saveFile({ title: 'Export this style', defaultPath: recipe.name.replace(/[\\/:*?"<>|]/g, '-') + '.zip', filters: [{ name: 'MiniVidCut style', extensions: ['zip'] }] })
      if (!path) return
      await exportStyle(recipe.id!, path)
      show(null)
      say(`Saved ${recipe.name} to ${path}. Share it only if you may share the fonts, pictures and sounds in it.`)
    } catch (error) { show(null); say(problem(error)) }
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
            onEdit={() => begin(current, { replaces: current.name })} onDelete={() => void remove(current)}
            onCopy={() => void copy(current)} onExport={current.id && isTauri() ? () => void sendOut(current) : undefined}
            move={by => { const next = (open! + by + all.length) % all.length; place.current.card = next; show(next) }} />
          : <>
            <div className="style-start">
              <ReferenceStyle onDraft={(recipe, found) => begin({ ...recipe, name: freeName(recipe.name) }, { note: found })} />
              {doc && canTry && <button type="button" className="button small outline" disabled={working} title="Keeps how this edit looks, to use on your next video" onClick={() => void fromEdit()}><Palette size={14} aria-hidden="true" /> {working ? 'Reading the edit' : 'From this edit'}</button>}
              {isTauri() && <button type="button" className="button small outline" title="Adds a style somebody exported" onClick={() => void bringIn()}><FileUp size={14} aria-hidden="true" /> Import</button>}
            </div>
            {trouble && <p className="edit-hint" role="alert">{trouble}</p>}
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
