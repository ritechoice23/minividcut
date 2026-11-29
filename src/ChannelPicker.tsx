import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { ChannelAvatar } from './ChannelAvatar'
import type { YouTubeChannel } from './youtube'

function Option({ channel }: { channel: YouTubeChannel }) {
  return <>
    <ChannelAvatar channel={channel} size={28} />
    <span className="yt-picker-text"><b>{channel.title}</b>{channel.handle && <small>{channel.handle}</small>}</span>
  </>
}

/**
 * Chooses which connected channel to publish to, with each channel's picture.
 * (A plain <select> cannot show images.) One channel is simply shown, since
 * there is nothing to choose.
 */
export function ChannelPicker({ channels, value, disabled, onChange, label = 'YouTube channel' }: {
  channels: YouTubeChannel[]; value: string; disabled?: boolean; onChange: (id: string) => void; label?: string
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const selected = channels.find(channel => channel.id === value) ?? channels[0]

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  if (!selected) return null
  if (channels.length === 1) return <div className="yt-picker static" aria-label={label}><Option channel={selected} /></div>

  return <div className="yt-picker-wrap" ref={root}
    // Escape closes the list only, not the whole export window.
    onKeyDown={event => { if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false) } }}>
    <button type="button" className="yt-picker" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${selected.title}`} disabled={disabled}
      onClick={() => setOpen(current => !current)}>
      <Option channel={selected} />
      <ChevronDown size={15} className="yt-picker-chevron" aria-hidden="true" />
    </button>
    {open && <ul className="yt-picker-list" role="listbox" aria-label={label}>{channels.map(channel => <li key={channel.id} role="presentation">
      <button type="button" role="option" aria-selected={channel.id === selected.id} className="yt-picker-option"
        onClick={() => { onChange(channel.id); setOpen(false) }}>
        <Option channel={channel} />
        {channel.id === selected.id && <Check size={15} className="yt-picker-check" aria-hidden="true" />}
      </button>
    </li>)}</ul>}
  </div>
}
