import { useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, AudioLines, FileVideo, Film, Image as ImageIcon, LoaderCircle, Mic, Music, Plus, Scissors, Sparkles, Trash2, X } from 'lucide-react'
import {EditRail,EditShelf,type Shelf,type PickAsset} from './EditShelf'
import { MEDIA_DRAG,mediaUrl } from './edit-url.ts'
import { EFFECTS, isVisual, TRANSITIONS, type EditDocument, type EffectKind, type Item, type Media, type TransitionKind } from './edit-doc.ts'
import type { CaptionWord } from './captions'

type Tab = 'media' | 'words'
export type WordSelection = { anchor: number; focus: number }

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
const KIND_ICON = { video: FileVideo, audio: Music, image: ImageIcon } as const

export function EditLibrary({
  doc, selectedItem, pick, fromClips, transcribing, words, wordSelection, time, adding,
  onAddFiles, onUseClips, onPlace, onRemoveMedia, onTranscribe, onCancelTranscribe, onEffect, onTransition,
  onWordClick, onCutWords, onAskAboutWords,
}: {
  doc: EditDocument
  pick: PickAsset
  selectedItem: Item | undefined
  /** The video open in Clips, offered as a quick way to bring it in. */
  fromClips: { name: string } | null
  transcribing: Readonly<Record<string, number>>
  /** The words of the selected track, as they sit on the timeline. */
  words: readonly CaptionWord[]
  wordSelection: WordSelection | null
  time: number
  /** True while files are being read. */
  adding: boolean
  onAddFiles: () => void
  onUseClips: () => void
  onPlace: (media: string) => void
  onRemoveMedia: (media: string) => void
  onTranscribe: (media: string) => void
  onCancelTranscribe: (media: string) => void
  onEffect: (kind: EffectKind) => void
  onTransition: (kind: TransitionKind) => void
  onWordClick: (index: number, extend: boolean) => void
  onCutWords: () => void
  onAskAboutWords: () => void
}) {
  const [tab, setTab] = useState<Tab>('media')
  const [shelf,choose]=useState<Shelf>('Media')
  const [query,search]=useState('')
  const [grid,setGrid]=useState(true)
  const [sort,setSort]=useState(false)
  const used = new Set(doc.items.flatMap(item => 'media' in item ? [item.media] : []))
  const chosen = wordSelection ? { from: Math.min(wordSelection.anchor, wordSelection.focus), to: Math.max(wordSelection.anchor, wordSelection.focus) } : null

  // The word being spoken stays in view while the video plays.
  const current = words.findIndex(word => time >= word.start && time < word.end)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tab !== 'words' || current < 0) return
    const element = list.current?.querySelector<HTMLElement>(`[data-i="${current}"]`)
    const box = list.current
    if (element && box && (element.offsetTop < box.scrollTop || element.offsetTop > box.scrollTop + box.clientHeight - 24)) box.scrollTop = element.offsetTop - box.clientHeight / 3
  }, [tab, current])

  return <aside className="edit-library" aria-label="Library">
    <EditRail tab={shelf} choose={choose}/>
    <div className="studio-bin">
    {shelf!=='Media'?<EditShelf key={shelf} tab={shelf} doc={doc} item={selectedItem} pick={pick} add={onAddFiles} transcribe={onTranscribe}/>:<>
    <div className="edit-tabs" role="tablist" aria-label="Library">
      {([['media', 'Media'], ['words', 'Transcript']] as const).map(([id, label]) =>
        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}
    </div>

    {tab === 'media' && <div className="edit-panel-body">
      <div className="edit-actions">
        <button type="button" className="button primary small" disabled={adding} onClick={onAddFiles}>
          {adding ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />} Import</button>
        {fromClips && <button type="button" className="button outline small" title={`Bring in ${fromClips.name}, with its words`} onClick={onUseClips}><Film size={13} aria-hidden="true" /> From Clips</button>}
      </div>
      {!doc.media.length && <p className="edit-hint">Add videos, sounds or pictures. Then drag them onto the timeline, or press + on a file to put it at the playhead.</p>}
      <div className="studio-search"><input type="search" placeholder="Search media" value={query} onChange={e=>search(e.target.value)}/><button className="text-button" onClick={()=>setSort(!sort)} aria-pressed={sort}>A–Z</button><button className="text-button" onClick={()=>setGrid(!grid)}>{grid?"List":"Grid"}</button></div>
      <ul className={grid?"edit-media studio-media":"edit-media"}>
        {doc.media.filter(m=>m.name.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>sort?a.name.localeCompare(b.name):0).map(media => <MediaRow key={media.id} media={media} progress={transcribing[media.id]} inUse={used.has(media.id)}
          onPlace={onPlace} onRemove={onRemoveMedia} onTranscribe={onTranscribe} onCancel={onCancelTranscribe} />)}
      </ul>
    </div>}

    {tab === 'words' && <div className="edit-panel-body words">
      <input type="search" placeholder="Find a word and press Enter" onKeyDown={e=>{if(e.key==="Enter"){const q=e.currentTarget.value.trim().toLowerCase();const idx=words.findIndex(w=>w.text.toLowerCase().includes(q));if(q&&idx>=0)onWordClick(idx,false)}}}/>
      <div className="edit-actions">
        <button type="button" className="button outline small" disabled={!chosen} onClick={onCutWords} title="Cut the selected words out (Delete)"><Scissors size={13} aria-hidden="true" /> Cut</button>
        <button type="button" className="button outline small" disabled={!chosen} onClick={onAskAboutWords} title="Ask the AI about the selected words"><Sparkles size={13} aria-hidden="true" /> Ask AI</button>
      </div>
      {words.length
        ? <div className="edit-words" ref={list} onClick={event => {
          const index = (event.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i
          if (index !== undefined) onWordClick(Number(index), event.shiftKey)
        }}>
          {words.map((word, index) => <span key={index} data-i={index}
            className={`edit-word${chosen && index >= chosen.from && index <= chosen.to ? ' picked' : ''}${index === current ? ' now' : ''}`}>{word.text.trim()} </span>)}
        </div>
        : <p className="edit-hint">{doc.items.length ? 'The words show here once the selected track’s footage is transcribed. Use the Media tab to transcribe it.' : 'Add a video to see its words here.'}</p>}
      <p className="edit-hint">Click a word to move there. Shift-click to select a stretch, then cut it or ask the AI about it.</p>
    </div>}
    </>}
    </div>
  </aside>
}

function MediaRow({ media, progress, inUse, onPlace, onRemove, onTranscribe, onCancel }: {
  media: Media; progress: number | undefined; inUse: boolean
  onPlace: (id: string) => void; onRemove: (id: string) => void; onTranscribe: (id: string) => void; onCancel: (id: string) => void
}) {
  const Icon = KIND_ICON[media.kind]
  const working = progress !== undefined
  const heard = media.transcript.length > 0
  return <li className="edit-media-row" draggable onDragStart={event => { event.dataTransfer.setData(MEDIA_DRAG, media.id); event.dataTransfer.effectAllowed = 'copy' }}>
    {media.kind==='video'?<video className="studio-thumb" muted preload="metadata" src={mediaUrl(media.previewPath||media.path)+'#t=0.1'}/>:media.kind==='image'?<img className="studio-thumb" alt="" src={mediaUrl(media.path)}/>:null}
    <span className="edit-media-icon"><Icon size={16} aria-hidden="true" /></span>
    <span className="edit-media-text">
      <b title={media.path}>{media.name}</b>
      <small>{media.kind === 'image' ? `${media.width} × ${media.height}` : clock(media.duration)}{inUse ? ' · on the timeline' : ''}
        {media.kind === 'video' && (heard ? ' · words ready' : '')}</small>
    </span>
    {media.kind === 'video' && !heard && !working && <button type="button" className="icon-button compact" aria-label={`Transcribe ${media.name}`} title="Transcribe, so the AI and captions can use the words" onClick={() => onTranscribe(media.id)}><Mic size={13} aria-hidden="true" /></button>}
    {working && <button type="button" className="icon-button compact" aria-label={`Stop transcribing ${media.name}`} title={`Transcribing ${Math.round(progress * 100)}%. Stop`} onClick={() => onCancel(media.id)}><AudioLines size={13} className="pulse" aria-hidden="true" /></button>}
    <button type="button" className="icon-button compact" aria-label={`Put ${media.name} on the timeline at the playhead`} title="Put at the playhead" onClick={() => onPlace(media.id)}><Plus size={13} aria-hidden="true" /></button>
    <button type="button" className="icon-button compact" aria-label={`Remove ${media.name}`} disabled={inUse} title={inUse ? 'It is on the timeline' : 'Remove from this edit'} onClick={() => onRemove(media.id)}>{inUse ? <X size={13} aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}</button>
  </li>
}
