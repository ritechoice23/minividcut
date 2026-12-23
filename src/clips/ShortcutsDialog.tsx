// The keyboard shortcuts list for Clips, opened with ?.
import { X } from 'lucide-react'
import { Key } from './editor-shared'

export type ShortcutsDialogProps = {
  open: boolean
  onClose: () => void
  /** Each action's name and its keys. */
  shortcuts: readonly (readonly [string, string])[]
}

export function ShortcutsDialog({ open, onClose, shortcuts }: ShortcutsDialogProps) {
  if (!open) return null
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section className="shortcut-dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={event => event.stopPropagation()}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
        <div className="section-title"><h2 className="display-title">Keyboard shortcuts</h2><button autoFocus className="icon-button" aria-label="Close shortcuts" onClick={onClose}><X size={18} /></button></div>
        <dl>{shortcuts.map(([label, key]) =>
          <div key={label}><dt>{label}</dt><dd><Key>{key}</Key></dd></div>)}</dl>
      </section>
    </div>
  )
}
