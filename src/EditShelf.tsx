import { beginMediaDrag } from './media-drag'
import { useRef, useState } from 'react'
import { Blend, Layers, Shapes, Captions, Check, FolderOpen, Music2, PanelsTopLeft, Pause, Play, Plus, Search, SlidersHorizontal, Sparkles, Type, WandSparkles } from 'lucide-react'
import { captions, filters, titles } from './edit-properties'
import { EditMusic } from './EditMusic'
import { EditFreesound } from './EditFreesound'
import {EditCaptions} from './EditCaptions'
import {EditVoice} from './EditVoice'
import type { Recipe } from './edit-styles'
import { StyleShelf } from './StyleShelf'
import { LAYER_EFFECTS, SHAPES, TRANSITIONS, type EditDocument, type Item, isVisual, type Media } from './edit-doc'
import { mediaUrl } from './edit-url'
import { lookEffects, lookOf, looks, stackEffects } from './edit-workspace'
import { tileAction } from './edit-tiles'
import { layerFilter, polygonPoints } from './edit-elements'

const tabs = {
  Media: FolderOpen,
  Styles: PanelsTopLeft,
  Audio: Music2,
  Text: Type,
  Captions,
  Effects: WandSparkles,
  Shapes,
  Layers,
  Transitions: Blend,
  Filters: SlidersHorizontal,
}
export type Shelf = keyof typeof tabs
const about: Partial<Record<Shelf, string>> = {
  Layers: 'A layer changes the look of everything under it on the timeline, for as long as it lasts.',
  Effects: 'Movement, light and texture. Add as many as you like to one shot.',
  Filters: 'The colour of a shot, one at a time. Click the one in use to remove it.',
}
export type PickAsset = (tab: Shelf, label: string) => void
export function EditRail({ tab, choose, hide = [], chat }: { chat?:()=>void; tab?: Shelf; choose: (name: Shelf) => void; hide?: readonly Shelf[] }) {
  return (
    <nav className="studio-rail" aria-label="Edit library">
      {chat&&<button type="button" aria-pressed={!tab} onClick={chat}><Sparkles size={20}/>AI</button>}
      {(Object.keys(tabs) as Shelf[]).filter((name) => !hide.includes(name)).map((name) => {
        const Icon = tabs[name]
        return (
          <button type="button" key={name} aria-pressed={name === tab} onClick={() => choose(name)}>
            <Icon size={20} />
            {name}
          </button>
        )
      })}
    </nav>
  )
}
export function EditShelf({
  tab,
  doc,
  item,
  pick,
  add,
  transcribe, onStyle, onTake, commit,
}: {
  onStyle:(recipe:Recipe)=>void
  onTake:(path:string,credit?:string)=>void
  commit:(doc:EditDocument)=>void
  tab: Shelf
  doc: EditDocument
  item?: Item
  pick: PickAsset
  add: () => void
  transcribe: (id: string) => void
}) {
  const dragTitle = (label: string) => (event: React.PointerEvent) => {
    if (event.button === 0) beginMediaDrag(event.nativeEvent, '', label, label)
  }
  const [query, search] = useState('')
  const visual = item && isVisual(item) ? item : doc.items.find(isVisual)
  const source = doc.media.find((m) => m.id === visual?.media)
  const video = doc.media.find(m=>item&&'media' in item&&m.id===item.media&&m.kind!=='image')??doc.media.find(m=>m.transcript.length)??doc.media.find(m=>m.kind!=='image')
  const list =
    tab === 'Text'
        ? titles
        : tab === 'Captions'
          ? captions
          : tab === 'Filters'
            ? looks
            : tab === 'Effects'
              ? stackEffects.map((e) => e.label)
              : tab === 'Shapes'
                ? SHAPES.map((e) => e.label)
                : tab === 'Layers'
                  ? LAYER_EFFECTS.map((e) => e.label)
                  : TRANSITIONS.map((t) => t.label)
  const sounds = doc.media.filter((m) => m.kind === 'audio')
  const found = sounds.filter((m) => m.name.toLowerCase().includes(query.toLowerCase()))
  const tiles = <div className="studio-tiles">
    {list.map((label, j) => {
      const look = label
      const effect = tab === 'Effects' ? stackEffects[j].kind : tab === 'Filters' ? lookEffects.find((e) => e.label === label)?.kind ?? null : null
      const selected =
        tab === 'Effects'
          ? visual?.effects.includes(stackEffects[j].kind)
          : tab === 'Filters'
            ? !!visual && lookOf(visual) === label
          : tab === 'Transitions'
            ? visual?.transition?.kind === TRANSITIONS[j].kind
            : [item?.props?.title, item?.props?.caption].includes(label)
      const usePhoto = source && !['Text', 'Shapes'].includes(tab)
      const css = tab === 'Layers' ? layerFilter(LAYER_EFFECTS[j].kind, 100, 120) :
        filters[look as keyof typeof filters] ??
        (effect === 'black-white'
          ? 'grayscale(1)'
          : effect === 'colour-pop'
            ? 'saturate(1.8)'
            : effect === 'glow'
              ? 'brightness(1.45) blur(1px)'
              : '')
      const url = usePhoto ? mediaUrl(source.previewPath || source.path) : ''
      const action = tileAction(tab, label, item?.kind === 'clip')
      return (
        <div key={label} className="studio-tile">
          <button type="button" aria-pressed={!!selected} data-drag-title={tab === 'Text' || undefined} onPointerDown={tab === 'Text' ? dragTitle(label) : undefined}
            onClick={() => pick(tab, label)} title={tab === 'Text' ? 'Drag onto any track or click to apply ' + label : action.title}>
            <span className={'studio-sample ' + (effect ?? '')} style={{ filter: css }}>
              {usePhoto &&
                (source.kind === 'image' ? (
                  <img src={url} alt="" />
                ) : (
                  <video muted preload="metadata" src={url + '#t=' + (0.15 + (source.duration * (j % 7)) / 8)} />
                ))}
              {tab === 'Transitions' && <span className={'studio-transition ' + TRANSITIONS[j].kind} />}
              {tab === 'Shapes' && <ShapeSample kind={SHAPES[j].kind} />}
              {['Text', 'Captions'].includes(tab) ? (
                <b className={'sample-' + label.split(' ')[0]}>
                  {tab === 'Captions' ? 'Stay wild' : 'Alpine'}
                </b>
              ) : !usePhoto && tab !== 'Shapes' ? (
                <Blend size={24} />
              ) : null}
              <small className="tlabel">{action.commits ? <Plus size={9} aria-hidden="true" /> : <Play size={9} aria-hidden="true" />} {action.verb}</small>
            </span>
            <span className="studio-tile-name">{label}{selected && <b className="accent"><Check size={14} aria-hidden="true" /></b>}</span>
          </button>
        </div>
      )
    })}
  </div>

  if (tab === 'Styles') return <StyleShelf canTry={doc.items.some(isVisual)} onStyle={onStyle} onAdd={add} />
  return (
    <>
    <div className="shelf-head"><h2>{tab}</h2></div>
    <div className="edit-panel-body studio-shelf">
      {tab === 'Audio' ? (
        <>
          <div className="audio-sources">
            <button type="button" className="shelf-action" onClick={add}><Plus size={16} aria-hidden="true" /> Import audio</button>
            <EditVoice onTake={onTake}/>
            <EditMusic onUse={onTake}/>
            <EditFreesound onTake={onTake}/>
          </div>
          <h3 className="shelf-title">In this project</h3>
          {sounds.length > 5 && <label className="shelf-find">
            <Search size={16} aria-hidden="true" />
            <input type="search" placeholder="Search audio" aria-label="Search audio" value={query} onChange={(e) => search(e.target.value)} />
          </label>}
          {!sounds.length && <p className="edit-hint">Nothing yet. Import a file, record a voiceover or pick a free track above.</p>}
          {found.map((m) => <SoundRow key={m.id} media={m} onAdd={() => pick(tab, m.id)} />)}
        </>
      ) : tab === 'Captions' ? (
        <>
          <h3 className="shelf-title">Caption style</h3>
          {tiles}
          {video && <button type="button" className="shelf-action"
            onClick={() => (video.transcript.length ? pick(tab, 'Highlight') : transcribe(video.id))}>
            <Sparkles size={16} aria-hidden="true" /> {video.transcript.length ? 'Highlight speech' : 'Generate captions'}</button>}
          {video && <>
            <h3 className="shelf-title">Caption text</h3>
            <EditCaptions key={video.id} media={video} doc={doc} commit={commit}/>
            <button type="button" className="text-button" onClick={() => pick('Captions', 'SRT')}>Save subtitles (.srt)</button>
          </>}
        </>
      ) : (
        <>
          {about[tab] && <p className="edit-hint">{about[tab]}</p>}
          {tiles}
          {tab === 'Text' && <div className="shelf-foot"><button type="button" className="shelf-action" data-drag-title onPointerDown={dragTitle('Bold')} onClick={() => pick(tab, 'Bold')}><Plus size={16} aria-hidden="true" /> Add text at the playhead</button></div>}
        </>
      )}
    </div>
    </>
  )
}

