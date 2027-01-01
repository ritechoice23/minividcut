import {
  addText,
  mediaById,
  editDuration,
  isClip,
  isVisual,
  rippleDelete,
  trackWords,
  type EditDocument,
  type AudioItem,
  type Item,
  type TransitionKind,
  type EffectKind,
  EFFECTS, MAX_TRANSITION, MIN_TRANSITION, TRANSITIONS,
} from './edit-doc.ts'
import { CAPTION_SETTINGS, withCaptionStyle } from './edit-caption-look.ts'
import { captions, filters, properties, ranges, titles, type Props } from './edit-properties.ts'
import { titleDrop, titleLook } from './edit-title-styles.ts'
import { lockedChange } from './edit-render.ts'
import { FILE_NAME, isFixed, MAX_FIXED, readFixed, styleFile, withFixed, type Fixed } from './styles/fixed.ts'
import { isOwnFont, MAX_OWN_FONTS, withFonts, type OwnFont } from './styles/font-names.ts'
import { keepTables, tablesFor } from './grade/table.ts'
import { CARDS, readCards, type Cards } from './styles/moments.ts'
import { isOpening, liftOpening, putOpening, withOpening } from './styles/opening.ts'
import { sizeFor, type Given } from './styles/place.ts'
import { ADJUST, readLook, zoomed, type Look } from './styles/look.ts'

export type Recipe = Look & {
  version: 2
  name: string
  category: string
  shot: number
  /** How shots join; 'none' for straight cuts. */
  transition: TransitionKind | 'none'
  filter: string
  title: string
  caption: string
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
  /** What shows in every video: a tag in a corner, a logo, a name. */
  fixed?: Fixed[]
  /** How spoken words look that show as a card. */
  cards?: Cards
  /** Font files the style brings. */
  fonts?: { name: string; file: string }[]
  /** Where an own style is kept: the name of its folder, and that folder on this computer. */
  id?: string
  folder?: string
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
  ['Vertical pop', 'Social', 3, 'swipe', 'Vivid', 'Highlight', 'Word by word'],
  ['Talking head', 'Story', 20, 'crossfade', 'Airy', 'Lower third', 'Soft box'],
  ['Product showcase', 'Social', 4, 'iris', 'Deep sea', 'Callout', 'Minimal'],
  ['Educational tutorial', 'Story', 30, 'push', 'Airy', 'Typewriter', 'Soft box'],
  ['Gameplay montage', 'Social', 3, 'quick-zoom', 'Vivid', 'Motion', 'Bold yellow'],
  ['Motivational speech', 'Social', 5, 'blur', 'Amber', 'Bold', 'Highlight'],
  ['Sunday message', 'Story', 14, 'crossfade', 'Honey', 'Lower third', 'Big caps'],
  ['Kitchen story', 'Travel', 4, 'cover', 'Fresh food', 'Journal', 'Paper label'],
  ['Street interview', 'Story', 9, 'none', 'Crisp', 'Highlight', 'Marker'],
  ['News update', 'Story', 8, 'swipe', 'Clean white', 'Lower third', 'News bar'],
  ['Old tape', 'Travel', 6, 'flash', 'Drive-in', 'Typewriter', 'Typewriter'],
  ['Night drive', 'Travel', 5, 'blur', 'Neon night', 'Motion', 'Neon'],
  ['Workout', 'Social', 2.5, 'quick-zoom', 'Low key', 'Bold', 'One big word'],
  ['Wedding day', 'Story', 7, 'crossfade', 'Peach', 'Editorial', 'Cinema'],
  ['Dark trailer', 'Story', 5, 'dip-black', 'Storm', 'Editorial', 'Cinema'],
  ['Birthday party', 'Social', 3.5, 'heart', 'Candy shop', 'Callout', 'Comic'],
  ['House tour', 'Travel', 7, 'doors', 'Airy', 'Editorial', 'Minimal'],
  ['Bedtime tale', 'Story', 10, 'iris', 'Dusk', 'Journal', 'Soft pastel'],
].map(([name, category, shot, transition, filter, title, caption]) => ({
  ...extras[String(name)],
  version: 2 as const,
  name: String(name),
  category: String(category),
  shot: Number(shot),
  transition: transition as Recipe['transition'],
  filter: String(filter),
  title: String(title),
  caption: String(caption),
}))

