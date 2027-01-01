import { addText, editDuration, isClip, isVisual, trackWords, type EditDocument } from './edit-doc.ts'
import { lockedChange } from './edit-render.ts'
import { recipes, styleDraft } from './edit-styles.ts'
import { tightenChanges, applyChanges, type HeardMedia } from './edit-ai.ts'

/** The tool shelf, in the order the design lists it. `popular` is the front page. */
export const tools = [
  { name: 'Tighten speech', group: 'Audio', icon: 'scissors', popular: 1, hint: 'Cut fillers and long pauses, and keep singing whole' },
  { name: 'Create a rough cut', group: 'Video', icon: 'clapper', popular: 2, hint: 'Adjust pacing and transitions on the timeline' },
  { name: 'Reframe for social', group: 'Video', icon: 'frame', popular: 3, hint: 'Switch the current edit to 9:16' },
  { name: 'Clean up dialogue', group: 'Audio', icon: 'waves', popular: 4, hint: 'Reduce noise, echo and uneven volume' },
  { name: 'Highlight captions', group: 'Text', icon: 'captions', popular: 5, hint: 'Time words and fit lines to the frame' },
  { name: 'Write a title', group: 'Text', icon: 'type', hint: 'Use the opening words of the selected shot' },
  { name: 'Balance music', group: 'Audio', icon: 'music', hint: 'Lower backing tracks under speech' },
  { name: 'Match color', group: 'Video', icon: 'palette', hint: 'Copy the selected grade across shots' },
] as const
export type Tool = (typeof tools)[number]['name']

export function toolDraft(doc: EditDocument, tool: Tool, selected: string | null, heard?: HeardMedia): EditDocument {
  const target = doc.items.find((i) => i.id === selected)
  const speech = doc.tracks.flatMap((t) => trackWords(doc, t.id))
  const video = doc.items.filter(isClip)
  if (!doc.items.length) throw Error('Add a clip to the timeline first.')
  let next = doc
  switch (tool) {
    case 'Tighten speech':
      if (!speech.length) throw Error('Transcribe your footage first.')
      next = applyChanges(doc, tightenChanges(doc, heard))
      break
    case 'Create a rough cut':
      next = styleDraft(doc, recipes[0], ['Pacing', 'Transitions'])
      break
    case 'Reframe for social':
      next = { ...doc, format: 'portrait' }
      break
    case 'Clean up dialogue':
      next = {
        ...doc,
        items: doc.items.map((i) =>
          isClip(i) || (i.kind === 'audio' && i.id === selected) ? { ...i, props: { ...i.props, enhance: true } } : i,
        ),
      }
      break
    case 'Highlight captions':
      if (!speech.length) throw Error('Transcribe your footage first.')
      next = { ...doc, items: doc.items.map((i) => (isClip(i) ? { ...i, props: { ...i.props, caption: 'Highlight' } } : i)) }
      break
    case 'Write a title': {
      const clip = target && isClip(target) ? target : video[0]
      if (!clip) throw Error('Select video with a transcript.')
      const text = trackWords(doc, clip.track)
        .filter((w) => w.start >= clip.start && w.end <= clip.start + clip.length)
        .slice(0, 7)
        .map((w) => w.text.trim())
        .join(' ')
      if (!text) throw Error('No words in this shot. Transcribe it first.')
      next = addText(doc, clip, text, Math.min(clip.length, 3))?.doc ?? doc
      break
    }
    case 'Balance music':
      if (!speech.length) throw Error('Transcribe the voice track first.')
      next = styleDraft(doc, recipes[0], ['Mix'])
      break
    case 'Match color': {
      if (!target || !isVisual(target) || !target.props) throw Error('Select a graded picture first.')
      const { filter, intensity, warmth, brightness, contrast, saturation, grade, roomGrade } = target.props
      next = {
        ...doc,
        items: doc.items.map((i) =>
          isVisual(i) && !i.props?.tuck && !i.by?.part.startsWith('fixed:') ? { ...i, props: { ...i.props, filter, intensity, warmth, brightness, contrast, saturation, grade, roomGrade: i.props?.behind ? roomGrade : undefined } } : i,
        ),
      }
    }
  }
  if (lockedChange(doc, next)) throw Error('This change affects a locked track.')
  if (editDuration(next) <= 0 || JSON.stringify(next) === JSON.stringify(doc)) throw Error('No applicable changes found.')
  return next
}
