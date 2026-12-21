import { useRef, useState } from 'react'
import { AudioLines, Blend, Layers, Shapes, Captions, Check, FolderOpen, Heart, ListFilter, Music2, PanelLeftClose, PanelsTopLeft, Pause, Play, Plus, Search, SlidersHorizontal, Sparkles, Sticker, Type, WandSparkles } from 'lucide-react'
import { captions, filters, stickers, symbols, titles } from './edit-properties'
import { EditMusic } from './EditMusic'
import { EditFreesound } from './EditFreesound'
import {EditCaptions} from './EditCaptions'
import {EditVoice} from './EditVoice'
import {ReferenceStyle} from './EditAnalysis'
import { recipes,type Recipe } from './edit-styles'
import { EFFECTS, LAYER_EFFECTS, SHAPES, TRANSITIONS, type EditDocument, type Item, isVisual, type Media } from './edit-doc'
import { mediaUrl } from './edit-url'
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
  Stickers: Sticker,
}
// Favorites were stored by display name before these styles were renamed.
const oldStyleNames = new Map([
  ['Podcast highlights', 'Podcast studio'],
  ['Social reels', 'Vertical pop'],
  ['Gaming highlights', 'Gameplay montage'],
  ['Motivational shorts', 'Motivational speech'],
])
export type Shelf = keyof typeof tabs
export type PickAsset = (tab: Shelf, label: string) => void
export function EditRail({ tab, choose, hide = [], chat }: { chat?:()=>void; tab?: Shelf; choose: (name: Shelf) => void; hide?: readonly Shelf[] }) {
  return (
    <nav className="studio-rail" aria-label="Edit library">
      {chat&&<button type="button" aria-pressed={!tab} onClick={chat}><Sparkles size={20}/>AI chat</button>}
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
  transcribe, onStyle, onTake, commit,close,
}: {
  close?:()=>void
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
  const [badge,describe]=useState('')
  const [query, search] = useState('')
  const [category, filter] = useState('All')
  const [saved, setSaved] = useState<string[]>(() => {
    try {
      const list = JSON.parse(localStorage.getItem('minividcut.saved.' + tab) ?? '[]')
      if (!Array.isArray(list)) return []
      return tab === 'Styles' ? list.map(name => oldStyleNames.get(name) ?? name) : list
    } catch {
      return []
    }
  })
  const visual = item && isVisual(item) ? item : doc.items.find(isVisual)
  const source = doc.media.find((m) => m.id === visual?.media)
  const video = doc.media.find(m=>item&&'media' in item&&m.id===item.media&&m.kind!=='image')??doc.media.find(m=>m.transcript.length)??doc.media.find(m=>m.kind!=='image')
  const list =
    tab === 'Styles'
      ? recipes.map((s) => s.name)
      : tab === 'Text'
        ? titles
        : tab === 'Captions'
          ? captions
          : tab === 'Stickers'
            ? stickers
            : tab === 'Filters'
              ? Object.keys(filters)
              : tab === 'Effects'
                ? EFFECTS.map((e) => e.label)
                : tab === 'Shapes'
                  ? SHAPES.map((e) => e.label)
                  : tab === 'Layers'
                    ? LAYER_EFFECTS.map((e) => e.label)
                    : TRANSITIONS.map((t) => t.label)
  const match = (name: string) => name.toLowerCase().includes(query.toLowerCase())
  const sound = doc.media.filter((m) => m.kind === 'audio' && match(m.name))
  return (
    <>
    <div className="edit-tabs" role="tablist" aria-label={tab}>
      <button type="button" role="tab" aria-selected>{tab}</button>
      <div className="titlebar-space" />
      <button type="button" className="icon-button" title="Saved" aria-label="Show what you saved"
        aria-pressed={category === 'Saved'} onClick={() => filter(category === 'Saved' ? 'All' : 'Saved')}><Heart size={16} /></button>
      <button type="button" className="icon-button" aria-label="Collapse the library" title="Collapse the library"
        onClick={e => close?close():e.currentTarget.closest('.edits-view')?.classList.toggle('library-closed')}><PanelLeftClose size={16} /></button>
    </div>
    <div className="edit-panel-body studio-shelf">
      {tab==='Stickers'&&<div className="reference-editor">
        <input value={badge} onChange={e=>describe(e.target.value)} placeholder="Sticker label" maxLength={25}/>
        <button className="button outline small" disabled={!badge.trim()} onClick={()=>pick(tab,'badge:'+badge)}>Preview custom badge</button>
        <button className="text-button" onClick={()=>pick(tab,'assistant:'+badge)}>Design with AI</button>
      </div>}
      {tab==='Captions'&&video&&<EditCaptions key={video.id} media={video} doc={doc} commit={commit}/>}



      <label className="shelf-find">
        <Search size={16} />
        <input type="search" placeholder={tab === 'Styles' ? 'Search editing styles' : 'Search ' + tab.toLowerCase()} value={query} onChange={(e) => search(e.target.value)} />
        <ListFilter size={16} aria-hidden="true" />
      </label>
      {tab === 'Audio' ? (
        <>
          <div className="shelf-rail" role="group" aria-label="Filter">
            {['All', 'Saved'].map((s) => (
              <button key={s} aria-pressed={category === s} onClick={() => filter(s)}>{s}</button>
            ))}
          </div>
          <div className="shelf-split">
            <button type="button" className="shelf-chip" onClick={add}><Plus size={16} aria-hidden="true" /> Import</button>
            <EditVoice onTake={onTake}/>
          </div>
          <EditMusic onUse={onTake}/>
          <EditFreesound onTake={onTake}/>
          {!sound.length && (
            <p className="edit-hint">Import music, sound effects or a voiceover. Preview a track here before adding it.</p>
          )}
          {sound.map((m) => <SoundRow key={m.id} media={m} onAdd={() => pick(tab, m.id)} />)}
        </>
      ) : (
        <>
          <div className="shelf-rail" role="group" aria-label="Filter">
            {(tab === 'Styles' ? ['All', 'Travel', 'Social', 'Story', 'Saved'] : ['All', 'Saved']).map((s) => (
              <button key={s} aria-pressed={category === s} onClick={() => filter(s)}>{s}</button>
            ))}
          </div>
          <div className="studio-tiles">
            {list.map((label, j) => {
              if (
                !match(label) ||
                (category === 'Saved'
                  ? !saved.includes(label)
                  : tab === 'Styles' && category !== 'All' && recipes[j].category !== category)
              )
                return null
              const look = tab === 'Styles' ? recipes[j].filter : label
              const effect = tab === 'Effects' ? EFFECTS[j].kind : null
              const selected =
                tab === 'Effects'
                  ? visual?.effects.includes(EFFECTS[j].kind)
                  : tab === 'Transitions'
                    ? visual?.transition?.kind === TRANSITIONS[j].kind
                    : [item?.props?.title, item?.props?.filter, item?.props?.sticker, item?.props?.caption].includes(label)
              const usePhoto = source && !['Stickers', 'Text', 'Shapes'].includes(tab)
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
              return (
                <div key={label} className="studio-tile">
                  <button
                    aria-pressed={!!selected}
                    onClick={() => pick(tab, label)}
                    title={tileAction(tab, label, item?.kind === 'clip').title}
                  >
                    <span className={'studio-sample ' + (effect ?? '')} style={{ filter: css }}>
                      {usePhoto &&
                        (source.kind === 'image' ? (
                          <img src={url} alt="" />
                        ) : (
                          <video muted preload="metadata" src={url + '#t=' + (0.15 + (source.duration * (j % 7)) / 8)} />
                        ))}
                      {tab === 'Transitions' && <span className={'studio-transition ' + TRANSITIONS[j].kind} />}
                      {tab === 'Shapes' && <ShapeSample kind={SHAPES[j].kind} />}
                      {tab === 'Stickers' ? (
                        j === 0 ? (
                          <strong className="stamp">
                            DOLOMITES
                            <br />⛰<br />
                            ITALIA
                          </strong>
                        ) : (
                          <strong>{symbols[j]}</strong>
                        )
                      ) : ['Text', 'Captions', 'Styles'].includes(tab) ? (
                        <b className={'sample-' + (tab === 'Styles' ? recipes[j].title : label).split(' ')[0]}>
                          {tab === 'Captions' ? 'Stay wild' : tab === 'Text' ? 'Alpine' : label}
                        </b>
                      ) : !usePhoto && tab !== 'Shapes' ? (
                        <Blend size={24} />
                      ) : null}
                      <small className="tlabel">{tileAction(tab, label, item?.kind === 'clip').commits ? <Plus size={9} aria-hidden="true" /> : <Play size={9} aria-hidden="true" />} {tileAction(tab, label, item?.kind === 'clip').verb}</small>
                    </span>
                    <span className="studio-tile-name">{label}{selected && <b className="accent"><Check size={14} aria-hidden="true" /></b>}</span>
                  </button>
                  <button
                    className="studio-heart"
                    aria-label={'Favorite ' + label}
                    aria-pressed={saved.includes(label)}
                    onClick={() => {
                      const next = saved.includes(label) ? saved.filter((s) => s !== label) : [...saved, label]
                      setSaved(next)
                      try {
                        localStorage.setItem('minividcut.saved.' + tab, JSON.stringify(next))
                      } catch {
                        /* keep this session */
                      }
                    }}
                  >
                    <Heart size={12} />
                  </button>
                </div>
              )
            })}
          </div>
        </>
      )}
      <div className="shelf-foot">
        {tab === 'Styles' && <ReferenceStyle preview={onStyle} />}
        {tab === 'Text' && <button type="button" className="shelf-action" onClick={() => pick(tab, 'Bold')}><Sparkles size={16} aria-hidden="true" /> Add text at the playhead</button>}
        {tab === 'Captions' && video && <button type="button" className="shelf-action"
          onClick={() => (video.transcript.length ? pick(tab, 'Highlight') : transcribe(video.id))}>
          <Sparkles size={16} aria-hidden="true" /> {video.transcript.length ? 'Highlight speech' : 'Generate captions'}</button>}
        {tab === 'Captions' && <button type="button" className="text-button" onClick={() => pick('Captions', 'SRT')}>Save subtitles (.srt)</button>}
      </div>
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
