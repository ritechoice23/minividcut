import { Choice } from './ui/controls'
import { useState } from 'react'
import { ArrowDownAZ, AudioLines, FileVideo, Film, Image as ImageIcon, Link2, LayoutGrid, LoaderCircle, Mic, Music, Plus, Search, Trash2, X } from 'lucide-react'
import {EditShelf,type Shelf,type PickAsset} from './EditShelf'
import { mediaUrl } from './edit-url.ts'
import { beginMediaDrag } from './media-drag.ts'
import type { EditDocument, Item, Media } from './edit-doc.ts'

export type WordSelection = { anchor: number; focus: number }

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
const KIND_ICON = { video: FileVideo, audio: Music, image: ImageIcon } as const

export function EditLibrary({
  panel: shelf, doc, selectedItem, pick, onStyle, onTake, commit, onRelink, fromClips, transcribing, adding,
  onAddFiles, onUseClips, onPlace, onRemoveMedia, onTranscribe, onCancelTranscribe,
}: {
  panel: Shelf
  doc: EditDocument
  pick: PickAsset
  onRelink:(media:Media)=>void
  commit:(doc:EditDocument)=>void
  onTake:(path:string,credit?:string)=>void
  onStyle:(recipe:import("./edit-styles").Recipe)=>void
  selectedItem: Item | undefined
  /** The video open in Clips, offered as a quick way to bring it in. */
  fromClips: { name: string } | null
  transcribing: Readonly<Record<string, number>>
  /** True while files are being read. */
  adding: boolean
  onAddFiles: () => void
  onUseClips: () => void
  onPlace: (media: string) => void
  onRemoveMedia: (media: string) => void
  onTranscribe: (media: string) => void
  onCancelTranscribe: (media: string) => void
}) {
  const [query,search]=useState('')
  const [searching,setSearching]=useState(false)
  const [grid,setGrid]=useState(true)
  const [sort,setSort]=useState(false)
  const [kind,setKind]=useState<'all'|'video'|'audio'|'image'>('all')
  const shown = doc.media
    .filter(m => (kind === 'all' || m.kind === kind) && m.name.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => sort ? a.name.localeCompare(b.name) : 0)
  const used = new Set(doc.items.flatMap(item => 'media' in item ? [item.media] : []))

  return <aside className="edit-library" aria-label="Library">
    <div className="studio-bin">
    {shelf!=='Media'?<EditShelf commit={commit} onTake={onTake} onStyle={onStyle} key={shelf} tab={shelf} doc={doc} item={selectedItem} pick={pick} add={onAddFiles} transcribe={onTranscribe}/>:<>
    <div className="shelf-head"><h2>Media</h2></div>
    <div className="edit-panel-body">
      <div className="bin-actions">
        <button type="button" className="button primary small" disabled={adding} onClick={onAddFiles}>
          {adding ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />} Import</button>
        {fromClips && <button type="button" className="button outline small" title={`Import the full video from Clips (${fromClips.name}) and its transcript`} onClick={onUseClips}><Film size={13} aria-hidden="true" /> Full source</button>}
        <div className="titlebar-space" />
        <button type="button" className="icon-button" aria-label="Search the files" aria-pressed={searching} title="Search the files"
          onClick={() => { setSearching(open => !open); if (searching) search('') }}><Search size={16} aria-hidden="true" /></button>
        <button type="button" className="icon-button" aria-label={grid ? 'Show as a list' : 'Show as a grid'} aria-pressed={grid}
          title={grid ? 'Show as a list' : 'Show as a grid'} onClick={() => setGrid(!grid)}><LayoutGrid size={16} aria-hidden="true" /></button>
      </div>
      {searching && <div className="studio-search"><input autoFocus type="search" placeholder="Search media" value={query} onChange={e=>search(e.target.value)}/></div>}
      <div className="bin-meta">
        <Choice inline label="Kind of file" title="Show one kind of file" value={kind}
          options={[{ value: 'all', label: 'All media' }, { value: 'video', label: 'Video' }, { value: 'audio', label: 'Audio' }, { value: 'image', label: 'Pictures' }]}
          onChange={setKind} />
        <small>{shown.length}</small>
        <div className="titlebar-space" />
        <button type="button" className="icon-button" aria-label="Sort by name" aria-pressed={sort} title="Sort by name"
          onClick={() => setSort(!sort)}><ArrowDownAZ size={16} aria-hidden="true" /></button>
      </div>
      {!doc.media.length && <p className="edit-hint">Add videos, sounds or pictures. Then drag them onto the timeline, or press + on a file to put it at the playhead.</p>}
      <ul className={grid?"edit-media studio-media":"edit-media"}>
        {shown.map(media => <MediaRow onRelink={onRelink} key={media.id} media={media} progress={transcribing[media.id]} inUse={used.has(media.id)}
          onPlace={onPlace} onRemove={onRemoveMedia} onTranscribe={onTranscribe} onCancel={onCancelTranscribe} />)}
      </ul>
    </div>
    </>}
    </div>
  </aside>
}

