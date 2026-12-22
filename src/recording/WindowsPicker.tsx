import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AppWindow, RefreshCw } from 'lucide-react'
import { windowsMode } from './windows-client'
import type { ShareableWindow } from './windows'
import './windows.css'

/**
 * Windows mode: tick the windows to share. Each becomes its own picture in the scene, and a
 * window left unticked never appears, even when it is clicked into or covers a shared one.
 */
export function WindowsPicker({ room, busy, problem, share, close }: {
  /** How many more pictures fit. */
  room: number; busy: boolean; problem: string
  share: (keys: string[]) => void; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [found, setFound] = useState<ShareableWindow[] | null>(null)
  const [failure, setFailure] = useState('')
  const [ticked, setTicked] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const load = async () => {
    setLoading(true)
    try {
      const windows = await windowsMode.list()
      setFound(windows)
      // Forget ticks for windows that have closed since.
      setTicked(keys => keys.filter(key => windows.some(window => window.key === key && !window.added)))
      setFailure('')
    } catch (error) { setFailure(String(error)) } finally { setLoading(false) }
  }
  useEffect(() => { dialog.current?.showModal(); void load() }, [])
  const full = ticked.length >= room
  const toggle = (key: string) => setTicked(keys => keys.includes(key) ? keys.filter(item => item !== key) : full ? keys : [...keys, key])
  const count = ticked.length

  return createPortal(<dialog ref={dialog} className="rec-ask rec-windows" aria-labelledby="windows-title"
    onCancel={event => { event.preventDefault(); if (!busy) close() }} onKeyDown={event => event.stopPropagation()}>
    <header>
      <h2 id="windows-title">Share windows</h2>
      <button type="button" className="ui-icon" aria-label="Look for windows again" title="Look for windows again" disabled={loading} onClick={() => void load()}>
        <RefreshCw size={16} className={loading ? 'spin' : undefined} /></button>
    </header>
    <p>Tick the windows to show. Only those are recorded. When you click into any other window, such as your notes, the video stays on the last shared one.</p>
    {failure ? <p role="alert">{failure}</p> : !found ? <p role="status">Looking for open windows…</p> : !found.length ? <p role="status">No other windows are open.</p> :
      <ul className="rec-window-list" aria-label="Open windows">
        {found.map(window => {
          const on = window.added || ticked.includes(window.key)
          const locked = window.added || (!on && full)
          return <li key={window.key}>
            <label className={`rec-window${on ? ' on' : ''}${locked && !window.added ? ' locked' : ''}`}
              title={window.added ? 'Already shared' : locked ? `Up to ${room} more ${room === 1 ? 'picture fits' : 'pictures fit'}` : undefined}>
              <input type="checkbox" checked={on} disabled={locked} onChange={() => toggle(window.key)} />
              <span className="rec-window-picture">
                {window.picture ? <img src={window.picture} alt="" /> : window.icon ? <img className="rec-window-icon" src={window.icon} alt="" /> : <AppWindow size={26} aria-hidden="true" />}
              </span>
              <span className="rec-window-text">
                <b>{window.title}</b>
                <small>{[window.app, window.added ? 'Already shared' : window.minimized ? 'Minimized, restore it to see it' : ''].filter(Boolean).join(' · ')}</small>
              </span>
            </label>
          </li>
        })}
      </ul>}
    <p className="rec-hint">{room <= 0
      ? 'There is no room for another picture. Remove a camera or a screen first.'
      : `Up to ${room} more ${room === 1 ? 'picture' : 'pictures'} fit, cameras included. Protected video, such as some streaming sites, records as black.`}</p>
    <p className="rec-hint">A browser is shared as one window: whichever tab is open in it is what gets recorded, so switching tabs shows the other ones. Keep private tabs in a different browser window.</p>
    {problem && <p role="alert">{problem}</p>}
    <footer>
      <button type="button" className="ui-button" disabled={busy} onClick={close}>Cancel</button>
      <button type="button" className="ui-button primary" disabled={busy || !count} onClick={() => share(ticked)}>
        {busy ? 'Adding…' : count ? `Share ${count} ${count === 1 ? 'window' : 'windows'}` : 'Share windows'}</button>
    </footer>
  </dialog>, document.body)
}
