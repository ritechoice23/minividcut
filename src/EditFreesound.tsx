import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { ExternalLink, Pause, Play, Plus, Search } from 'lucide-react'
import { mediaUrl } from './edit-url'

type Found = { id: number; name: string; username: string; duration: number; license: string; url: string }
type Page = { count: number; hasNext: boolean; sounds: Found[] }
type Taken = { path: string; name: string; credit: string }

/**
 * Sound effects from Freesound. The person's own free API key is kept in the system credential
 * store; only sounds that are free to use (CC0 or CC BY) up to 30 seconds are listed, and a CC BY
 * sound brings its credit with it into the edit.
 */
export function EditFreesound({ onTake }: { onTake: (path: string, credit?: string) => void }) {
  const [open, setOpen] = useState(false)
  const [haveKey, setHaveKey] = useState<boolean | null>(null)
  const [key, setKey] = useState('')
  const [query, setQuery] = useState('')
  const [sounds, setSounds] = useState<Found[]>([])
  const [page, setPage] = useState(1)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState<number | null>(null)
  const player = useRef<HTMLAudioElement | null>(null)
  const desktop = isTauri()

  useEffect(() => {
    if (!open || !desktop || haveKey !== null) return
    void invoke<boolean>('freesound_has_key').then(setHaveKey).catch(reason => { setError(String(reason)); setHaveKey(false) })
  }, [open, desktop, haveKey])
  useEffect(() => () => { player.current?.pause() }, [])

  const fail = (reason: unknown) => setError(typeof reason === 'string' ? reason : reason instanceof Error ? reason.message : 'Something went wrong.')
  const saveKey = async () => {
    setError('')
    try { await invoke('freesound_save_key', { key }); setKey(''); setHaveKey(true) } catch (reason) { fail(reason) }
  }
  const removeKey = async () => {
    setError('')
    try { await invoke('freesound_remove_key'); setHaveKey(false); setSounds([]) } catch (reason) { fail(reason) }
  }
  const search = async (next: number) => {
    if (!query.trim()) return
    setError('')
    setBusy('search')
    try {
      const result = await invoke<Page>('freesound_search', { query, page: next })
      setSounds(current => (next === 1 ? result.sounds : [...current, ...result.sounds]))
      setPage(next)
      setMore(result.hasNext)
      if (!result.sounds.length && next === 1) setError('Nothing free to use matched. Try other words.')
    } catch (reason) { fail(reason) } finally { setBusy('') }
  }
  const fetchSound = (sound: Found) => invoke<Taken>('freesound_fetch', { id: sound.id })
  const toggle = async (sound: Found) => {
    setError('')
    if (playing === sound.id) { player.current?.pause(); setPlaying(null); return }
    setBusy('play' + sound.id)
    try {
      const taken = await fetchSound(sound)
      player.current?.pause()
      const audio = new Audio(mediaUrl(taken.path))
      audio.onended = () => setPlaying(null)
      player.current = audio
      await audio.play()
      setPlaying(sound.id)
    } catch (reason) { fail(reason) } finally { setBusy('') }
  }
  const add = async (sound: Found) => {
    setError('')
    setBusy('add' + sound.id)
    try {
      const taken = await fetchSound(sound)
      onTake(taken.path, sound.license === 'CC0' ? undefined : taken.credit)
    } catch (reason) { fail(reason) } finally { setBusy('') }
  }

  return (
    <div className="edit-music edit-freesound">
      <button type="button" className="shelf-chip" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        {open ? 'Hide Freesound' : 'Search Freesound for sound effects'}
      </button>
      {open && !desktop && <p className="edit-hint">Searching Freesound works in the desktop app.</p>}
      {open && desktop && haveKey === false && (
        <div className="reference-editor">
          <p className="edit-hint">Freesound needs a free key of your own. Make an account at freesound.org, open its API page to get a key, and paste it here. It stays on this computer, in the system credential store.</p>
          <input type="password" autoComplete="off" spellCheck={false} aria-label="Freesound API key" placeholder="Freesound API key" value={key} onChange={event => setKey(event.target.value)} />
          <button type="button" className="button outline small" disabled={!key.trim()} onClick={() => void saveKey()}>Save key</button>
        </div>
      )}
      {open && desktop && haveKey && (
        <>
          <form className="shelf-find" onSubmit={event => { event.preventDefault(); void search(1) }}>
            <Search size={16} aria-hidden="true" />
            <input type="search" placeholder="Search sound effects" aria-label="Search Freesound" value={query} maxLength={100} onChange={event => setQuery(event.target.value)} />
          </form>
          <p className="edit-hint">CC0 and CC BY sounds up to 30 seconds. A CC BY sound is credited in a file saved next to your export.</p>
          {sounds.map(sound => (
            <div key={sound.id} className="shelf-track">
              <button type="button" className="shelf-album" aria-label={(playing === sound.id ? 'Pause ' : 'Play ') + sound.name} disabled={busy === 'play' + sound.id} onClick={() => void toggle(sound)}>
                {playing === sound.id ? <Pause size={16} /> : <Play size={16} />}
              </button>
              <span className="shelf-track-text"><b title={sound.name}>{sound.name}</b><small>{sound.duration.toFixed(1)} s · {sound.license} · {sound.username}</small></span>
              <a className="icon-button" href={sound.url} target="_blank" rel="noopener noreferrer" aria-label={'Open ' + sound.name + ' on Freesound'} title="Open on Freesound"><ExternalLink size={14} aria-hidden="true" /></a>
              <button type="button" className="icon-button" aria-label={'Put ' + sound.name + ' on the timeline'} title="Put at the playhead" disabled={busy === 'add' + sound.id} onClick={() => void add(sound)}><Plus size={16} aria-hidden="true" /></button>
            </div>
          ))}
          {more && <button type="button" className="text-button" disabled={busy === 'search'} onClick={() => void search(page + 1)}>Show more</button>}
          <button type="button" className="text-button" onClick={() => void removeKey()}>Remove my Freesound key</button>
        </>
      )}
      {error && <p className="edit-hint" role="alert">{error}</p>}
    </div>
  )
}
