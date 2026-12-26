import { useState, type MouseEvent } from 'react'
import { ArrowDownAZ, Captions, FileVideo, Film, Image as ImageIcon, LayoutGrid, List, LoaderCircle, MoreHorizontal, Music, Plus, Search, TriangleAlert } from 'lucide-react'
import { Choice } from '../ui/controls'
import { mediaUrl } from '../edit-url.ts'
import { beginMediaDrag, type MediaPart } from '../media-drag.ts'
import type { EditDocument, Media } from '../edit-doc.ts'
import { clock } from './edits-format.ts'
import { ShotResults, ShotSearchNote } from './ShotResults'
import { useShotSearch } from '../shot-search.ts'

const KIND_ICON = { video: FileVideo, audio: Music, image: ImageIcon } as const
const KINDS = [{ value: 'all', label: 'All files' }, { value: 'video', label: 'Videos' }, { value: 'audio', label: 'Sounds' }, { value: 'image', label: 'Pictures' }] as const
type Kind = typeof KINDS[number]['value']
const VIEW_KEY = 'edits-media-view'
const savedView = () => { try { return localStorage.getItem(VIEW_KEY) !== 'list' } catch { return true } }

/** The files of this edit, as pictures or as a list. */
export function MediaShelf({ doc, fromClips, transcribing, missing, adding, onAddFiles, onUseClips, onPlace, onMenu }: {
  doc: EditDocument
  /** The video open in Clips, offered as a quick way to bring it in. */
  fromClips: { name: string } | null
  transcribing: Readonly<Record<string, number>>
  missing: ReadonlySet<string>
  adding: boolean
  onAddFiles: () => void
  onUseClips: () => void
  onPlace: (media: string, part?: MediaPart) => void
  /** Shows everything else that can be done with a file: the same menu a right-click opens. */
  onMenu: (media: Media, event: MouseEvent) => void
}) {
  const [query, search] = useState('')
  const [grid, setGrid] = useState(savedView)
  const [sort, setSort] = useState(false)
  const [kind, setKind] = useState<Kind>('all')
  const view = (next: boolean) => { setGrid(next); try { localStorage.setItem(VIEW_KEY, next ? 'grid' : 'list') } catch { /* a preference only */ } }
  const byPicture = !!useShotSearch().models?.inUse && doc.media.some(media => media.kind !== 'audio')
  const wanted = query.trim().toLowerCase()
  const shown = doc.media.filter(media => (kind === 'all' || media.kind === kind) && media.name.toLowerCase().includes(wanted))
  if (sort) shown.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const used = new Set(doc.items.flatMap(item => 'media' in item ? [item.media] : []))
  return <>
    <div className="shelf-head"><h2>Media</h2>
      <button type="button" className="button primary small" disabled={adding} onClick={onAddFiles}>
        {adding ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />} Import</button></div>
    <div className="edit-panel-body media-shelf">
      {fromClips && <button type="button" className="button outline small" title={`Brings in ${fromClips.name} with its transcript`} onClick={onUseClips}>
        <Film size={14} aria-hidden="true" /> Add the video open in Clips</button>}
      {!doc.media.length ? <p className="edit-hint">Import videos, sounds or pictures. Then drag them onto the timeline, or press + to put one at the playhead.</p> : <>
        {(doc.media.length > 5 || byPicture) && <label className="shelf-find"><Search size={14} aria-hidden="true" />
          <input type="search" placeholder={byPicture ? 'Describe a shot, or type a file name' : 'Search files'} aria-label={byPicture ? 'Search shots and files' : 'Search files'} value={query} onChange={event => search(event.target.value)} /></label>}
        <ShotSearchNote doc={doc} />
        <ShotResults doc={doc} query={query} missing={missing} onPlace={onPlace} />
        <div className="media-bar">
          <Choice inline label="Kind of file" title="Show one kind of file" value={kind} options={[...KINDS]} onChange={setKind} />
          <small>{shown.length}</small>
          <div className="titlebar-space" />
          <button type="button" className="icon-button" aria-label="Sort by name" aria-pressed={sort} title="Sort by name" onClick={() => setSort(!sort)}><ArrowDownAZ size={16} aria-hidden="true" /></button>
          <button type="button" className="icon-button" aria-label="Show as pictures" aria-pressed={grid} title="Show as pictures" onClick={() => view(true)}><LayoutGrid size={15} aria-hidden="true" /></button>
          <button type="button" className="icon-button" aria-label="Show as a list" aria-pressed={!grid} title="Show as a list" onClick={() => view(false)}><List size={16} aria-hidden="true" /></button>
        </div>
        {!shown.length && <p className="edit-hint">{wanted ? `No file is called “${query.trim()}”.` : 'There are none of that kind here.'}</p>}
        <ul className={`media-files ${grid ? 'grid' : 'list'}`}>
          {shown.map(media => <MediaFile key={media.id} media={media} progress={transcribing[media.id]} used={used.has(media.id)} missing={missing.has(media.id)} onPlace={onPlace} onMenu={onMenu} />)}
        </ul>
      </>}
    </div>
  </>
}

function MediaFile({ media, progress, used, missing, onPlace, onMenu }: {
  media: Media; progress: number | undefined; used: boolean; missing: boolean
  onPlace: (id: string) => void; onMenu: (media: Media, event: MouseEvent) => void
}) {
  // A file that cannot be shown keeps the sign of its kind in the same place.
  const [blank, setBlank] = useState(false)
  const Icon = KIND_ICON[media.kind]
  const measure = media.kind === 'image' ? `${media.width} × ${media.height}` : clock(media.duration)
  const state = missing ? 'File missing' : progress !== undefined ? `Transcribing ${Math.round(progress * 100)}%` : used ? 'In use' : ''
  const picture = !missing && !blank
  return <li className={`media-file ${media.kind}${missing ? ' missing' : ''}`} data-media-id={media.id} title={`${media.name}\nDrag it onto the timeline, or press +`}
    onPointerDown={event => { if (event.button === 0 && !(event.target as HTMLElement).closest('button')) beginMediaDrag(event.nativeEvent, media.id, media.name) }}>
    <span className="media-picture">
      {picture && media.kind === 'video' ? <video muted preload="metadata" src={mediaUrl(media.previewPath || media.path) + '#t=0.1'} onError={() => setBlank(true)} />
        : picture && media.kind === 'image' ? <img alt="" draggable={false} loading="lazy" src={mediaUrl(media.path)} onError={() => setBlank(true)} />
          : missing ? <TriangleAlert size={20} aria-hidden="true" /> : <Icon size={20} aria-hidden="true" />}
      <span className="media-measure">{media.transcript.length > 0 && <Captions size={12} aria-label="Transcribed" />}{measure}</span>
      {progress !== undefined && <span className="media-progress" aria-hidden="true"><i style={{ width: `${Math.max(3, progress * 100)}%` }} /></span>}
    </span>
    <span className="media-label">
      <b>{media.name}</b>
      <small><span className="media-measure-text">{measure}</span>{state && <span className="media-state">{state}</span>}</small>
    </span>
    <span className="media-tools">
      <button type="button" className="icon-button compact" aria-label={`Put ${media.name} on the timeline at the playhead`} title="Put at the playhead" onClick={() => onPlace(media.id)}><Plus size={14} aria-hidden="true" /></button>
      <button type="button" className="icon-button compact" aria-label={`More for ${media.name}`} title="More" aria-haspopup="menu" onClick={event => onMenu(media, event)}><MoreHorizontal size={14} aria-hidden="true" /></button>
    </span>
  </li>
}
