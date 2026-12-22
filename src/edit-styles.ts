import {
  addText,
  mediaById,
  editDuration,
  isClip,
  isVisual,
  rippleDelete,
  trackWords,
  type EditDocument,
  type TransitionKind,
  type EffectKind,
} from './edit-doc.ts'
import { lockedChange } from './edit-render.ts'

export type Recipe = {
  version:1
  name: string
  category: string
  shot: number
  transition: TransitionKind
  filter: string
  title: string
  caption: string
  portrait?: boolean
  /** Cuts are nudged onto the beat of the music when its beats can be found. */
  beats?: boolean
  /** Total length in seconds to aim for when nobody asks for one. */
  total?: number
  /** A second title is added near the end. */
  closing?: boolean
  /** An effect put on the footage with the colour. */
  effect?: EffectKind
  /** The style whose picture a saved one is shown with. */
  art?: string
}
const extras: Record<string, Partial<Recipe>> = {
  'Travel film': { beats: true, total: 30, closing: true, effect: 'vignette' },
  'Beat sync': { beats: true },
  'Fast cuts': { beats: true, effect: 'punch-in' },
  'Quiet moments': { effect: 'slow-zoom' },
  'Gameplay montage': { effect: 'punch-in' },
  'Motivational speech': { effect: 'vignette' },
}
export const recipes: Recipe[] = [
  ['Travel film', 'Travel', 4.5, 'crossfade', 'Golden hour', 'Editorial', 'Serif'],
  ['Beat sync', 'Social', 2, 'swipe', 'Vivid', 'Motion', 'Highlight'],
  ['Documentary', 'Story', 12, 'dip-black', 'Nordic', 'Lower third', 'Soft box'],
  ['Daily vlog', 'Travel', 6, 'push', 'Airy', 'Journal', 'Minimal'],
  ['Fast cuts', 'Social', 1.5, 'quick-zoom', 'Vivid', 'Bold', 'Bold yellow'],
  ['Quiet moments', 'Travel', 10, 'crossfade', 'Faded film', 'Editorial', 'Minimal'],
  ['Podcast studio', 'Story', 15, 'crossfade', 'Nordic', 'Lower third', 'Highlight'],
  ['Vertical pop', 'Social', 3, 'swipe', 'Vivid', 'Highlight', 'Word by word', true],
  ['Talking head', 'Story', 20, 'crossfade', 'Airy', 'Lower third', 'Soft box'],
  ['Product showcase', 'Social', 4, 'iris', 'Deep sea', 'Callout', 'Minimal'],
  ['Educational tutorial', 'Story', 30, 'push', 'Airy', 'Typewriter', 'Soft box'],
  ['Gameplay montage', 'Social', 3, 'quick-zoom', 'Vivid', 'Motion', 'Bold yellow'],
  ['Motivational speech', 'Social', 5, 'blur', 'Amber', 'Bold', 'Highlight', true],
].map(([name, category, shot, transition, filter, title, caption, portrait]) => ({
  ...extras[String(name)],
  version:1,
  name: String(name),
  category: String(category),
  shot: Number(shot),
  transition: transition as TransitionKind,
  filter: String(filter),
  title: String(title),
  caption: String(caption),
  portrait: !!portrait,
}))

export const groups = ['Pacing', 'Transitions', 'Titles', 'Color', 'Captions', 'Mix', 'Portrait'] as const
export type Group = (typeof groups)[number]
export function styleGroups(doc: EditDocument, r: Recipe): Group[] {
  const visual = doc.items.filter(isVisual)
  const speech = doc.tracks.some((t) => trackWords(doc, t.id).length)
  return groups.filter((g) => {
    switch (g) {
      case 'Pacing':
        return visual.some((i) => i.length > r.shot + 0.04)
      case 'Transitions':
        return visual.some((a) => visual.some((b) => b.track === a.track && Math.abs(b.start + b.length - a.start) < 0.001))
      case 'Titles':
        return doc.items.some((i) => i.kind === 'text' && !i.props?.sticker) || visual.length > 0
      case 'Captions':
        return speech
      case 'Mix':
        return doc.items.some((i) => i.kind === 'audio')
      case 'Portrait':
        return !!r.portrait && doc.format !== 'portrait'
      default:
        return visual.length > 0
    }
  })
}

