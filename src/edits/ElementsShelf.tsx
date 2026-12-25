import { useEffect, useRef, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import type { EditDocument, Item } from '../edit-doc.ts'
import { drawBackground, drawGraphic, graphicOf } from '../edit-graphics.ts'
import { drawSticker } from '../edit-stickers.ts'
import { findElements, type ElementEntry } from '../edit-find-elements.ts'
import { LookShelf, ShapeSample } from './LookShelf'
import { SHAPES } from '../edit-doc'

const TABS = ['Graphics', 'Shapes'] as const
const GROUPS = ['Christmas', 'Buttons', 'Backgrounds', 'Travel']

/** Ready-made things to put on a video, with one search over all of them. */
export function ElementsShelf({ doc, item, pick }: { doc: EditDocument; item?: Item; pick: (tab: 'Elements' | 'Shapes', label: string) => void }) {
  const [tab, open] = useState<(typeof TABS)[number]>('Graphics')
  const [query, search] = useState('')
  const wanted = query.trim()
  const found = wanted ? findElements(wanted) : []
  const tiles = (entries: readonly ElementEntry[]) => <div className={'studio-tiles' + (entries.every(entry => entry.back) ? ' wide' : '')}>
    {entries.map(entry => <ElementTile key={entry.tab + entry.name} entry={entry} onPick={() => pick(entry.tab === 'Shapes' ? 'Shapes' : 'Elements', entry.name)} />)}
  </div>
  const section = (title: string, entries: readonly ElementEntry[]) => entries.length > 0 && <section key={title} className="look-section"><h3 className="shelf-title">{title}</h3>{tiles(entries)}</section>
  return <div className="elements-shelf">
    <label className="shelf-find"><Search size={14} aria-hidden="true" /><input type="search" placeholder="Search elements" aria-label="Search elements" value={query} onChange={event => search(event.target.value)} /></label>
    <div className="ui-tabs" role="group" aria-label="Kinds of elements">{TABS.map(name => <button type="button" key={name} aria-pressed={!wanted && name === tab} onClick={() => { open(name); search('') }}>{name}</button>)}</div>
    {wanted ? <>
      {!found.length && <p className="edit-hint">Nothing called “{wanted}”.</p>}
      {section('Graphics', found.filter(entry => entry.tab === 'Graphics' && !entry.back))}
      {section('Drawn backgrounds', found.filter(entry => entry.back))}
      {section('Shapes', found.filter(entry => entry.tab === 'Shapes'))}
    </> : tab === 'Graphics' ? GROUPS.map(group => section(group, findElements('').filter(entry => entry.tab === 'Graphics' && entry.group === group)))
      : <LookShelf tab="Shapes" doc={doc} item={item} onPick={label => pick('Shapes', label)} />}
  </div>
}

function ElementTile({ entry, onPick }: { entry: ElementEntry; onPick: () => void }) {
  return <div className="studio-tile"><button type="button" onClick={onPick} title={entry.back ? `Put ${entry.name} behind everything` : `Add ${entry.name} at the playhead`}>
    <span className="studio-sample">
      {entry.tab === 'Shapes' ? <ShapeSample kind={SHAPES.find(shape => shape.label === entry.name)!.kind} /> : <GraphicSample name={entry.name} />}
      <small className="tlabel"><Plus size={9} aria-hidden="true" /> Add</small>
    </span>
    <span className="studio-tile-name"><span>{entry.name}</span></span>
  </button></div>
}

function GraphicSample({ name }: { name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    const { width, height } = ctx.canvas
    ctx.clearRect(0, 0, width, height)
    if (graphicOf(name)?.back) { drawBackground(ctx, name); return }
    ctx.save()
    ctx.translate(width / 2, height / 2)
    if (!drawGraphic(ctx, name, height * 0.44, name)) drawSticker(ctx, name, height * (name === 'Explore' ? 0.3 : 0.4), name)
    ctx.restore()
  }, [name])
  return <canvas ref={canvas} width={240} height={144} aria-hidden="true" />
}
