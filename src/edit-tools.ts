import { addText, editDuration, isClip, isVisual, trackWords, type EditDocument } from './edit-doc.ts'
import { lockedChange } from './edit-render.ts'
import { recipes, styleDraft } from './edit-styles.ts'
import { tightenChanges, applyChanges } from './edit-ai.ts'

export const tools = [
  { name: 'Tighten speech', group: 'Audio', hint: 'Shorten pauses and remove filler words' },
  { name: 'Create a rough cut', group: 'Video', hint: 'Preview a shorter sequence' },
  { name: 'Reframe for social', group: 'Video', hint: 'Fit the sequence to a vertical canvas' },
  { name: 'Clean up dialogue', group: 'Audio', hint: 'Reduce noise during export' },
  { name: 'Highlight captions', group: 'Text', hint: 'Highlight spoken words in time' },
  { name: 'Write a title', group: 'Text', hint: 'Use the opening words of the selected shot' },
  { name: 'Balance music', group: 'Audio', hint: 'Lower backing tracks under speech' },
  { name: 'Match color', group: 'Video', hint: 'Copy the selected grade across shots' },
] as const
export type Tool = (typeof tools)[number]['name']

export function toolDraft(doc: EditDocument, tool: Tool, selected: string | null): EditDocument {
  const target = doc.items.find((i) => i.id === selected)
  const speech = doc.tracks.flatMap((t) => trackWords(doc, t.id))
  const video = doc.items.filter(isClip)
  if (!doc.items.length) throw Error('Add a clip to the timeline first.')
  let next = doc
  switch (tool) {
    case 'Tighten speech':
      if (!speech.length) throw Error('Transcribe your footage first.')
      next = applyChanges(doc, tightenChanges(doc))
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
      const { filter, intensity, warmth, brightness, contrast, saturation } = target.props
      next = {
        ...doc,
        items: doc.items.map((i) =>
          isVisual(i) ? { ...i, props: { ...i.props, filter, intensity, warmth, brightness, contrast, saturation } } : i,
        ),
      }
    }
  }
  if (lockedChange(doc, next)) throw Error('This change affects a locked track.')
  if (editDuration(next) <= 0 || JSON.stringify(next) === JSON.stringify(doc)) throw Error('No applicable changes found.')
  return next
}
