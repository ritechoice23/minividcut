// What an edit style looks like, as a tiny edit of its own. The same code that styles a real edit
// styles this one, and the same renderer draws it, so a sample cannot promise something else.

import { addMedia, addText, mediaById, newEdit, TRANSITIONS, EFFECTS, type EditDocument, type EditFormat } from './edit-doc.ts'
import { mediaUrl } from './edit-url.ts'
import { recipes, styleDraft, type Recipe } from './edit-styles.ts'
import { hasArt, styleArt } from './style-art.ts'

/** The picture a style is shown with: its own, or for a saved one that of the style it came from. */
export function artName(recipe: Recipe): string {
  if (recipe.art && hasArt(recipe.art)) return recipe.art
  if (hasArt(recipe.name)) return recipe.name
  return recipes.find(entry => entry.filter === recipe.filter)?.name ?? recipes[0].name
}

export type Sample = {
  doc: EditDocument; seconds: number
  /** The moment shown while it is still: the title and words are up. */
  still: number
  /** The picture of each shot. */
  pictures: ReadonlyMap<string, string>
}

/** `format` is only the shape it is shown in: a style works on both and does not choose one. */
export function styleSample(recipe: Recipe, format: EditFormat = 'landscape'): Sample {
  const art = styleArt(artName(recipe))
  // A quick style must feel quick and a slow one slow, without waiting half a minute for a cut.
  const length = Math.min(3, Math.max(0.9, 0.6 + recipe.shot * 0.3))
  let doc: EditDocument = { ...newEdit({ id: 'style-sample', name: art.title, now: 0 }), format }
  const pictures = new Map<string, string>()
  const track = doc.tracks[0].id
  art.pictures.forEach((picture, at) => {
    const words = art.lines[Math.min(at, 1)]
    const added = addMedia(doc, {
      kind: 'video', path: `style:${at}`, name: art.title, duration: length, width: 640, height: 360,
      transcript: at < 2 ? [{ start: 0.1, end: length - 0.1, text: words }] : [],
    })
    if (!added) return
    const id = `shot${at}`
    pictures.set(id, picture)
    doc = { ...added.doc, items: [...added.doc.items, { id, kind: 'clip', media: added.id, track, start: at * length, sourceStart: 0, length, effects: [] }] }
  })
  doc = addText(doc, { track: doc.tracks.at(-1)!.id, start: 0.15 }, art.title, Math.min(length * 1.4, 2.4))?.doc ?? doc
  const styled = styleDraft(doc, recipe, ['Transitions', 'Titles', 'Color', 'Zoom', 'Captions', ...(recipe.fixed?.length ? ['Fixed items' as const] : [])])
  // A logo the style brings is a file of its own.
  for (const item of styled.items) if (item.kind === 'image' && !pictures.has(item.id)) pictures.set(item.id, mediaUrl(mediaById(styled, item.media)!.path))
  return { doc: styled, seconds: length * 3, still: Math.min(length - 0.15, 0.8), pictures }
}

const letters: Record<string, string> = { Uppercase: 'all capitals', Lowercase: 'all lowercase', 'Title case': 'title case' }

/** What a style does, in the words of someone who does not edit for a living. */
export function styleDetails(recipe: Recipe): { label: string; value: string }[] {
  const shot = +recipe.shot.toFixed(1)
  const effect = EFFECTS.find(entry => entry.kind === recipe.effect)
  return [
    { label: 'Pace', value: `${recipe.shot <= 3 ? 'Quick' : recipe.shot <= 7 ? 'Steady' : 'Unhurried'}: a new shot about every ${shot} ${shot === 1 ? 'second' : 'seconds'}${recipe.beats ? ', on the beat of your music' : ''}` },
    { label: 'Between shots', value: TRANSITIONS.find(entry => entry.kind === recipe.transition)?.label ?? 'Straight cuts' },
    { label: 'Titles', value: recipe.title },
    { label: 'Captions', value: [recipe.caption, recipe.caption !== 'Off' && letters[recipe.captionSet?.captionCase ?? 'As written']].filter(Boolean).join(', ') },
    { label: 'Color', value: [recipe.filter, recipe.grade && 'graded', recipe.roomGrade && 'its own background colors', recipe.match && 'faces matched to the approved look'].filter(Boolean).join(', ') || 'As filmed' },
    ...(recipe.zoom ? [{ label: 'Movement', value: recipe.zoom.to > 100 ? 'Closer on every other shot' : 'Drifts closer' }] : []),
    ...(recipe.voice || recipe.music ? [{ label: 'Sound', value: [recipe.voice && 'studio voice', recipe.music && `music at ${recipe.music.gain} dB`, recipe.music?.ending && 'its ending on the last shot'].filter(Boolean).join(', ') }] : []),
    ...(effect ? [{ label: 'Effect', value: effect.label }] : []),
    ...(recipe.fixed?.length ? [{ label: 'In every video', value: recipe.fixed.map(entry => entry.kind === 'text' ? entry.text : entry.kind === 'shade' ? 'a shade for words' : entry.file).join(', ') }] : []),
    { label: 'Shape', value: 'Tall and wide. Your edit keeps its shape' },
    ...(recipe.total ? [{ label: 'Length', value: `Aims for about ${recipe.total} seconds` }] : []),
  ]
}
