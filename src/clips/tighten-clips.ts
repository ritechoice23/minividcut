// Cuts the dead air and filler words out of clips, using the words already heard and the sound itself.
// A clip stays one object: what remains becomes its segments, so it exports joined.

import type { CaptionCue } from '../captions'
import { clipSegments, withSegments, type Clip } from '../clip'
import { hearFile } from '../hearing'
import { songsKept, tightenCuts, cutTotal, removeCuts, wordsIn } from '../tighten'
import { clipDocument } from './document-store'
import { recordEdit } from './edit-actions'
import { setClips, setSelectedId } from './editor-shared'
import { exportStore, lockedClips } from './export-store'
import { stopSequence } from './playback-actions'
import { session, videoElement } from './session-store'
import { setClipPreview, setEditStatus, setNotice } from './ui-store'

let listening = false

export async function tightenClips(targets: readonly Clip[], transcript: readonly CaptionCue[]) {
  const source = session.getState().source
  if (!source || listening) return
  const ids = new Set(targets.map(clip => clip.id))
  // The clips may change or be exported while the sound is measured, so they are read again afterwards.
  const chosen = () => { const busy = lockedClips(exportStore.getState().exportBatch); return clipDocument.getState().clips.filter(clip => ids.has(clip.id) && !busy.has(clip.id)) }
  if (!chosen().some(clip => wordsIn(transcript, clip).length)) {
    setNotice('MiniVidCut needs to hear the words first. Show what is said on the timeline, or let captions finish, then try again.')
    return
  }
  listening = true
  setNotice('')
  setEditStatus('Listening for pauses and singing…')
  const heard = await hearFile(source, transcript).finally(() => { listening = false })
  if (session.getState().source?.path !== source.path) return
  setEditStatus('')
  const clips = chosen()
  const kept = songsKept(heard, clips.flatMap(clipSegments))
  const changed = clips.flatMap(clip => {
    const cuts = clipSegments(clip).flatMap(segment => tightenCuts(transcript, segment, heard))
    const next = cuts.length ? withSegments(clip, removeCuts(clipSegments(clip), cuts), source.duration) : null
    return next ? [{ clip, cuts, next }] : []
  })
  if (!changed.length) {
    setNotice(['No long pauses or filler words to remove.', kept].filter(Boolean).join(' '))
    return
  }
  recordEdit()
  videoElement.current?.pause()
  stopSequence()
  setClipPreview(null)
  const byId = new Map(changed.map(plan => [plan.clip.id, { ...plan.next, transcriptEdited: true }]))
  setClips(items => items.map(item => byId.get(item.id) ?? item))
  setSelectedId(null)
  const removed = changed.reduce((total, plan) => total + cutTotal(plan.cuts), 0)
  setEditStatus([`Removed ${removed.toFixed(1)}s of pauses and fillers from ${changed.length} ${changed.length === 1 ? 'clip' : 'clips'}.`, kept, 'Undo brings them back.'].filter(Boolean).join(' '))
}