function MediaRow({ onRelink,media, progress, inUse, onPlace, onRemove, onTranscribe, onCancel }: {
  onRelink:(media:Media)=>void
  media: Media; progress: number | undefined; inUse: boolean
  onPlace: (id: string) => void; onRemove: (id: string) => void; onTranscribe: (id: string) => void; onCancel: (id: string) => void
}) {
  const Icon = KIND_ICON[media.kind]
  const working = progress !== undefined
  const heard = media.transcript.length > 0
  return <li className="edit-media-row" title="Drag onto the timeline, or press +"
    onPointerDown={event => { if (event.button === 0 && !(event.target as HTMLElement).closest('button')) beginMediaDrag(event.nativeEvent, media.id, media.name) }}>
    {media.kind==='video'?<video className="studio-thumb" muted preload="metadata" src={mediaUrl(media.previewPath||media.path)+'#t=0.1'}/>:media.kind==='image'?<img className="studio-thumb" alt="" src={mediaUrl(media.path)}/>:null}
    <span className="studio-stamp" aria-hidden="true">{heard ? 'CC · ' : working ? Math.round(progress * 100) + '% · ' : ''}{media.kind === 'image' ? `${media.width}×${media.height}` : clock(media.duration)}</span>
    <span className="edit-media-icon"><Icon size={16} aria-hidden="true" /></span>
    <span className="edit-media-text">
      <b title={media.path}>{media.name}</b>
      <small>{media.kind === 'image' ? `${media.width} × ${media.height}` : clock(media.duration)}{inUse ? ' · on the timeline' : ''}
        {heard ? ' · Captions ready' : working ? ' · Transcribing ' + Math.round(progress * 100) + '%' : ''}</small>
    </span>
    {media.kind !== 'image' && !heard && !working && <button type="button" className="icon-button compact" aria-label={`Transcribe ${media.name}`} title="Transcribe, so the AI and captions can use the words" onClick={() => onTranscribe(media.id)}><Mic size={13} aria-hidden="true" /></button>}
    {working && <button type="button" className="icon-button compact" aria-label={`Stop transcribing ${media.name}`} title={`Transcribing ${Math.round(progress * 100)}%. Stop`} onClick={() => onCancel(media.id)}><AudioLines size={13} className="pulse" aria-hidden="true" /></button>}
    <button type="button" className="icon-button compact" aria-label={`Put ${media.name} on the timeline at the playhead`} title="Put at the playhead" onClick={() => onPlace(media.id)}><Plus size={13} aria-hidden="true" /></button>
    <button type="button" className="icon-button compact" title="Relink media" aria-label={'Relink '+media.name} onClick={()=>onRelink(media)}><Link2 size={13}/></button>
        <button type="button" className="icon-button compact" aria-label={`Remove ${media.name}`} disabled={inUse} title={inUse ? 'It is on the timeline' : 'Remove from this edit'} onClick={() => onRemove(media.id)}>{inUse ? <X size={13} aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}</button>
  </li>
}
