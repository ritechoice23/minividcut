import { Check, Circle, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import type { MouseEvent } from 'react'
import type { MenuState } from '../ContextMenu'
import type { EditDocument } from '../edit-doc.ts'
import { setMarkerState, updateMarker } from '../edit-markers.ts'
import type { MarkState } from '../shared/marks.ts'

/** What can be done with a marker: name it, hand it to the assistant as a request, or approve what was done. */
export function markerMenu(event: MouseEvent, id: string, { doc, apply, remove }: {
  doc: () => EditDocument | null
  apply: (next: EditDocument, label: string) => unknown
  remove: (id: string) => void
}): MenuState {
  const marker = doc()?.markers?.find(entry => entry.id === id)
  if (!marker) return null
  const change = (label: string, next: (from: EditDocument) => EditDocument) => () => { const from = doc(); if (from) apply(next(from), label) }
  const state = (label: string, to?: MarkState) => change(label, from => setMarkerState(from, id, to))
  const name = (then: (from: EditDocument) => EditDocument = from => from) => () => {
    const label = window.prompt(marker.state || !marker.label ? 'What should happen here?' : 'Marker name', marker.label)
    const from = doc()
    if (label !== null && from) apply(then(updateMarker(from, id, { label })), 'Marker')
  }
  return { x: event.clientX, y: event.clientY, title: marker.label || 'Marker', items: [
    marker.state === 'ready'
      ? { label: 'Approve', icon: <Check size={14} />, run: state('Approve', 'approved') }
      : { label: 'Ask for a change here', icon: <Circle size={14} />, disabled: marker.state === 'todo', run: marker.label ? state('Ask for a change', 'todo') : name(from => setMarkerState(from, id, 'todo')) },
    ...(marker.state === 'ready' || marker.state === 'approved' ? [{ label: 'Not right yet', icon: <RotateCcw size={14} />, run: name(from => setMarkerState(from, id, 'todo')) }] : []),
    ...(marker.state ? [{ label: 'Make it an ordinary marker', run: state('Marker') }] : []),
    { label: 'Rename', icon: <Pencil size={14} />, run: name() },
    'separator',
    { label: 'Remove', icon: <Trash2 size={14} />, danger: true, run: () => remove(id) },
  ] }
}
