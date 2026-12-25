import { useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { Images } from 'lucide-react'
import type { EditDocument } from '../edit-doc.ts'
import type { TimelineSpot } from '../media-drag.ts'
import { pagePoint } from '../window-fit.ts'
import { mediaKindOf } from './edits-format.ts'
import { dropLabel, inNameOrder, spotAt } from './file-drop.ts'

type Props = {
  hidden: boolean
  doc: EditDocument | null
  /** Why files cannot be added now, or nothing. */
  blocked: string
  say: (text: string) => void
  add: (paths: string[], startTimeline?: boolean, spot?: TimelineSpot) => Promise<number | null>
  start: (paths: string[]) => void
}

const markLane = (lane: HTMLElement | null) => {
  document.querySelectorAll('.et-lane.drop-target').forEach(element => { if (element !== lane) element.classList.remove('drop-target') })
  lane?.classList.add('drop-target')
}

/** Settings or a dialog is on top, so a drop would change something out of sight. */
const covered = () => document.querySelector('.settings-page:not([hidden]), [aria-modal="true"], dialog[open]') !== null

/**
 * Files dragged in from the computer. On a track they land where they are let go; anywhere else they
 * join the edit's media, and with no edit open they start one. The desktop window reports the drag,
 * since the page itself never sees it on Windows.
 */
export function EditFileDrop(props: Props) {
  const [label, setLabel] = useState('')
  const live = useRef(props)
  live.current = props
  useEffect(() => {
    if (props.hidden || !isTauri()) return
    let disposed = false
    let held: string[] = []
    const clear = () => { held = []; markLane(null); setLabel('') }
    const drop = async (paths: string[], spot: TimelineSpot | null) => {
      const { doc, blocked, say, add, start } = live.current
      if (blocked) { say(blocked); return }
      if (!paths.some(mediaKindOf)) { say('Edits can use videos, sounds and pictures. None of those files is one.'); return }
      const files = inNameOrder(paths)
      if (!doc) { start(files); return }
      if (spot && doc.tracks.find(track => track.id === spot.track)?.locked) { say('Unlock this track before dropping files on it.'); return }
      const empty = !doc.items.length
      const added = await add(files, empty, spot ?? undefined)
      if (added && !spot && !empty) live.current.say(`Added ${added === 1 ? '1 file' : `${added} files`} to Media.`)
    }
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (disposed) return
      if (payload.type === 'leave' || covered()) { clear(); return }
      const over = spotAt(pagePoint(payload.position))
      if (payload.type === 'drop') { clear(); void drop(payload.paths, over?.spot ?? null); return }
      if (payload.type === 'enter') held = payload.paths
      const { doc, blocked } = live.current
      markLane(blocked ? null : over?.lane ?? null)
      setLabel(blocked || dropLabel(held, doc, over?.spot ?? null))
    })
    return () => { disposed = true; clear(); void listener.then(stop => stop()) }
  }, [props.hidden])
  return label ? <div className="edit-file-drop" role="status"><span><Images size={18} aria-hidden="true" /> {label}</span></div> : null
}
