import { memo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { Mark } from './shared/marks'

type Props = {
  marks: readonly Mark[]
  /** Where on the timeline a time sits, in percent. */
  pct: (at: number) => number
  /** Whether a time is on the timeline right now: inside the zoomed window and not cut out. */
  shown: (at: number) => boolean
  clock: (at: number) => string
  disabled?: boolean
  onSeek: (at: number) => void
  onRename: (id: string, label: string) => void
  onRemove: (id: string) => void
}

/**
 * Flags along the top of a timeline ruler. Click to move the playhead, double click or F2 to rename,
 * Alt click or Delete to remove. Used by Clips; positions come from the caller so it knows nothing about cuts.
 */
export const MarkerFlags = memo(function MarkerFlags({ marks, pct, shown, clock, disabled, onSeek, onRename, onRemove }: Props) {
  const [editing, setEditing] = useState<string | null>(null)
  const finish = (mark: Mark, value: string, keep: boolean) => {
    setEditing(null)
    if (keep && value.trim() !== mark.label) onRename(mark.id, value)
  }
  const keys = (event: KeyboardEvent, mark: Mark) => {
    if (disabled) return
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); onRemove(mark.id) }
    else if (event.key === 'F2') { event.preventDefault(); setEditing(mark.id) }
  }
  return <div className="mark-layer">
    {marks.filter(mark => shown(mark.at)).map(mark => <div key={mark.id} className="clip-marker" style={{ left: `${pct(mark.at)}%`, ...(mark.color ? { color: mark.color } : {}) }}
      onPointerDown={event => event.stopPropagation()}>
      <button type="button" data-marker={mark.id} aria-label={`Marker ${mark.label || clock(mark.at)}`}
        title={`${mark.label || 'Marker'} · ${clock(mark.at)} (double click to rename, Alt click to remove)`}
        onClick={event => { if (event.altKey && !disabled) onRemove(mark.id); else onSeek(mark.at) }}
        onDoubleClick={() => { if (!disabled) setEditing(mark.id) }} onKeyDown={event => keys(event, mark)}>
        <span aria-hidden="true" />{mark.label && editing !== mark.id && <em>{mark.label}</em>}
      </button>
      {editing === mark.id && <input className="clip-marker-input" autoFocus defaultValue={mark.label} maxLength={60} aria-label="Marker name"
        onFocus={event => event.currentTarget.select()}
        onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') finish(mark, event.currentTarget.value, true); else if (event.key === 'Escape') finish(mark, '', false) }}
        onBlur={event => finish(mark, event.currentTarget.value, true)} />}
    </div>)}
  </div>
})
