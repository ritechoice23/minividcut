import { addMedia, newEdit, placeMedia, type EditDocument } from './edit-doc.ts'
import type { HandoffFile } from './edit-handoff.ts'
import { addMarker } from './edit-markers.ts'

/** A finished recording as a new edit: its own shape, on the timeline, with each marked moment as a marker. */
export function editFromRecording(input: { id: string; now: number }, file: HandoffFile, marks: readonly number[]): EditDocument {
  const doc = newEdit({ ...input, name: file.name.replace(/\.[^.]+$/, '') })
  const media = addMedia({ ...doc, format: file.width >= file.height ? 'landscape' : 'portrait' }, file)
  const placed = media && placeMedia(media.doc, media.id, { track: doc.tracks[0].id, start: 0 })
  if (!placed) throw Error('The recording could not be placed on the timeline.')
  return marks.filter(at => at >= 0 && at < file.duration).reduce((next, at, index) => addMarker(next, at, `Moment ${index + 1}`), placed.doc)
}
