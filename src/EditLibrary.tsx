import { Choice } from './ui/controls'
import { findMatches, isWholeCaption, selectionSpan } from './tighten.ts'
import { useEffect, useRef, useState } from 'react'
import { ArrowDownAZ, AudioLines, ChevronDown, FileVideo, Film, Image as ImageIcon, Link2, ListFilter, LayoutGrid, LoaderCircle, Mic, Music, PanelLeftClose, Plus, Scissors, Search, Sparkles, Trash2, X } from 'lucide-react'
import {EditRail,EditShelf,type Shelf,type PickAsset} from './EditShelf'
import { mediaUrl } from './edit-url.ts'
import { beginMediaDrag } from './media-drag.ts'
import { EFFECTS, isVisual, TRANSITIONS, type EditDocument, type EffectKind, type Item, type Media, type TransitionKind } from './edit-doc.ts'
import type { CaptionWord } from './captions'

type Tab = 'media' | 'words'
export type WordSelection = { anchor: number; focus: number }

const stamp = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds))
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`
}
const clock = (seconds: number) => {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
const KIND_ICON = { video: FileVideo, audio: Music, image: ImageIcon } as const

export function EditLibrary({
  panel,close,doc, selectedItem, pick,onStyle,onTake,commit,onRelink, fromClips, transcribing, words, wordSelection, time, adding, hideShelves,
  onAddFiles, onUseClips, onPlace, onRemoveMedia, onTranscribe, onCancelTranscribe, onEffect, onTransition,
  onWordClick, onCutWords, onAskAboutWords,
}: {
  panel?:Shelf
  close?:()=>void
  doc: EditDocument
  pick: PickAsset
  /** Parts this build has withdrawn, kept out of the rail entirely. */
  hideShelves?: readonly Shelf[]
  onRelink:(media:Media)=>void
  commit:(doc:EditDocument)=>void
  onTake:(path:string,credit?:string)=>void
  onStyle:(recipe:import("./edit-styles").Recipe)=>void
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
  const [active,choose]=useState<Shelf>('Media')
  const shelf=panel??active
  const [query,search]=useState('')
  const [searching,setSearching]=useState(false)
  const [grid,setGrid]=useState(true)
  const [sort,setSort]=useState(false)
  const [find,setFind]=useState('')
  const [hit,setHit]=useState(0)
  const [kind,setKind]=useState<'all'|'video'|'audio'|'image'>('all')
  // The design reads the transcript as lines, not one run of words: a new line
  // starts after a pause or a full stop.
  const phrases = (() => {
    const out: { from: number; to: number; words: number[] }[] = []
    words.forEach((word, index) => {
      const last = out[out.length - 1]
      const start = !last || word.start - words[index - 1].end > 0.6 || /[.!?]$/.test(words[index - 1].text.trim()) || last.words.length >= 16
      if (start) out.push({ from: index, to: index, words: [index] })
      else { last.words.push(index); last.to = index }
    })
    return out
  })()
  const shown = doc.media
    .filter(m => (kind === 'all' || m.kind === kind) && m.name.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => sort ? a.name.localeCompare(b.name) : 0)
  const used = new Set(doc.items.flatMap(item => 'media' in item ? [item.media] : []))
  const matches = findMatches(words, find)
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
  // A search or click that lands outside the visible part of the list brings the line into view.
  const chosenFrom = chosen?.from
  useEffect(() => {
    if (tab !== 'words' || chosenFrom === undefined) return
    list.current?.querySelector<HTMLElement>(`[data-i="${chosenFrom}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [tab, chosenFrom])
  const span = chosen ? selectionSpan(words, chosen.from, chosen.to) : null
  const wholeCaptions = words.some(isWholeCaption)

  return <aside className="edit-library" aria-label="Library">
    {!panel&&<EditRail tab={shelf} choose={choose} hide={hideShelves}/>}
    <div className="studio-bin">
    {shelf!=='Media'?<EditShelf close={close} commit={commit} onTake={onTake} onStyle={onStyle} key={shelf} tab={shelf} doc={doc} item={selectedItem} pick={pick} add={onAddFiles} transcribe={onTranscribe}/>:<>
    <div className="edit-tabs" role="tablist" aria-label="Library">
      {([['media', 'Media'], ['words', 'Transcript']] as const).map(([id, label]) =>
        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}
      <div className="titlebar-space" />
      <button type="button" className="icon-button" aria-label="Collapse the library" title="Collapse the library"
        onClick={e => close?close():e.currentTarget.closest('.edits-view')?.classList.toggle('library-closed')}><PanelLeftClose size={16} aria-hidden="true" /></button>
    </div>

    {tab === 'media' && <div className="edit-panel-body">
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
    </div>}

    {tab === 'words' && <div className="edit-panel-body words">
      <label className="shelf-find">
        <Search size={16} />
        <input type="search" placeholder="Find words" value={find} aria-label="Find words"
          onChange={event => { setFind(event.target.value); setHit(0) }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || !matches.length) return
            event.preventDefault()
            const next = (hit + (event.shiftKey ? matches.length - 1 : 1)) % matches.length
            setHit(next)
            onWordClick(matches[next], false)
          }}/>
        {find.trim() && <small className="find-count" role="status">{matches.length ? `${hit + 1} of ${matches.length}` : 'No matches'}</small>}
        <ListFilter size={16} aria-hidden="true" />
      </label>
      <div className="phrase-sub">
        <Mic size={16} aria-hidden="true" />
        <span>{doc.media.find(m => m.transcript.length)?.name ?? 'No transcript yet'}</span>
        <div className="titlebar-space" />
        <b className="accent">Follow playhead</b>
      </div>
      {words.length
        ? <div className="edit-words" ref={list} onClick={event => {
          const index = (event.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i
          if (index !== undefined) onWordClick(Number(index), event.shiftKey)
        }}>
          {phrases.map(phrase => <p key={phrase.from} className={`phrase${phrase.from <= current && current <= phrase.to ? ' now' : ''}`}>
            <small>{stamp(words[phrase.from].start)}</small>
            {phrase.words.map(index => <span key={index} data-i={index}
              className={`edit-word${chosen && index >= chosen.from && index <= chosen.to ? ' picked' : ''}${index === current ? ' now' : ''}`}>{words[index].text.trim()} </span>)}
          </p>)}
        </div>
        : <p className="edit-hint">{doc.items.length ? 'The words show here once the selected track’s footage is transcribed. Use the Media tab to transcribe it.' : 'Add a video to see its words here.'}</p>}
      <div className="shelf-foot">
        <div className="shelf-split">
          <button type="button" className="shelf-action" disabled={!chosen} onClick={onCutWords} title={span ? `Cuts ${span.start.toFixed(2)} to ${span.end.toFixed(2)} s (${(span.end - span.start).toFixed(1)} s long). Shortcut: Delete` : 'Select words to cut'}><Scissors size={16} aria-hidden="true" /> Cut words</button>
          <button type="button" className="shelf-chip" disabled={!chosen} onClick={onAskAboutWords} title={chosen ? 'Ask the AI about the selected words' : 'Select words to ask about'}><Sparkles size={16} aria-hidden="true" /> Ask AI</button>
        </div>
        <p className="edit-hint">{wholeCaptions
          ? 'These captions only have timing for whole lines, so a click picks the whole line. Shift-click to select several.'
          : 'Click a word to move there. Shift-click to select a stretch.'}</p>
      </div>
    </div>}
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
    <span className="studio-stamp" aria-hidden="true">{media.kind === 'image' ? `${media.width}×${media.height}` : clock(media.duration)}</span>
    <span className="edit-media-icon"><Icon size={16} aria-hidden="true" /></span>
    <span className="edit-media-text">
      <b title={media.path}>{media.name}</b>
      <small>{media.kind === 'image' ? `${media.width} × ${media.height}` : clock(media.duration)}{inUse ? ' · on the timeline' : ''}
        {media.kind === 'video' && (heard ? ' · words ready' : '')}</small>
    </span>
    {media.kind !== 'image' && !heard && !working && <button type="button" className="icon-button compact" aria-label={`Transcribe ${media.name}`} title="Transcribe, so the AI and captions can use the words" onClick={() => onTranscribe(media.id)}><Mic size={13} aria-hidden="true" /></button>}
    {working && <button type="button" className="icon-button compact" aria-label={`Stop transcribing ${media.name}`} title={`Transcribing ${Math.round(progress * 100)}%. Stop`} onClick={() => onCancel(media.id)}><AudioLines size={13} className="pulse" aria-hidden="true" /></button>}
    <button type="button" className="icon-button compact" aria-label={`Put ${media.name} on the timeline at the playhead`} title="Put at the playhead" onClick={() => onPlace(media.id)}><Plus size={13} aria-hidden="true" /></button>
    <button type="button" className="icon-button compact" title="Relink media" aria-label={'Relink '+media.name} onClick={()=>onRelink(media)}><Link2 size={13}/></button>
        <button type="button" className="icon-button compact" aria-label={`Remove ${media.name}`} disabled={inUse} title={inUse ? 'It is on the timeline' : 'Remove from this edit'} onClick={() => onRemove(media.id)}>{inUse ? <X size={13} aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}</button>
  </li>
}
