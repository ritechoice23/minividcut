import { Captions, Film, Image as ImageIcon, Layers, Music2, Rows3, Settings2, Shapes, Type } from 'lucide-react'
import type { ReactNode } from 'react'
import { editDuration, isClip, type EditDocument, type Item, type Track } from '../edit-doc.ts'
import { outsideSafe } from '../styles/place.ts'
import { Segmented } from '../ui/controls'
import { clock } from './edits-format.ts'
import { itemKind, itemName } from './edit-menus'

const ICON = { clip: Film, image: ImageIcon, audio: Music2, text: Type, shape: Shapes, layer: Layers } as const

/** What the right-hand panel is about, named at its top so the controls under it need no guessing. */
function Head({ icon: Icon, title, detail, children }: { icon: typeof Film; title: string; detail: string; children?: ReactNode }) {
  return <header className="panel-about">
    <span className="panel-about-icon" aria-hidden="true"><Icon size={15} /></span>
    <span className="panel-about-text"><b title={title}>{title}</b><small>{detail}</small></span>
    {children}
  </header>
}

export function ItemHead({ doc, item, count }: { doc: EditDocument; item: Item; count: number }) {
  const span = `${clock(item.start)} to ${clock(item.start + item.length)}`
  return <Head icon={ICON[item.kind]} title={itemName(doc, item)} detail={`${itemKind(item)} · ${span}${count > 1 ? ` · one of ${count} selected` : ''}`} />
}
export const TrackHead = ({ track, items }: { track: Track; items: number }) => <Head icon={Rows3} title={track.name} detail={`Track · ${items} ${items === 1 ? 'item' : 'items'}`} />
export const CaptionsHead = () => <Head icon={Captions} title="Captions" detail="How they look and what they say" />

/** Nothing is selected: the settings of the whole edit, and how to get to the rest. */
export function WholeEdit({ doc, onFormat, onShow }: { doc: EditDocument; onFormat: (format: EditDocument['format']) => void; onShow: (time: number) => void }) {
  const outside = outsideSafe(doc)
  const clips = doc.items.filter(isClip).length
  const facts: [string, string][] = [
    ['Length', clock(editDuration(doc))],
    ['Clips', String(clips)],
    ['Tracks', String(doc.tracks.length)],
    ['Captions', doc.media.some(media => media.transcript.length) ? 'Ready' : 'Not transcribed yet'],
  ]
  return <>
    <Head icon={Settings2} title={doc.name} detail="The whole edit" />
    <div className="edit-panel-body edit-fields">
      <Segmented label="Frame shape" value={doc.format} options={[{ value: 'landscape', label: 'Wide 16:9' }, { value: 'portrait', label: 'Tall 9:16' }]} onChange={onFormat} />
      <dl className="panel-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {outside.length > 0 && <fieldset className="caption-group"><legend>Close to the edge</legend>
        <p className="edit-hint">These reach past the safe area, where an app's own buttons can cover them.</p>
        {outside.slice(0, 20).map(item => <button type="button" key={item.id} className="text-button" onClick={() => onShow(item.start + item.length / 2)}>{itemName(doc, item)} · {clock(item.start)}</button>)}
      </fieldset>}
      <p className="edit-hint">Select a clip, text, sound or shape and its settings appear here.</p>
    </div>
  </>
}
