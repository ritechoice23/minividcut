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
  EFFECTS, MAX_TRANSITION, MIN_TRANSITION, TRANSITIONS,
} from './edit-doc.ts'
import { CAPTION_SETTINGS, withCaptionStyle } from './edit-caption-look.ts'
import { captions, filters, properties, titles, type Props } from './edit-properties.ts'
import { titleDrop } from './edit-title-styles.ts'
import { lockedChange } from './edit-render.ts'

export type Recipe = {
  version:1
  name: string
  category: string
  shot: number
  /** How shots join; 'none' for straight cuts. */
  transition: TransitionKind | 'none'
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
  /** Further settings of its captions and titles, on top of the named looks. */
  captionSet?: Props
  titleSet?: Props
  /** How strongly the colour shows, 0 to 100. */
  intensity?: number
  /** How long a transition lasts, in seconds. */
  blend?: number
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
  'Sunday message': { effect: 'vignette', captionSet: { captionWords: 6 }, titleSet: { animation: 'Rise' }, intensity: 60 },
  'Kitchen story': { beats: true },
  'Street interview': { captionSet: { captionY: 80 } },
  'News update': { intensity: 55 },
  'Old tape': { effect: 'tape', blend: 0.3 },
  'Night drive': { effect: 'bokeh', beats: true },
  Workout: { beats: true, effect: 'pulse' },
  'Wedding day': { effect: 'petals', closing: true, blend: 0.9, intensity: 65 },
  'Dark trailer': { effect: 'letterbox', blend: 0.8, titleSet: { font: 'Georgia', tracking: 20 } },
  'Birthday party': { effect: 'confetti' },
  'House tour': { blend: 0.6 },
  'Bedtime tale': { effect: 'fireflies', blend: 0.8 },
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
  ['Sunday message', 'Story', 14, 'crossfade', 'Honey', 'Lower third', 'Big caps'],
  ['Kitchen story', 'Travel', 4, 'cover', 'Fresh food', 'Journal', 'Paper label'],
  ['Street interview', 'Story', 9, 'none', 'Crisp', 'Highlight', 'Marker'],
  ['News update', 'Story', 8, 'swipe', 'Clean white', 'Lower third', 'News bar'],
  ['Old tape', 'Travel', 6, 'flash', 'Drive-in', 'Typewriter', 'Typewriter'],
  ['Night drive', 'Travel', 5, 'blur', 'Neon night', 'Motion', 'Neon'],
  ['Workout', 'Social', 2.5, 'quick-zoom', 'Low key', 'Bold', 'One big word', true],
  ['Wedding day', 'Story', 7, 'crossfade', 'Peach', 'Editorial', 'Cinema'],
  ['Dark trailer', 'Story', 5, 'dip-black', 'Storm', 'Editorial', 'Cinema'],
  ['Birthday party', 'Social', 3.5, 'heart', 'Candy shop', 'Callout', 'Comic'],
  ['House tour', 'Travel', 7, 'doors', 'Airy', 'Editorial', 'Minimal'],
  ['Bedtime tale', 'Story', 10, 'iris', 'Dusk', 'Journal', 'Soft pastel'],
].map(([name, category, shot, transition, filter, title, caption, portrait]) => ({
  ...extras[String(name)],
  version:1,
  name: String(name),
  category: String(category),
  shot: Number(shot),
  transition: transition as Recipe['transition'],
  filter: String(filter),
  title: String(title),
  caption: String(caption),
  portrait: !!portrait,
}))

