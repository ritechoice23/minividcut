import { ArrowLeft, ChevronLeft, ChevronRight, Pause, Play, Plus } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { ReferenceStyle } from './EditAnalysis'
import { presets } from './edit-director'
import { recipes, type Recipe } from './edit-styles'
import { stillPreferred, StyleSample } from './StyleSample'
import { styleDetails } from './style-sample.ts'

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

function StylePage({ recipe, canTry, back, move, onTry, onAdd }: {
  recipe: Recipe; canTry: boolean; back: () => void; move: (by: number) => void; onTry: () => void; onAdd: () => void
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
    {canTry && <p className="edit-hint">You see it as a preview first. Nothing changes until you keep it.</p>}
  </section>
}

/** The Styles panel: every style on its own scene, and a page for each before it touches the timeline. */
export function StyleShelf({ canTry, onStyle, onAdd }: { canTry: boolean; onStyle: (recipe: Recipe) => void; onAdd: () => void }) {
  const [saved, reload] = useState(presets)
  const [open, show] = useState<number | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const place = useRef({ scroll: 0, card: -1 })
  const all = [...recipes, ...saved]
  // Coming back lands on the same card at the same place.
  useLayoutEffect(() => {
    if (!body.current) return
    if (open !== null) { body.current.scrollTop = 0; return }
    if (place.current.card < 0) return
    body.current.scrollTop = place.current.scroll
    body.current.querySelectorAll<HTMLElement>('.style-card')[place.current.card]?.focus({ preventScroll: true })
  }, [open])
  const enter = (index: number) => { place.current = { scroll: body.current?.scrollTop ?? 0, card: index }; show(index) }
  const card = (recipe: Recipe, index: number) => <StyleCard key={`${index}${recipe.name}`} recipe={recipe} title={`See what ${recipe.name} looks like`} onClick={() => enter(index)} />
  return <>
    <ReferenceStyle title="Edit styles" preview={onStyle} onSaved={() => reload(presets())} />
    <div className="edit-panel-body studio-shelf" ref={body}>
      {open !== null && all[open]
        ? <StylePage key={open} recipe={all[open]} canTry={canTry} back={() => show(null)} onAdd={onAdd} onTry={() => onStyle(all[open])}
          move={by => { const next = (open + by + all.length) % all.length; place.current.card = next; show(next) }} />
        : <>
          <p className="edit-hint">Sets the pace, transitions, titles, captions and colour together.</p>
          <div className="style-cards">{recipes.map(card)}</div>
          {saved.length > 0 && <>
            <h3 className="shelf-title">Your styles</h3>
            <div className="style-cards">{saved.map((recipe, at) => card(recipe, recipes.length + at))}</div>
          </>}
        </>}
    </div>
  </>
}
