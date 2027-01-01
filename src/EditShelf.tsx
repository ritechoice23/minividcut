import { beginMediaDrag } from './media-drag'
import { useRef, useState } from 'react'
import { ArrowDownToLine, Blend, Shapes, Captions, FolderOpen, Music2, PanelsTopLeft, Pause, Play, Plus, Search, Palette, Sparkles, Type, WandSparkles } from 'lucide-react'
import { EditMusic } from './EditMusic'
import { EditFreesound } from './EditFreesound'
import {EditVoice} from './EditVoice'
import type { Recipe } from './edit-styles'
import { ElementsShelf } from './edits/ElementsShelf'
import { LookShelf } from './edits/LookShelf'
import { MasterPanel } from './edits/MasterPanel'
import { MixBalance } from './edits/MixBalance'
import { SayAgain, VoiceLines } from './edits/VoiceLines'
import { StyleShelf } from './StyleShelf'
import { type EditDocument, type Item, isVisual, type Media } from './edit-doc'
import { mediaUrl } from './edit-url'
import { ToolRail } from './ui/ToolRail'

const tabs = {
  Media: FolderOpen,
  Styles: PanelsTopLeft,
  Audio: Music2,
  Text: Type,
  Captions,
  Effects: WandSparkles,
  Elements: Shapes,
  Transitions: Blend,
  Colors: Palette,
}
export type Shelf = keyof typeof tabs
const about: Partial<Record<Shelf, string>> = {
  Effects: 'Point at a tile to see it move. Add as many as you like to one shot.',
  Colors: 'The color of a shot, one at a time. Click the one in use to remove it.',
}
export type PickAsset = (tab: Shelf | 'Shapes', label: string) => void
export function EditRail({ tab, choose, hide = [], chat }: { chat?:()=>void; tab?: Shelf; choose: (name: Shelf) => void; hide?: readonly Shelf[] }) {
  const shelves = (Object.keys(tabs) as Shelf[]).filter(name => !hide.includes(name))
  return <ToolRail label="Edit library" first="AI" items={[
    ...(chat ? [{ id: 'AI', label: 'AI', icon: Sparkles, on: !tab, onClick: chat }] : []),
    ...shelves.map(name => ({ id: name, label: name, icon: tabs[name], on: name === tab, onClick: () => choose(name) })),
  ]} />
}
export function EditShelf({
  tab,
  doc,
  apply, endRun, seek, time,
  item,
  pick,
  add,
  transcribe, transcribing, onStyle, onTake,
}: {
  onStyle:(recipe:Recipe)=>void
  onTake:(path:string,credit?:string)=>void
  tab: Shelf
  doc: EditDocument
  apply: (next: EditDocument, label: string, key?: string) => boolean
  endRun?: () => void
  seek: (time: number) => void
  time: number
  item?: Item
  pick: PickAsset
  add: () => void
  transcribe: (id: string) => void
  transcribing: Readonly<Record<string, number>>
}) {
  const dragTitle = (label: string) => (event: React.PointerEvent) => {
    if (event.button === 0) beginMediaDrag(event.nativeEvent, '', label, label)
  }
  const [query, search] = useState('')
  const video = doc.media.find(m=>item&&'media' in item&&m.id===item.media&&m.kind!=='image')??doc.media.find(m=>m.transcript.length)??doc.media.find(m=>m.kind!=='image')
  const hearing = video ? transcribing[video.id] : undefined
  const sounds = doc.media.filter((m) => m.kind === 'audio')
  const found = sounds.filter((m) => m.name.toLowerCase().includes(query.toLowerCase()))
  if (tab === 'Styles') return <StyleShelf doc={doc} canTry={doc.items.some(isVisual)} onStyle={onStyle} onAdd={add} />
  return (
    <>
    <div className="shelf-head"><h2>{tab}</h2>
      {(tab === 'Audio' || tab === 'Elements') && <button type="button" className="button primary small" onClick={add}><Plus size={14} aria-hidden="true" /> Import</button>}
      {tab === 'Text' && <button type="button" className="button primary small" title="Adds plain text at the playhead. Drag it to choose the place" data-drag-title onPointerDown={dragTitle('Bold')} onClick={() => pick(tab, 'Bold')}><Plus size={14} aria-hidden="true" /> Add text</button>}
      {tab === 'Captions' && video && (video.transcript.length
        ? <button type="button" className="button outline small" title="Saves the captions as a subtitle file (.srt)" onClick={() => pick('Captions', 'SRT')}><ArrowDownToLine size={14} aria-hidden="true" /> Save .srt</button>
        : <button type="button" className="button primary small" disabled={hearing !== undefined} onClick={() => transcribe(video.id)}><Sparkles size={14} aria-hidden="true" /> {hearing === undefined ? 'Transcribe' : `${Math.round(hearing * 100)}%`}</button>)}
    </div>
    <div className="edit-panel-body studio-shelf">
      {tab === 'Audio' ? (
        <>
          <div className="audio-sources">
            <EditVoice onTake={onTake}/>
            <SayAgain doc={doc} time={time} apply={apply} />
            <VoiceLines doc={doc} apply={apply} />
            <EditMusic onUse={onTake}/>
            <EditFreesound onTake={onTake}/>
          </div>
          <MixBalance doc={doc} apply={apply} seek={seek} />
          {doc.items.length > 0 && <MasterPanel doc={doc} time={time} apply={apply} endRun={endRun} />}
          <h3 className="shelf-title">In this project</h3>
          {sounds.length > 5 && <label className="shelf-find">
            <Search size={16} aria-hidden="true" />
            <input type="search" placeholder="Search audio" aria-label="Search audio" value={query} onChange={(e) => search(e.target.value)} />
          </label>}
          {!sounds.length && <p className="edit-hint">Nothing yet. Import a file, record a voiceover or pick a free track.</p>}
          {found.map((m) => <SoundRow key={m.id} media={m} onAdd={() => pick(tab, m.id)} />)}
        </>
      ) : tab === 'Captions' ? (
        <>
          {video && !video.transcript.length && <p className="edit-hint">Transcribe the video first and its words appear in the style you pick.</p>}
          <LookShelf tab="Captions" doc={doc} item={item} onPick={label => pick(tab, label)} />
        </>
      ) : tab === 'Elements' ? <ElementsShelf doc={doc} item={item} pick={pick} /> : (
        <>
          {about[tab] && <p className="edit-hint">{about[tab]}</p>}
          {tab !== 'Media' && <LookShelf tab={tab} doc={doc} item={item} onPick={label => pick(tab, label)} onDrag={tab === 'Text' ? dragTitle : undefined} />}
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
  return <div className="shelf-track" data-media-id={media.id}>
    <button type="button" className="shelf-album" aria-label={(playing ? 'Pause ' : 'Play ') + media.name}
      title={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <Pause size={16} /> : <Play size={16} />}</button>
    <span className="shelf-track-text"><b title={media.path}>{media.name}</b><small>{length}</small></span>
    <button type="button" className="icon-button" aria-label={'Put ' + media.name + ' on the timeline'}
      title="Put at the playhead" onClick={onAdd}><Plus size={16} aria-hidden="true" /></button>
    <audio ref={player} preload="metadata" src={mediaUrl(media.path)}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
  </div>
}
