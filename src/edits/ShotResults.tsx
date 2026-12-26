import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { LoaderCircle, Play, Plus, ScanSearch, X } from 'lucide-react'
import { mediaById, type EditDocument, type Media } from '../edit-doc.ts'
import { mediaUrl } from '../edit-url.ts'
import { beginMediaDrag, type MediaPart } from '../media-drag.ts'
import { shotSearch, useShotSearch } from '../shot-search.ts'
import { placedPart, searchable, type FoundShot } from '../shots.ts'
import { SearchModelList } from '../SearchModels'
import { clock } from './edits-format.ts'

const HIDE_KEY = 'edits-shot-search-hidden'
const wasHidden = () => { try { return localStorage.getItem(HIDE_KEY) === 'yes' } catch { return false } }

/** Offers search by picture until it is set up or turned down, and then says how far it is with the footage. */
export function ShotSearchNote({ doc }: { doc: EditDocument }) {
  const { models, download, preparing, ready, failed } = useShotSearch()
  const [open, setOpen] = useState(false)
  const [hidden, setHidden] = useState(wasHidden)
  const files = searchable(doc.media)
  if (!models?.supported || !files.length) return null
  if (!models.inUse) {
    if (hidden && !download) return null
    return <div className="shot-offer">
      <div className="shot-offer-head"><ScanSearch size={16} aria-hidden="true" /><b>Find shots by describing them</b>
        {!download && <button type="button" className="icon-button compact" aria-label="Hide this" title="Hide. You can still set it up in Settings, under AI" onClick={() => { setHidden(true); try { localStorage.setItem(HIDE_KEY, 'yes') } catch { /* a preference only */ } }}><X size={14} aria-hidden="true" /></button>}</div>
      <p>Type “a red car at night” and see where it is in your footage. It needs a one-time download and works on this computer.</p>
      {open || download ? <SearchModelList /> : <button type="button" className="button outline small" onClick={() => setOpen(true)}>Set up</button>}
    </div>
  }
  const now = preparing && files.find(file => file.path === preparing.path)
  if (!now) return null
  const done = files.filter(file => ready.has(file.path) || failed.has(file.path)).length
  return <p className="shot-preparing" role="status" title={now.name}><LoaderCircle size={13} className="spin" aria-hidden="true" />
    Getting ready to search file {done + 1} of {files.length}, {Math.round(preparing.share * 100)}%</p>
}

/** The shots that look most like what was typed. */
export function ShotResults({ doc, query, missing, onPlace }: {
  doc: EditDocument; query: string; missing: ReadonlySet<string>
  onPlace: (media: string, part?: MediaPart) => void
}) {
  const { models, ready } = useShotSearch()
  const [found, setFound] = useState<{ query: string; shots: FoundShot[] } | null>(null)
  const [problem, setProblem] = useState('')
  const files = searchable(doc.media).filter(file => ready.has(file.path) && !missing.has(file.id))
  const key = files.map(file => file.id).join()
  const text = query.trim()
  const active = !!models?.inUse && text.length > 1 && files.length > 0
  useEffect(() => {
    if (!active) { setFound(null); setProblem(''); return }
    let stale = false
    const timer = window.setTimeout(() => {
      shotSearch.find(text, files).then(shots => { if (!stale) { setFound({ query: text, shots }); setProblem('') } })
        .catch(error => { if (!stale) { setFound(null); setProblem(typeof error === 'string' ? error : 'The footage could not be searched. Try again.') } })
    }, 350)
    return () => { stale = true; window.clearTimeout(timer) }
    // `key` stands for the files.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, text, key, models?.inUse])
  if (!active) return null
  const shots = found?.shots.filter(shot => mediaById(doc, shot.media)) ?? []
  return <section className="shot-results" aria-label="Shots" aria-busy={found?.query !== text}>
    <h3>Closest shots {found?.query !== text && !problem && <LoaderCircle size={13} className="spin" aria-label="Searching" />}</h3>
    {problem && <p className="search-problem" role="alert">{problem}</p>}
    <ul className="media-files grid">
      {shots.map(shot => <ShotTile key={`${shot.media}-${shot.from}`} shot={shot} media={mediaById(doc, shot.media)!} onPlace={onPlace} />)}
    </ul>
  </section>
}

function ShotTile({ shot, media, onPlace }: { shot: FoundShot; media: Media; onPlace: (media: string, part?: MediaPart) => void }) {
  const [still, setStill] = useState('')
  const [playing, setPlaying] = useState(false)
  const player = useRef<HTMLVideoElement>(null)
  const video = media.kind === 'video'
  useEffect(() => {
    if (!video) return
    let gone = false
    void invoke<string[]>('thumbnails', { path: media.path, duration: media.duration, times: [shot.at] }).then(([picture]) => { if (!gone && picture) setStill(picture) }).catch(() => {})
    return () => { gone = true }
  }, [video, media.path, media.duration, shot.at])
  const part = placedPart(shot, media)
  const when = video ? `${clock(shot.from)} to ${clock(shot.to)}` : 'Picture'
  const name = video ? `${media.name} from ${clock(shot.from)}` : media.name
  return <li className={`media-file ${media.kind} shot-tile`} title={`${media.name}\nDrag it onto the timeline, or press +`}
    onPointerDown={event => { if (event.button === 0 && !(event.target as HTMLElement).closest('.media-tools')) beginMediaDrag(event.nativeEvent, media.id, name, undefined, part) }}>
    <span className="media-picture">
      {playing ? <video ref={player} muted autoPlay src={mediaUrl(media.previewPath || media.path)}
        onLoadedMetadata={event => { event.currentTarget.currentTime = shot.from }}
        onTimeUpdate={event => { if (event.currentTarget.currentTime >= shot.to) setPlaying(false) }} onEnded={() => setPlaying(false)} onError={() => setPlaying(false)} />
        : video ? still && <img alt="" draggable={false} src={still} /> : <img alt="" draggable={false} src={mediaUrl(media.path)} />}
      {video && <button type="button" className="shot-play" aria-label={playing ? `Stop ${name}` : `Play ${name}`} onClick={() => setPlaying(!playing)}>{!playing && <Play size={18} aria-hidden="true" />}</button>}
    </span>
    <span className="media-label"><b>{media.name}</b><small>{when}</small></span>
    <span className="media-tools">
      <button type="button" className="icon-button compact" aria-label={`Put ${name} on the timeline at the playhead`} title="Put at the playhead" onClick={() => onPlace(media.id, part)}><Plus size={14} aria-hidden="true" /></button>
    </span>
  </li>
}
