import { useEffect, useRef } from 'react'
import { editDuration, type EditDocument } from '../edit-doc.ts'
import { markersOf } from '../edit-markers.ts'
import { JUMP_KEYS, jumpTime, ownsJumpKeys } from '../timeline-jump.ts'
import { actionForKey, keyOf, type Args } from '../edit-actions'
import { setEditHost } from '../edit-bridge'
import { isTextEditing } from '../playback-shortcut.ts'
import { ZOOM_STEP } from './edit-selection.ts'

type Keymap = Record<string, readonly string[]>

/**
 * The keyboard in Edits, and the bridge the command palette and the assistant use to run
 * editor actions. Both read the latest handlers through refs, so they subscribe only when
 * Edits is shown or hidden, or a preview or a word pick starts or ends.
 */
export function useEditKeys({ hidden, hasDoc, review, run, picked, keymap, context, runAsked, undo, redo, remove, selectAll, act, toggle, seek, pause, time, zoomBy, fit, toggleHelp }: {
  hidden: boolean
  hasDoc: boolean
  /** The proposal under review, if any; no keys work while one is open. */
  review: unknown
  /** True while a director preview is open; undo and redo wait for it. */
  run: boolean
  /** True while words are picked; Delete then cuts them instead of running the bound action. */
  picked: boolean
  keymap: Keymap
  context: () => { doc: EditDocument; time: number; selection: string[] }
  runAsked: (id: string, args?: Args) => boolean
  undo: () => void
  redo: () => void
  remove: () => void
  selectAll: () => void
  act: (id: string, args?: Args) => boolean
  toggle: () => void
  seek: (time: number) => void
  pause: () => void
  time: number
  zoomBy: (factor: number) => void
  fit: () => void
  toggleHelp: () => void
}) {
  const live = useRef({ runAsked, keymap, context })
  live.current = { runAsked, keymap, context }
  useEffect(() => {
    if (hidden || !hasDoc) return
    setEditHost({ context: () => live.current.context(), run: (id, args) => live.current.runAsked(id, args), get keymap() { return live.current.keymap } })
    return () => setEditHost(null)
  }, [hidden, hasDoc])
  const keys = useRef({ undo, redo, remove, selectAll, act, keymap, toggle, seek, pause, time, zoomBy, fit })
  keys.current = { undo, redo, remove, selectAll, act, keymap, toggle, seek, pause, time, zoomBy, fit }
  useEffect(() => {
    if (hidden||review) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (isTextEditing(target)||target?.closest("input,select")) return
      const state = keys.current
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
        event.preventDefault()
        if(run)return
        if (key === 'y' || event.shiftKey) state.redo(); else state.undo()
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        if (key === '+' || key === '=') { event.preventDefault(); state.zoomBy(ZOOM_STEP); return }
        if (key === '-' || key === '_') { event.preventDefault(); state.zoomBy(1 / ZOOM_STEP); return }
        if (key === 'a' && !event.shiftKey && !target?.closest('[role="dialog"]')) { event.preventDefault(); state.selectAll(); return }
        if (key === '0') { event.preventDefault(); state.fit(); return }
      }
      const bound = actionForKey(keyOf(event), state.keymap)
      if (bound && !(bound.id === 'delete' && picked) && !target?.closest(key.length === 1 && !event.ctrlKey && !event.metaKey ? 'button, select' : 'select')) {
        event.preventDefault()
        if (bound.id === 'delete') state.remove(); else state.act(bound.id)
        return
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (key === 'delete' || key === 'backspace') { event.preventDefault(); state.remove() }
      else if (key === '?' && !target?.closest('select')) { event.preventDefault(); toggleHelp() }
      else if (event.key === ' ' && !target?.closest('button, select, a, [role="tab"]')) { event.preventDefault(); if (!event.repeat) state.toggle() }
      else if (key === 'arrowleft' || key === 'arrowright') {
        if (target?.closest('input, select')) return
        event.preventDefault()
        state.seek(state.time + (key === 'arrowleft' ? -1 : 1) * (event.shiftKey ? 5 : 1))
      } else if (Object.hasOwn(JUMP_KEYS, key) && !event.shiftKey && !event.defaultPrevented && !ownsJumpKeys(target)) {
        event.preventDefault()
        const { doc } = live.current.context()
        const to = jumpTime(JUMP_KEYS[key], state.time, editDuration(doc), doc.items.flatMap(item => [item.start, item.start + item.length]), markersOf(doc).map(marker => marker.at))
        if (to !== null) { state.pause(); state.seek(to) }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hidden,review,run,picked])
}
