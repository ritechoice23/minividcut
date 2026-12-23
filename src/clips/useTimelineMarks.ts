// Marks on the timeline: adding, removing, renaming and clearing them, and stepping between them.
import { activeTime } from '../editor-store'
import { addMark, removeMark, stepMark, updateMark } from '../shared/marks'
import { recordEdit } from './edit-actions'
import { setMarks } from './editor-shared'
import { seek } from './playback-actions'
import { setEditStatus } from './ui-store'
import { selectDuration, useSession } from './session-store'
import { useClipDocument } from './document-store'

export type TimelineMarksContext = {
  markShown: (at: number) => boolean
}

export function useTimelineMarks(context: TimelineMarksContext) {
  const { markShown } = context
  const duration = useSession(selectDuration)
  const loading = useSession(state => state.loading)
  const source = useSession(state => state.source)
  const marks = useClipDocument(state => state.marks)
  const addMarkAt = (at: number) => {
    if (!source || loading) return
    const next = addMark(marks, Math.max(0, Math.min(duration, at)))
    if (next === marks) { setEditStatus('There is already a marker here.'); return }
    recordEdit()
    setMarks([...next])
    setEditStatus('Marker added.')
  }
  const removeMarkId = (id: string) => {
    const next = removeMark(marks, id)
    if (next === marks) return
    recordEdit()
    setMarks([...next])
    setEditStatus('Marker removed.')
  }
  const renameMark = (id: string, label: string) => {
    const next = updateMark(marks, id, { label })
    if (next === marks) return
    recordEdit()
    setMarks([...next])
  }
  const clearAllMarks = () => {
    if (!marks.length) return
    recordEdit()
    setMarks([])
    setEditStatus('Markers cleared.')
  }
  const stepMarkFrom = (back: boolean) => {
    const found = stepMark(marks.filter(mark => markShown(mark.at)), activeTime(), back)
    if (found) seek(found.at)
    else setEditStatus(back ? 'No marker before the playhead.' : 'No marker after the playhead.')
  }
  return { addMarkAt, removeMarkId, renameMark, clearAllMarks, stepMarkFrom }
}
