import { addText, mediaById, setMediaTranscript, type EditDocument, type Item, type Media } from './edit-doc.ts'
import { titles } from './edit-properties.ts'
import { setProps } from './edit-render.ts'
import type { CaptionCue } from './captions.ts'

export function importedSpeech(previous: EditDocument | null, next: EditDocument) {
  return next.media.filter(media => media.kind !== 'image' && media.duration > 0 && !media.transcript.length &&
    !previous?.media.some(old => old.id === media.id && old.path === media.path))
}

export function sameSource(doc: EditDocument | null, edit: string, source: Media) {
  const media = doc?.id === edit && mediaById(doc, source.id)
  return !!media && media.path === source.path && media.duration === source.duration &&
    media.modified === source.modified && !media.transcript.length
}

export function attachSpeech(doc: EditDocument, edit: string, source: Media, cues: CaptionCue[]) {
  return cues.length && sameSource(doc, edit, source) ? setMediaTranscript(doc, source.id, cues) : doc
}

export function placeTitle(doc: EditDocument, style: string, where: { track: string; start: number }) {
  if (!titles.includes(style) || !Number.isFinite(where.start) || !doc.tracks.some(t => t.id === where.track && !t.locked)) return null
  const added = addText(doc, where, 'Your title')
  return added && { id: added.id, doc: setProps(added.doc, added.id, { title: style }) }
}

const panels = {
  clip: ['Transform', 'Color', 'Effects', 'Audio', 'Timing'],
  image: ['Transform', 'Color', 'Effects', 'Timing'],
  audio: ['Audio', 'Timing'],
  text: ['Text', 'Transform', 'Timing'],
  shape: ['Shape', 'Transform', 'Timing'],
  layer: ['Effects', 'Transform', 'Timing'],
} as const
export type InspectorTab = typeof panels[keyof typeof panels][number]
export const inspectorTabs = (kind: Item['kind']): readonly InspectorTab[] => panels[kind]
