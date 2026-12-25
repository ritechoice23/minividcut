import { Check, Play, Plus } from 'lucide-react'
import { useMemo, useState, type PointerEvent } from 'react'
import { captionHint, captionStyles } from '../edit-caption-look'
import { EFFECTS, isClip, isVisual, SHAPES, TRANSITIONS, type EditDocument, type Item, type ShapeKind } from '../edit-doc'
import { filterFamily } from '../edit-filters'
import { TITLE_LOOKS } from '../edit-title-styles'
import { shapeOutline, shapeStart } from '../edit-shapes'
import { tileAction } from '../edit-tiles'
import { isLook, lookOf, looks } from '../edit-workspace'
import { lookSample, type LookTab } from '../look-sample'
import { SampleCanvas, stillPreferred } from '../StyleSample'
import { useCaptionScope } from './caption-scope'
import { ShelfFilter } from './ShelfFilter'

export type LookShelfTab = LookTab | 'Shapes'
type Entry = { label: string; family: string; hint?: string }

const lists: Record<LookShelfTab, readonly Entry[]> = {
  Text: TITLE_LOOKS.map(({ name, family }) => ({ label: name, family })),
  Captions: captionStyles.map(label => ({ label, family: '', hint: captionHint(label) })),
  Effects: EFFECTS.filter(effect => !isLook(effect.kind)),
  Shapes: SHAPES,
  Transitions: TRANSITIONS,
  Colors: looks.map(label => ({ label, family: filterFamily(label) ?? (label === 'Black & white' ? 'Black and white' : 'Bright') })),
}

/** The tiles of one tab: a search, its families, and a small moving sample of each. */
export function LookShelf({ tab, doc, item, onPick, onDrag }: {
  tab: LookShelfTab; doc: EditDocument; item?: Item
  onPick: (label: string) => void
  /** Starts dragging a tile onto the timeline, where the tab allows it. */
  onDrag?: (label: string) => (event: PointerEvent) => void
}) {
  const [query, search] = useState('')
  const [family, choose] = useState('All')
  const scope = useCaptionScope()
  const all = lists[tab]
  const visual = item && isVisual(item) ? item : undefined
  const clip = item && isClip(item) ? item : undefined
  const captioned = clip ?? doc.items.find(isClip)
  const on = (label: string) => tab === 'Effects' ? !!visual?.effects.some(kind => EFFECTS.some(effect => effect.kind === kind && effect.label === label))
    : tab === 'Colors' ? !!visual && lookOf(visual) === label
      : tab === 'Transitions' ? !!visual?.transition && TRANSITIONS.some(entry => entry.kind === visual.transition!.kind && entry.label === label)
        : tab === 'Captions' ? !!captioned && (captioned.props?.caption ?? 'Highlight') === label
          : tab === 'Text' && item?.props?.title === label
  const families = useMemo(() => [...new Set(all.map(entry => entry.family).filter(Boolean))], [all])
  const wanted = query.trim().toLowerCase()
  // A search looks through everything, whichever family is open.
  const found = all.filter(entry => wanted ? `${entry.label} ${entry.family} ${entry.hint ?? ''}`.toLowerCase().includes(wanted) : family === 'All' || entry.family === family)
  const sections = wanted || family !== 'All' || families.length < 2 ? [''] : families
  return <>
    {all.length > 12 && <ShelfFilter what={tab.toLowerCase()} families={families} family={wanted ? '' : family} choose={name => { choose(name); search('') }} query={query} search={search} />}
    {!found.length && <p className="edit-hint">Nothing called “{query.trim()}”.</p>}
    {sections.map(section => <section key={section || 'all'} className="look-section">
      {section && <h3 className="shelf-title">{section}</h3>}
      <div className={'studio-tiles' + (tab === 'Captions' || tab === 'Text' ? ' wide' : '')}>
        {found.filter(entry => !section || entry.family === section).map(entry =>
          <LookTile key={entry.label} tab={tab} entry={entry} selected={on(entry.label)} action={tileAction(tab, entry.label, !!clip && scope === 'one')} onPick={() => onPick(entry.label)} onDrag={onDrag?.(entry.label)} />)}
      </div>
    </section>)}
  </>
}

function LookTile({ tab, entry, selected, action, onPick, onDrag }: {
  tab: LookShelfTab; entry: Entry; selected: boolean; action: ReturnType<typeof tileAction>; onPick: () => void; onDrag?: (event: PointerEvent) => void
}) {
  const [playing, play] = useState(false)
  const start = () => { if (tab !== 'Shapes' && !stillPreferred()) play(true) }
  const stop = () => play(false)
  const title = (entry.hint ? entry.hint + '. ' : '') + (onDrag ? 'Drag onto any track or click. ' : '') + action.title
  return <div className="studio-tile">
    <button type="button" aria-pressed={selected} data-drag-title={onDrag ? true : undefined} onPointerDown={onDrag} onClick={onPick} title={title}
      onPointerEnter={start} onPointerLeave={stop} onFocus={start} onBlur={stop}>
      <span className="studio-sample">
        {tab === 'Shapes' ? <ShapeSample kind={SHAPES.find(shape => shape.label === entry.label)!.kind} /> : <LookSample tab={tab} label={entry.label} playing={playing} onStop={stop} />}
        <small className="tlabel">{action.commits ? <Plus size={9} aria-hidden="true" /> : <Play size={9} aria-hidden="true" />} {action.verb}</small>
      </span>
      <span className="studio-tile-name"><span>{entry.label}</span>{selected && <b className="accent"><Check size={14} aria-hidden="true" /></b>}</span>
    </button>
  </div>
}

function LookSample({ tab, label, playing, onStop }: { tab: LookTab; label: string; playing: boolean; onStop: () => void }) {
  const sample = useMemo(() => lookSample(tab, label), [tab, label])
  return <SampleCanvas sample={sample} playing={playing} onStop={onStop} width={tab === 'Captions' || tab === 'Text' ? 320 : 240} />
}

export function ShapeSample({ kind }: { kind: ShapeKind }) {
  const { width, height, color } = shapeStart(kind)
  const size = Math.min(92 / width, 56 / height)
  return <svg viewBox="-60 -36 120 72" aria-hidden="true"><path d={shapeOutline(kind, width * size, Math.max(3, height * size), kind === 'polygon' ? 6 : 5, 0)} fill={color} /></svg>
}