/** What the parts of a saved style are called when one of them cannot be used. */
const PARTS: Record<string, string> = {
  shot: 'pace', transition: 'transition', filter: 'color look', title: 'title style', caption: 'caption style', total: 'length', effect: 'effect', captionSet: 'caption settings',
  titleSet: 'title settings', intensity: 'color strength', blend: 'transition length', fixed: 'fixed items', cards: 'cards', fonts: 'fonts',
  grade: 'colors', roomGrade: 'background colors', behind: 'background', match: 'approved look', zoom: 'zoom', grain: 'grain', music: 'music', voice: 'voice', master: 'master',
}
/**
 * A saved or shared style, with only what can be used of it; nothing when it is not a style. A setting that
 * cannot be read does not take the rest with it: it is left out, and `left` names it for the person.
 */
export function readStyle(raw: unknown): { recipe: Recipe; left: string[] } | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const name = typeof r.name === 'string' ? r.name.trim() : ''
  if ((r.version !== 1 && r.version !== 2) || !name || name.length > 60) return null
  // Something else that happens to have a name and a version is not a style.
  if (!['shot', 'transition', 'filter', 'title', 'caption', 'fixed'].some(key => key in r)) return null
  keepTables(r.tables)
  const left = new Set<string>()
  const or = <T,>(key: string, value: T | undefined, otherwise: T): T => { if (value === undefined && key in r) left.add(PARTS[key]); return value ?? otherwise }
  const between = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined
  const maybe = (key: string, min: number, max: number) => { const value = between(r[key], min, max); if (value === undefined && r[key] !== undefined) left.add(PARTS[key]); return value }
  const named = (value: unknown, known: (name: string) => boolean) => typeof value === 'string' && known(value) ? value : undefined
  const set = (key: 'captionSet' | 'titleSet', own: (key: string) => boolean): Props | undefined => {
    const value = r[key]
    if (!value || typeof value !== 'object') return undefined
    const kept: Props = {}
    for (const [setting, entry] of Object.entries(value)) try { if (!own(setting)) throw Error('Not a setting of it'); Object.assign(kept, properties({ [setting]: entry })) } catch { left.add(PARTS[key]) }
    return Object.keys(kept).length ? kept : undefined
  }
  // Styles saved before these were kept with them take them from the style they came from.
  const from = recipes.find(entry => entry.transition === r.transition && entry.caption === r.caption && entry.title === r.title)
  const old = r.version === 1 && !('art' in r) && !('own' in r) ? from : undefined
  const effect = EFFECTS.find(entry => entry.kind === r.effect)?.kind
  if (r.effect && !effect) left.add(PARTS.effect)
  const fixed = Array.isArray(r.fixed) ? r.fixed.slice(0, MAX_FIXED).flatMap(entry => { const item = readFixed(entry); if (!item) left.add(PARTS.fixed); return item ? [item] : [] }) : []
  const recipe: Recipe = {
    version: 2, name, category: 'Saved',
    shot: or('shot', between(r.shot, 0.5, 30), 5),
    transition: or('transition', named(r.transition, kind => kind === 'none' || TRANSITIONS.some(entry => entry.kind === kind)) as Recipe['transition'] | undefined, 'none'),
    filter: or('filter', named(r.filter, look => !look || Object.hasOwn(filters, look)), ''),
    title: or('title', named(r.title, look => titles.includes(look)), 'Bold'),
    caption: or('caption', named(r.caption, look => captions.includes(look)), 'Highlight'),
    beats: typeof r.beats === 'boolean' ? r.beats : old?.beats,
    closing: typeof r.closing === 'boolean' ? r.closing : old?.closing,
    total: maybe('total', 5, 600) ?? old?.total,
    effect: effect ?? old?.effect,
    captionSet: set('captionSet', key => (CAPTION_SETTINGS as readonly string[]).includes(key)),
    titleSet: set('titleSet', key => TITLE_SETTINGS.includes(key)),
    intensity: maybe('intensity', 0, 100), blend: maybe('blend', MIN_TRANSITION, MAX_TRANSITION),
    fixed: fixed.length ? fixed.filter((entry, at) => fixed.findIndex(other => other.id === entry.id) === at) : undefined,
    cards: readCards(r.cards, () => left.add(PARTS.cards)),
    fonts: readFiles(r.fonts, () => left.add(PARTS.fonts)),
    ...readLook(r, key => left.add(PARTS[key])),
    art: typeof r.art === 'string' && r.art.length <= 60 ? r.art : from?.name,
  }
  return { recipe: Object.fromEntries(Object.entries(recipe).filter(([, value]) => value !== undefined)) as Recipe, left: [...left] }
}
export const readRecipe = (raw: unknown): Recipe | null => readStyle(raw)?.recipe ?? null
function readFiles(raw: unknown, left: () => void): Recipe['fonts'] {
  if (!Array.isArray(raw)) return undefined
  const fonts = raw.slice(0, MAX_OWN_FONTS).flatMap(entry => {
    const { name, file } = (entry ?? {}) as Record<string, unknown>
    if (typeof name === 'string' && isOwnFont(name) && typeof file === 'string' && FILE_NAME.test(file) && /\.(ttf|otf|woff2)$/i.test(file)) return [{ name, file }]
    left()
    return []
  })
  return fonts.length ? fonts : undefined
}
/** The fonts of a style as an edit keeps them, once the style has a folder. */
export const fontsOf = (recipe: Recipe): OwnFont[] => recipe.folder ? (recipe.fonts ?? []).map(font => ({ name: font.name, path: styleFile(recipe.folder!, font.file) })) : []
/** The names of the files a style needs. */
export const styleFiles = (recipe: Recipe): string[] => [...new Set((recipe.fixed ?? []).flatMap(entry => entry.kind === 'picture' || entry.kind === 'video' ? [entry.file] : []).concat((recipe.fonts ?? []).map(font => font.file)))]
/** What is written to the file of a style. Where it is kept is not part of it. */
export function writeStyle(recipe: Recipe): string {
  const { id: _id, folder: _folder, category: _category, ...kept } = recipe
  const tables = tablesFor([recipe.grade, recipe.roomGrade])
  return JSON.stringify(tables ? { ...kept, tables } : kept, null, 2)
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

export const groups = ['Pacing', 'Transitions', 'Titles', 'Color', 'Zoom', 'Captions', 'Cards', 'Mix', 'Fixed items'] as const
export type Group = (typeof groups)[number]
/** A title, and not a sticker or something a style shows in every video. */
export const isTitle = (item: EditDocument['items'][number]) => item.kind === 'text' && !item.props?.sticker && !isFixed(item)
export function styleGroups(doc: EditDocument, r: Recipe): Group[] {
  const visual = doc.items.filter(i => isVisual(i) && !isFixed(i))
  const speech = doc.tracks.some((t) => trackWords(doc, t.id).length)
  return groups.filter((g) => {
    switch (g) {
      case 'Pacing':
        return visual.some((i) => i.length > r.shot + 0.04)
      case 'Transitions':
        return visual.some((a) => visual.some((b) => b.track === a.track && Math.abs(b.start + b.length - a.start) < 0.001))
      case 'Titles':
        return doc.items.some(isTitle) || visual.length > 0
      case 'Captions':
        return speech
      case 'Zoom':
        return (!!r.zoom || visual.some(i => i.by?.gave?.scale !== undefined)) && visual.length > 0
      case 'Mix':
        return doc.items.some((i) => i.kind === 'audio') || (!!r.voice && speech) || visual.some(i => i.by?.gave?.studio) || ((!!r.master || !!doc.master?.by) && doc.items.some(i => i.kind === 'audio' || i.kind === 'clip'))
      case 'Cards':
        return doc.items.length > 0 && (!!r.cards || !!doc.cards)
      case 'Fixed items':
        return doc.items.length > 0 && (!!r.fixed?.length || doc.items.some(i => isFixed(i) && !i.by?.own))
      default:
        return visual.length > 0
    }
  })
}

// Cut only at safe gaps when there is speech and keep the other lanes in sync.
export function styleDraft(whole: EditDocument, recipe: Recipe, picks: readonly Group[], target?: number, visualIds?: ReadonlySet<string>) {
  const has = (key: Group) => picks.includes(key)
  if(recipe.version!==2||!Number.isFinite(recipe.shot)||recipe.shot<.5||recipe.shot>30)throw Error('Unsupported style')
  const { doc, lifted } = liftOpening(whole)
  let next = doc
  const primary=doc.tracks.find(t=>doc.items.some(i=>i.track===t.id&&isVisual(i)&&!isFixed(i)))
  const shots = doc.items
    .filter(isVisual)
    .filter((i) => i.track === primary?.id && !isFixed(i))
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
    const content=next.items.filter(i=>(i.kind!=='audio'||mediaById(doc,i.media)?.transcript.length)&&(!isFixed(i)||i.by?.own))
    const shown=next.items.filter(i=>isFixed(i)&&!i.by?.own)
    const finish=Math.max(0,...content.map(i=>i.start+i.length))
    next={...next,items:[...content,...shown,...music.filter(i=>i.start+.04<=finish).map(i=>({...i,length:Math.min(i.length,finish-i.start)}))]}
  }
  if (has('Titles')) {
    /** A card has a size of its own, so it only gets one that was set. */
    const ownSize = recipe.titleSet?.size ?? (titleLook(recipe.title).card ? undefined : ranges.size[2])
    // An end title of an earlier style goes when this one has none.
    if (!recipe.closing) next = { ...next, items: next.items.filter(i => i.by?.part !== 'closing' || i.by.own) }
    const mark = (made: ReturnType<typeof addText>, part: string) => made && { ...made.doc, items: made.doc.items.map(i => i.id === made.id ? { ...i, by: { style: recipe.name, part, ...(ownSize ? { size: ownSize } : {}) } } : i) }
    if (!next.items.some(isTitle) && editDuration(next) >= 0.2)
      next = mark(addText(next, { track: next.tracks.at(-1)!.id, start: 0 }, doc.name, Math.min(3, editDuration(next))), 'title') || next
    if (recipe.closing && editDuration(next) >= 12 && next.items.filter(isTitle).length === 1) {
      const second = mark(addText(next, { track: next.tracks.at(-1)!.id, start: editDuration(next) - 2.5 }, doc.name, 2.5), 'closing')
      if (second && editDuration(second) <= editDuration(next) + .001) next = second
    }
  }
  const captioned = recipe.caption !== 'Off' && next.items.some((i) => isClip(i) && i.props?.caption !== 'Off' && mediaById(next, i.media)?.transcript.length)
  const order = new Map(next.items.filter(i => i.track === primary?.id && isVisual(i) && !isFixed(i)).sort((a, b) => a.start - b.start).map((i, at) => [i.id, at]))
  const items = next.items.map((item): Item => {
    if (isFixed(item)) return item
    let i = item
    let props: Props = { ...i.props }
    /** What the last style gave this shot and nobody has changed since. Only that makes way for this one. */
    const old = i.by?.part === 'look' ? i.by.gave ?? {} : {}, gave: Given = { ...old }
    const untouched = (key: keyof Given) => old[key] !== undefined && JSON.stringify(props[key]) === JSON.stringify(old[key])
    const takeBack = (key: keyof Given) => { if (untouched(key)) delete props[key]; delete gave[key] }
    const give = (values: Partial<Props>) => { for (const [key, value] of Object.entries(values)) if (value !== undefined) { Object.assign(props, { [key]: value }); Object.assign(gave, { [key]: value }) } }
    if (i.kind === 'audio' && has('Mix')&&!mediaById(doc,i.media)?.transcript.length)
      Object.assign(props, { duck: recipe.music?.dip !== 0, fadeIn: 0.4, fadeOut: recipe.music?.ending ? 0 : Math.min(2, i.length / 2), gain: recipe.music?.gain ?? -6, ...(recipe.music?.dip ? { duckLevel: recipe.music.dip } : {}) })
    if (i.kind === 'clip' && has('Mix')) {
      takeBack('studio')
      if (recipe.voice && !props.studio && mediaById(doc, i.media)?.transcript.length) give({ studio: true })
    }
    if (i.kind === 'text' && !props.sticker && has('Titles'))
{
      // A lower third sits where captions go, so it moves up when there are words to show.
      const up = captioned && titleDrop(recipe.title) >= titleDrop('Lower third')
      const size = recipe.titleSet?.size ?? (i.by && !i.by.own && !titleLook(recipe.title).card ? ranges.size[2] : undefined)
      if (i.by && !i.by.own) { i = { ...i, by: { style: recipe.name, part: i.by.part, ...(size ? { size } : {}) } }; delete props.y; delete props.size }
      Object.assign(props, { title: recipe.title, animation: 'Fade', ...recipe.titleSet }, size ? { size: sizeFor(next.format, size) } : {}, up && !props.y ? { y: -14 } : {})
    }
    if (isVisual(i)) {
      if(visualIds&&!visualIds.has(i.id))return i
      if (has('Color')) Object.assign(props, { filter: recipe.filter || undefined, intensity: recipe.intensity ?? 80, grade: recipe.grade, roomGrade: recipe.roomGrade })
      if (has('Color')) {
        takeBack('behind')
        if (recipe.behind) give({ behind: recipe.behind })
        for (const key of ADJUST) takeBack(key)
        if (recipe.adjust) give(recipe.adjust)
      }
      if (has('Zoom') && i.track === primary?.id) {
        for (const key of ['scale', 'x', 'y'] as const) takeBack(key)
        // A shot that was framed by hand keeps its frame.
        const framed = !!props.keys || !!props.path || (props.scale ?? 100) !== 100 || !!props.x || !!props.y
        if (recipe.zoom && !framed) give(zoomed(recipe.zoom, order.get(i.id) ?? 0))
      }
      if (has('Color') && (i.kind === 'clip' || i.kind === 'image')) {
        // The effects of the style before this one make way. Those the person chose stay.
        const before = new Set<string>(i.by?.part === 'look' ? [...(i.by.effect ? [i.by.effect] : []), ...(i.by.effects ?? [])] : [])
        const more = [...(recipe.grain ? [['grain', recipe.grain] as const] : []), ...(has('Zoom') && recipe.zoom?.push ? [['slow-zoom', Math.min(100, recipe.zoom.push / 0.15)] as const] : [])].filter(([kind]) => kind !== recipe.effect)
        const wanted: EffectKind[] = [...(recipe.effect ? [recipe.effect] : []), ...more.map(([kind]) => kind)]
        const kept = i.effects.filter(effect => !before.has(effect) || wanted.includes(effect))
        const marks = wanted.filter(effect => before.has(effect) || !kept.includes(effect))
        const fresh = more.filter(([kind]) => marks.includes(kind))
        if (fresh.length) props.fx = { ...props.fx, ...Object.fromEntries(fresh.map(([kind, much]) => [kind, Math.round(much)])) }
        const { by: _by, ...plain } = i
        i = { ...plain, effects: [...kept, ...wanted.filter(effect => !kept.includes(effect))], ...(marks.length ? { by: { style: recipe.name, part: 'look', effect: marks[0], ...(marks.length > 1 ? { effects: marks.slice(1) } : {}) } } : {}) }
      }
      if (!i.by || i.by.part === 'look') {
        const { by, ...plain } = i, { gave: _old, ...mark } = by ?? { style: recipe.name, part: 'look' }
        if (Object.keys(gave).length) i = { ...plain, by: { ...mark, style: recipe.name, gave } } as typeof i
        else if (by) i = (by.effect ? { ...plain, by: mark } : plain) as typeof i
      }
      if (has('Captions') && isClip(i)) props = withCaptionStyle(props, recipe.caption, recipe.captionSet)
      if (
        has('Transitions') &&
        i.length >= 0.2 &&
        next.items.some((b) => isVisual(b) && !isFixed(b) && b.track === i.track && Math.abs(b.start + b.length - i.start) < 0.001)
      ) {
        const { transition: _old, ...straight } = i
        return recipe.transition === 'none' ? { ...straight, props } : { ...i, props, transition: { kind: recipe.transition, length: Math.min(recipe.blend ?? 0.4, i.length / 2) } }
      }
    }
    return Object.keys(props).length ? { ...i, props } : i
  })
  const dressed: EditDocument = { ...next, items: items.map(i => i.props && Object.values(i.props).some(value => value === undefined) ? { ...i, props: Object.fromEntries(Object.entries(i.props).filter(([, value]) => value !== undefined)) } as Item : i) }
  if (has('Cards')) {
    // A kind of the style before this one stays for as long as words show as it, or a verse would become something else.
    const used = Object.fromEntries(Object.entries(doc.cards ?? {}).filter(([kind]) => !CARDS[kind] && !recipe.cards?.[kind] && doc.moments?.some(moment => moment.as === kind)))
    const cards = { ...used, ...recipe.cards }
    if (Object.keys(cards).length) dressed.cards = cards; else delete dressed.cards
  }
  if (has('Mix') && (recipe.master || dressed.master?.by)) { if (recipe.master) dressed.master = { ...recipe.master, by: recipe.name.slice(0, 60) }; else delete dressed.master }
  const fonts = fontsOf(recipe)
  if (fonts.length) dressed.fonts = withFonts(next.fonts, fonts)
  const shown = has('Fixed items') ? withFixed(dressed, recipe) : dressed
  const ended = has('Mix') && recipe.music?.ending ? withEnding(shown) : shown
  const draft = has('Fixed items') ? withOpening(ended, recipe, lifted) : lifted ? putOpening(ended, lifted) : ended
  if (lockedChange(whole, draft)) throw Error('Unlock the affected tracks before applying this style.')
  return draft
}

