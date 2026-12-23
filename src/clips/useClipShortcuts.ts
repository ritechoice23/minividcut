// Keyboard shortcuts in Clips: what each key action does, and the listeners that run them.
// The listeners read the latest state through a ref, so they are attached once.
import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { Range } from '../clip'
import { CLIP_ACTIONS, clipKeyOf } from '../clip-actions'
import type { Draft } from '../clip-draft'
import { activeTime } from '../editor-store'
import { isPlaybackShortcut, isTextEditing } from '../playback-shortcut'
import type { Preferences } from '../preferences'
import { actionForKey, needsFreeTyping } from '../shared/keys'
import type { Panel } from './editor-shared'
import { useSession } from './session-store'

export type ClipShortcutsContext = {
  addClip: () => void
  addMarkAt: (at: number) => void
  askInput: RefObject<HTMLInputElement | null>
  captionsOpen: boolean
  chooseVideo: (draft?: Draft) => Promise<void>
  closeCaptions: () => void
  editBoundary: (side: keyof Range, value: number, original?: Range) => boolean
  exportLock: RefObject<boolean>
  exportOpen: boolean
  paletteOpen: boolean
  preferences: Preferences
  redoEdit: () => void
  seekPlayback: (offset: number) => void
  setExportChecked: Dispatch<SetStateAction<Set<number> | null>>
  setExportOpen: Dispatch<SetStateAction<boolean>>
  setMomentsOpen: Dispatch<SetStateAction<boolean>>
  setPaletteOpen: Dispatch<SetStateAction<boolean>>
  setPanel: (next: Panel | ((current: Panel) => Panel)) => void
  setShortcuts: Dispatch<SetStateAction<boolean>>
  settingsOpen: boolean
  shortcuts: boolean
  timelineZoom: number
  togglePlay: () => void
  undoEdit: () => void
  zoomTimelineTo: (requested: number) => void
}

export function useClipShortcuts(context: ClipShortcutsContext) {
  const {
    addClip, addMarkAt, askInput, captionsOpen, chooseVideo, closeCaptions, editBoundary, exportLock, exportOpen,
    paletteOpen, preferences, redoEdit, seekPlayback, setExportChecked, setExportOpen, setMomentsOpen, setPaletteOpen,
    setPanel, setShortcuts, settingsOpen, shortcuts, timelineZoom, togglePlay, undoEdit, zoomTimelineTo,
  } = context
  const source = useSession(state => state.source)
  const loading = useSession(state => state.loading)
  // What each key action in CLIP_ACTIONS does. The key handler has already checked the key, the tab and that a video is ready.
  const runClipAction = (id: string, event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null
    switch (id) {
      case 'open': void chooseVideo(); break
      case 'export':
        if (!exportLock.current) setExportChecked(null)
        setExportOpen(true)
        break
      case 'find':
        event.preventDefault()
        setMomentsOpen(true)
        askInput.current?.focus()
        break
      case 'mark-in': editBoundary('start', activeTime()); break
      case 'mark-out': editBoundary('end', activeTime()); break
      case 'add-clip':
        if (!event.repeat && !target?.closest('button, a, input, select, textarea')) addClip()
        break
      case 'add-marker':
        if (event.repeat) break
        event.preventDefault()
        addMarkAt(activeTime())
        break
      case 'seek-back': case 'seek-forward': case 'seek-back-5': case 'seek-forward-5':
        if (target?.closest('input[type="range"]')) break
        event.preventDefault()
        seekPlayback((id.includes('back') ? -1 : 1) * (id.endsWith('5') ? 5 : 1))
        break
      case 'zoom-in': zoomTimelineTo(timelineZoom * 2); break
      case 'zoom-out': zoomTimelineTo(timelineZoom / 2); break
      case 'zoom-fit': zoomTimelineTo(1); break
    }
  }

  // State used by the global shortcuts is read through a ref so the listeners
  // are attached once instead of being replaced on every render.
  const shortcutState = useRef({
    captionsOpen, settingsOpen, shortcuts, source, loading, timelineZoom,
    closeCaptions, chooseVideo, zoomTimelineTo, editBoundary, seekPlayback, addClip, togglePlay,
    undoEdit, redoEdit, paletteOpen, exportOpen, runClipAction, keymap: preferences.clipKeys,
  })
  shortcutState.current = {
    captionsOpen, settingsOpen, shortcuts, source, loading, timelineZoom,
    closeCaptions, chooseVideo, zoomTimelineTo, editBoundary, seekPlayback, addClip, togglePlay,
    undoEdit, redoEdit, paletteOpen, exportOpen, runClipAction, keymap: preferences.clipKeys,
  }
  useEffect(() => {
    const shortcutsHandler = (event: KeyboardEvent) => {
      const state = shortcutState.current
      const key = event.key.toLowerCase()
      const target = event.target instanceof Element ? event.target : null
      if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'k') {
        event.preventDefault()
        setPaletteOpen(open => !open)
        return
      }
      if (document.querySelector('.settings-page:not([hidden]), .edits-view:not([hidden]), .rec-view:not([hidden])') || state.paletteOpen || state.exportOpen) return

      if (event.key === 'Escape') {
        if (document.querySelector('.activity-panel:popover-open')) return
        if (state.captionsOpen && target?.closest('#caption-editor') && !target.closest('input, select, textarea')) state.closeCaptions()
        setShortcuts(false)
        setMomentsOpen(false)
        if (!target?.closest('input, select, textarea')) setPanel(current => current === 'videos' ? 'videos' : null)
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
        if (isTextEditing(target)) return
        event.preventDefault()
        if (key === 'y' || event.shiftKey) state.redoEdit()
        else state.undoEdit()
        return
      }
      // Everything else is an action from the Clips list, with the person's own keys over the defaults.
      const pressed = clipKeyOf(event)
      const bound = actionForKey(CLIP_ACTIONS, pressed, state.keymap)
      if (!bound) return
      const plain = needsFreeTyping(pressed)
      // A plain key is left alone while typing, while the shortcut list is open and while another tab is showing.
      if (plain && (isTextEditing(target) || (state.shortcuts && bound.id !== 'find') || !document.querySelector('main.workspace:not([hidden])'))) return
      if (!plain) event.preventDefault()
      if (bound.needs !== 'none' && !(state.source && (bound.needs === 'source' || !state.loading))) return
      state.runClipAction(bound.id, event)
    }
    const playbackShortcut = (event: KeyboardEvent) => {
      const state = shortcutState.current
      if (!isPlaybackShortcut(event,
        { hasSource: Boolean(state.source) && !document.querySelector('.edits-view:not([hidden]), .rec-view:not([hidden])'), settingsOpen: state.settingsOpen, shortcutsOpen: state.shortcuts || state.paletteOpen || state.exportOpen },
        event.target instanceof Element ? event.target : null,
        selector => document.querySelector(selector))) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) state.togglePlay()
    }
    window.addEventListener('keydown', playbackShortcut, true)
    window.addEventListener('keydown', shortcutsHandler)
    return () => {
      window.removeEventListener('keydown', playbackShortcut, true)
      window.removeEventListener('keydown', shortcutsHandler)
    }
  }, [])
}
