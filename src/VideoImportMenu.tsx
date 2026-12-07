import { useEffect, useRef, useState } from 'react'
import { ChevronDown, FolderOpen, Link2 } from 'lucide-react'

function isVideoLink(value: string) {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password
  } catch {
    return false
  }
}

export function VideoImportMenu({ disabled, openFile, openLink }: {
  disabled: boolean
  openFile: () => void
  openLink: (value: string) => void
}) {
  const [view, setView] = useState<'menu' | 'link' | null>(null)
  const [link, setLink] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const firstAction = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!view) return
    if (view === 'menu') firstAction.current?.focus()
    else input.current?.focus()
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setView(null)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [view])

  const submit = (value: string) => {
    if (!isVideoLink(value)) return
    setLink('')
    setView(null)
    trigger.current?.focus()
    openLink(value.trim())
  }

  return <div className="video-import-menu" ref={root} onKeyDown={event => {
    if (event.key === 'Escape' && view) {
      event.preventDefault()
      event.stopPropagation()
      setView(null)
      trigger.current?.focus()
    }
  }}>
    <button type="button" className="icon-button video-import-trigger" title="Open or import video"
      aria-label="Open or import video" aria-expanded={view !== null} ref={trigger}
      disabled={disabled} onClick={() => setView(current => current ? null : 'menu')}>
      <FolderOpen size={16} aria-hidden="true" /><ChevronDown size={12} aria-hidden="true" />
    </button>
    {view === 'menu' && <div className="find-menu video-import-actions">
      <button type="button" ref={firstAction} onClick={() => { setView(null); trigger.current?.focus(); openFile() }}>
        <FolderOpen size={15} /> Open video…
      </button>
      <button type="button" onClick={() => setView('link')}><Link2 size={15} /> Import link…</button>
    </div>}
    {view === 'link' && <form className="find-menu video-import-form" onSubmit={event => {
      event.preventDefault()
      submit(link)
    }}>
      <input ref={input} type="url" placeholder="Paste a video link" aria-label="Paste a video link"
        value={link} onChange={event => setLink(event.target.value)} onPaste={event => {
          const value = event.clipboardData.getData('text')
          if (isVideoLink(value)) { event.preventDefault(); submit(value) }
        }} />
      <button type="submit" disabled={!isVideoLink(link)}>Open</button>
      {link.trim() && !isVideoLink(link) && <p role="status">Paste a valid HTTPS video link.</p>}
    </form>}
  </div>
}
