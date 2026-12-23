import { useEffect, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Copy, Minus, Square, X } from 'lucide-react'

/** Minimize, maximize or restore, and close, for the app's own title bar. Nothing shows outside the desktop app. */
export function WindowControls({ onError }: { onError: (error: unknown) => void }) {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    if (!isTauri()) return
    const window = getCurrentWindow()
    let active = true
    const refresh = () => void window.isMaximized().then(value => { if (active) setMaximized(value) }).catch(() => {})
    const listener = window.onResized(refresh)
    refresh()
    return () => {
      active = false
      void listener.then(unlisten => unlisten()).catch(() => {})
    }
  }, [])
  if (!isTauri()) return null
  const run = (action: 'minimize' | 'toggleMaximize' | 'close') => {
    void getCurrentWindow()[action]().catch(onError)
  }
  return <div className="window-controls" role="group" aria-label="Window controls">
    <button aria-label="Minimize" title="Minimize" onClick={() => run('minimize')}><Minus size={15} /></button>
    <button aria-label={maximized ? 'Restore' : 'Maximize'} title={maximized ? 'Restore' : 'Maximize'} onClick={() => run('toggleMaximize')}>
      {maximized ? <Copy size={13} /> : <Square size={12} />}
    </button>
    <button className="window-close" aria-label="Close" title="Close" onClick={() => run('close')}><X size={16} /></button>
  </div>
}
