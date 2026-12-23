import { beginMediaDrag } from './media-drag'
import { useRef, useState } from 'react'
import { Blend, Shapes, Captions, FolderOpen, Music2, PanelsTopLeft, Pause, Play, Plus, Search, SlidersHorizontal, Sparkles, Type, WandSparkles } from 'lucide-react'
import { EditMusic } from './EditMusic'
import { EditFreesound } from './EditFreesound'
import {EditVoice} from './EditVoice'
import type { Recipe } from './edit-styles'
import { LookShelf } from './edits/LookShelf'
import { StyleShelf } from './StyleShelf'
import { type EditDocument, type Item, isVisual, type Media } from './edit-doc'
import { mediaUrl } from './edit-url'

const tabs = {
  Media: FolderOpen,
  Styles: PanelsTopLeft,
  Audio: Music2,
  Text: Type,
  Captions,
  Effects: WandSparkles,
  Shapes,
  Transitions: Blend,
  Filters: SlidersHorizontal,
}
export type Shelf = keyof typeof tabs
const about: Partial<Record<Shelf, string>> = {
  Effects: 'Point at a tile to see it move. Add as many as you like to one shot.',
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
  const video = doc.media.find(m=>item&&'media' in item&&m.id===item.media&&m.kind!=='image')??doc.media.find(m=>m.transcript.length)??doc.media.find(m=>m.kind!=='image')
  const sounds = doc.media.filter((m) => m.kind === 'audio')
  const found = sounds.filter((m) => m.name.toLowerCase().includes(query.toLowerCase()))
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
          {video && !video.transcript.length && <button type="button" className="shelf-action" onClick={() => transcribe(video.id)}>
            <Sparkles size={16} aria-hidden="true" /> Generate captions</button>}
          <LookShelf tab="Captions" doc={doc} item={item} onPick={label => pick(tab, label)} />
          {video && <div className="shelf-foot"><button type="button" className="text-button" onClick={() => pick('Captions', 'SRT')}>Save subtitles (.srt)</button></div>}
        </>
      ) : (
        <>
          {about[tab] && <p className="edit-hint">{about[tab]}</p>}
          {tab !== 'Media' && <LookShelf tab={tab} doc={doc} item={item} onPick={label => pick(tab, label)} onDrag={tab === 'Text' ? dragTitle : undefined} />}
          {tab === 'Text' && <div className="shelf-foot"><button type="button" className="shelf-action" data-drag-title onPointerDown={dragTitle('Bold')} onClick={() => pick(tab, 'Bold')}><Plus size={16} aria-hidden="true" /> Add text at the playhead</button></div>}
        </>
      )}
    </div>
    </>
  )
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