/** A saved or shared style, with only what can be used of it; nothing when it is not a style. */
export function readRecipe(raw: unknown): Recipe | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const name = typeof r.name === 'string' ? r.name.trim() : ''
  const between = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined
  const shot = between(r.shot, 0.5, 30)
  if (r.version !== 1 || !name || name.length > 60 || shot === undefined) return null
  if (typeof r.filter !== 'string' || (r.filter && !Object.hasOwn(filters, r.filter))) return null
  if (typeof r.title !== 'string' || !titles.includes(r.title) || typeof r.caption !== 'string' || !captions.includes(r.caption)) return null
  if (r.transition !== 'none' && !TRANSITIONS.some(entry => entry.kind === r.transition)) return null
  const set = (value: unknown, own: (key: string) => boolean): Props | undefined => {
    if (!value || typeof value !== 'object') return undefined
    const kept: Props = {}
    // One setting that no longer fits must not take the others with it.
    for (const [key, entry] of Object.entries(value)) if (own(key)) try { Object.assign(kept, properties({ [key]: entry })) } catch { /* left out */ }
    return Object.keys(kept).length ? kept : undefined
  }
  // Styles saved before these were kept with them take them from the style they came from.
  const from = recipes.find(entry => entry.transition === r.transition && entry.caption === r.caption && entry.title === r.title)
  const old = !('art' in r) && !('own' in r) ? from : undefined
  const recipe: Recipe = {
    version: 1, name, category: 'Saved', shot, transition: r.transition as Recipe['transition'], filter: r.filter, title: r.title, caption: r.caption, portrait: r.portrait === true,
    beats: typeof r.beats === 'boolean' ? r.beats : old?.beats,
    closing: typeof r.closing === 'boolean' ? r.closing : old?.closing,
    total: between(r.total, 5, 600) ?? old?.total,
    effect: EFFECTS.find(entry => entry.kind === r.effect)?.kind ?? old?.effect,
    captionSet: set(r.captionSet, key => (CAPTION_SETTINGS as readonly string[]).includes(key)),
    titleSet: set(r.titleSet, key => TITLE_SETTINGS.includes(key)),
    intensity: between(r.intensity, 0, 100), blend: between(r.blend, MIN_TRANSITION, MAX_TRANSITION),
    art: typeof r.art === 'string' && r.art.length <= 60 ? r.art : from?.name,
  }
  return Object.fromEntries(Object.entries(recipe).filter(([, value]) => value !== undefined)) as Recipe
}
/** What a style may set on a title besides its look. */
const TITLE_SETTINGS = ['font', 'weight', 'italic', 'size', 'color', 'align', 'tracking', 'outline', 'outlineColor', 'boxOpacity', 'boxColor', 'animation']

let own: () => readonly Recipe[] = () => []
/** Says where the person's own styles are kept, so that everything that takes a style by name finds them. */
export const provideStyles = (read: () => readonly Recipe[]) => { own = read }
export const ownStyles = () => own()
export const findStyle = (name: string) => {
  const wanted = name.trim().toLowerCase()
  return [...own(), ...recipes].find(recipe => recipe.name.toLowerCase() === wanted)
}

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
      // In a recording of people, a stretch without words may be a song or a moment that is felt.
      if (isClip(shot) && !shot.props?.muted && mediaById(doc, shot.media)?.transcript.length) continue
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
    let props: Props = { ...i.props }
    if (i.kind === 'audio' && has('Mix')&&!mediaById(doc,i.media)?.transcript.length)
      Object.assign(props, { duck: true, fadeIn: 0.4, fadeOut: Math.min(2, i.length / 2), gain: -6 })
    if (i.kind === 'text' && !props.sticker && has('Titles'))
      Object.assign(props, { title: recipe.title, animation: 'Fade', ...recipe.titleSet },
        // A lower third sits where captions go, so it moves up when there are words to show.
        captioned && titleDrop(recipe.title) >= titleDrop('Lower third') && !props.y ? { y: -14 } : {})
    if (isVisual(i)) {
      if(visualIds&&!visualIds.has(i.id))return i
      if (has('Color')) Object.assign(props, { filter: recipe.filter || undefined, intensity: recipe.intensity ?? 80 })
      if (has('Color') && recipe.effect && (i.kind === 'clip' || i.kind === 'image') && !i.effects.includes(recipe.effect)) {
        i = { ...i, effects: [...i.effects, recipe.effect] }
      }
      if (has('Captions') && isClip(i)) props = withCaptionStyle(props, recipe.caption, recipe.captionSet)
      if (
        has('Transitions') &&
        i.length >= 0.2 &&
        next.items.some((b) => isVisual(b) && b.track === i.track && Math.abs(b.start + b.length - i.start) < 0.001)
      ) {
        const { transition: _old, ...straight } = i
        return recipe.transition === 'none' ? { ...straight, props } : { ...i, props, transition: { kind: recipe.transition, length: Math.min(recipe.blend ?? 0.4, i.length / 2) } }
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