// Cut only at safe gaps when there is speech and keep the other lanes in sync.
export function styleDraft(doc: EditDocument, recipe: Recipe, picks: readonly Group[], target?: number, visualIds?: ReadonlySet<string>) {
  const has = (key: Group) => picks.includes(key)
  if(recipe.version!==1||!Number.isFinite(recipe.shot)||recipe.shot<.5||recipe.shot>30)throw Error('Unsupported style')
  let next = doc
  const primary=doc.tracks.find(t=>doc.items.some(i=>i.track===t.id&&isVisual(i)))
  const shots = doc.items
    .filter(isVisual)
    .filter((i) => i.track === primary?.id)
    .sort((a, b) => b.start - a.start)
  const music=doc.items.filter(i=>i.kind==='audio'&&!mediaById(doc,i.media)?.transcript.length)
  if (has('Pacing') && shots.length) {
    const words = doc.tracks.flatMap((t) => trackWords(doc, t.id))
    const desired=target??(recipe.total??recipe.shot*shots.length)
    const length=Math.max(.5,desired/shots.length)
    for(const shot of shots) {
      const end = shot.start + shot.length
      if (shot.length - length <= 0.04) continue
      if (words.some((w) => w.start < end && w.end > shot.start + length)) continue
      next = rippleDelete(next, { start: shot.start + length, end })
    }
  }
  if(has('Pacing')&&music.length){
    // Keep the soundtrack continuous when removing time from several shots.
    const content=next.items.filter(i=>i.kind!=='audio'||mediaById(doc,i.media)?.transcript.length)
    const finish=Math.max(0,...content.map(i=>i.start+i.length))
    next={...next,items:[...content,...music.filter(i=>i.start+.04<=finish).map(i=>({...i,length:Math.min(i.length,finish-i.start)}))]}
  }
  if (has('Titles') && !next.items.some((i) => i.kind === 'text' && !i.props?.sticker) && editDuration(next) >= 0.2) {
    next = addText(next, { track: next.tracks.at(-1)!.id, start: 0 }, doc.name, Math.min(3, editDuration(next)))?.doc ?? next
  }
  if(has('Titles')&&recipe.closing&&editDuration(next)>=12&&next.items.filter(i=>i.kind==='text'&&!i.props?.sticker).length===1){
    const second=addText(next,{track:next.tracks.at(-1)!.id,start:editDuration(next)-2.5},doc.name,2.5)
    if(second&&editDuration(second.doc)<=editDuration(next)+.001)next=second.doc
  }
  const captioned = recipe.caption !== 'Off' && next.items.some((i) => isClip(i) && i.props?.caption !== 'Off' && mediaById(next, i.media)?.transcript.length)
  const items = next.items.map((item) => {
    let i = item
    const props = { ...i.props }
    if (i.kind === 'audio' && has('Mix')&&!mediaById(doc,i.media)?.transcript.length)
      Object.assign(props, { duck: true, fadeIn: 0.4, fadeOut: Math.min(2, i.length / 2), gain: -6 })
    if (i.kind === 'text' && !props.sticker && has('Titles'))
      Object.assign(props, { title: recipe.title, animation: 'Fade' },
        // A lower third sits where captions go, so it moves up when there are words to show.
        captioned && recipe.title === 'Lower third' && !props.y ? { y: -14 } : {})
    if (isVisual(i)) {
      if(visualIds&&!visualIds.has(i.id))return i
      if (has('Color')) Object.assign(props, { filter: recipe.filter, intensity: 80 })
      if (has('Color') && recipe.effect && (i.kind === 'clip' || i.kind === 'image') && !i.effects.includes(recipe.effect)) {
        i = { ...i, effects: [...i.effects, recipe.effect] }
      }
      if (has('Captions') && isClip(i)) props.caption = recipe.caption
      if (
        has('Transitions') &&
        i.length >= 0.2 &&
        next.items.some((b) => isVisual(b) && b.track === i.track && Math.abs(b.start + b.length - i.start) < 0.001)
      ) {
        return { ...i, props, transition: { kind: recipe.transition, length: Math.min(0.4, i.length / 2) } }
      }
    }
    return Object.keys(props).length ? { ...i, props } : i
  })
  const draft: EditDocument = { ...next, items, format: has('Portrait') ? 'portrait' : next.format }
  if (lockedChange(doc, draft)) throw Error('Unlock the affected tracks before applying this style.')
  return draft
}

export function draftCopy(draft: EditDocument, name: string, id: string, now: number): EditDocument {
  return { ...draft, id, name: name.slice(0, 80), createdAt: now, updatedAt: now }
}