function ShapeSample({ kind }: { kind: (typeof SHAPES)[number]['kind'] }) {
  const points = kind === 'star' || kind === 'polygon' ? polygonPoints(kind === 'star' ? 5 : 6, 40, 40, kind === 'star').map(([x, y]) => `${(x + 24).toFixed(1)},${(y + 24).toFixed(1)}`).join(' ') : ''
  return <svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true">
    {kind === 'rectangle' && <rect x="5" y="11" width="38" height="26" rx="2" fill="currentColor" />}
    {kind === 'ellipse' && <circle cx="24" cy="24" r="18" fill="currentColor" />}
    {points && <polygon points={points} fill="currentColor" />}
  </svg>
}

/** One track in the Audio shelf: the cover art is the play button, as the
    design has it, so the row stays 66px whether or not it is playing. */
function SoundRow({ media, onAdd }: { media: Media; onAdd: () => void }) {
  const player = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const toggle = () => {
    const audio = player.current
    if (!audio) return
    if (audio.paused) void audio.play().catch(() => setPlaying(false))
    else audio.pause()
  }
  const length = `${Math.floor(media.duration / 60)}:${String(Math.round(media.duration % 60)).padStart(2, '0')}`
  return <div className="shelf-track">
    <button type="button" className="shelf-album" aria-label={(playing ? 'Pause ' : 'Play ') + media.name}
      title={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <Pause size={16} /> : <Play size={16} />}</button>
    <span className="shelf-track-text"><b title={media.path}>{media.name}</b><small>{length}</small></span>
    <button type="button" className="icon-button" aria-label={'Put ' + media.name + ' on the timeline'}
      title="Put at the playhead" onClick={onAdd}><Plus size={16} aria-hidden="true" /></button>
    <audio ref={player} preload="metadata" src={mediaUrl(media.path)}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
  </div>
}