/** Lets the music's own ending fall where the edit, or its closing, ends. A song that is too short stays as it is. */
export function withEnding(doc: EditDocument, at?: number): EditDocument {
  const closing = doc.items.find(item => isFixed(item) && !isOpening(item) && item.kind === 'clip')
  const end = at ?? closing?.start ?? editDuration({ ...doc, items: doc.items.filter(item => item.kind !== 'audio') })
  // Only the last song ends the video. Those before it stay as they are, and so does a short sound.
  const song = doc.items.filter((item): item is AudioItem => item.kind === 'audio' && !mediaById(doc, item.media)?.transcript.length && (mediaById(doc, item.media)?.duration ?? 0) >= 15 && item.start < end - 1 && !item.props?.speeds && !item.props?.reverse)
    .sort((a, b) => b.start + b.length - a.start - a.length || b.length - a.length)[0]
  const media = song && mediaById(doc, song.media), rate = song?.props?.rate ?? 1
  if (!song || !media || media.duration / rate < end - song.start) return doc
  // The ending is the song's own, so it is not faded as well.
  const { loop: _loop, ...whole } = song, { fadeOut: _fade, ...props } = song.props ?? {}
  const next: Item = { ...whole, props, length: end - song.start, sourceStart: Math.max(0, media.duration - (end - song.start) * rate) }
  const clash = doc.items.some(item => item !== song && item.track === song.track && item.kind === 'audio' && item.start < end && item.start + item.length > song.start + 0.001)
  return clash ? doc : { ...doc, items: doc.items.map(item => item === song ? next : item) }
}

export function draftCopy(draft: EditDocument, name: string, id: string, now: number): EditDocument {
  return { ...draft, id, name: name.slice(0, 80), createdAt: now, updatedAt: now }
}
