import { graphicOf } from './edit-graphics.ts'
import { addText, EFFECTS, isVisual, mediaById, setMediaTranscript, type EditDocument, type EffectKind, type Item, type Media } from './edit-doc.ts'
import { filters, titles, type Props } from './edit-properties.ts'
import { CAPTION_SETTINGS } from './edit-caption-look.ts'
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
  clip: ['Layout', 'Colors', 'Captions', 'Effects', 'Cutout', 'Motion', 'Audio', 'Timing'],
  image: ['Layout', 'Colors', 'Effects', 'Cutout', 'Motion', 'Timing'],
  audio: ['Audio', 'Timing'],
  text: ['Text', 'Layout', 'Motion', 'Timing'],
  shape: ['Shape', 'Layout', 'Motion', 'Timing'],
  layer: ['Effects', 'Layout', 'Motion', 'Timing'],
} as const
const ELEMENT_TABS = ['Parts', 'Layout', 'Motion', 'Timing'] as const
/** A background always fills the frame, so there is nothing to place or move. */
const BACK_TABS = ['Parts', 'Timing'] as const
export type InspectorTab = typeof panels[keyof typeof panels][number] | 'Design' | 'Parts'
export const inspectorTabs = (kind: Item['kind']): readonly InspectorTab[] => panels[kind]
/** The tabs of one item. A short from Clips that brought its design along has a tab for it. */
export const itemTabs = (item: Item): readonly InspectorTab[] =>
  item.kind === 'clip' && item.design?.length ? [...panels.clip, 'Design'] : item.kind === 'text' && graphicOf(item.props?.sticker) ? (graphicOf(item.props?.sticker)!.back ? BACK_TABS : ELEMENT_TABS) : panels[item.kind]

/** The properties each tab holds, so a tab can be reset without touching the others. */
const tabProps: Record<InspectorTab, readonly (keyof Props)[]> = {
  Layout: ['scale', 'x', 'y', 'rotation', 'opacity', 'soften', 'crop', 'blend', 'fit'],
  Colors: ['filter', 'intensity', 'warmth', 'contrast', 'saturation', 'brightness', 'grade', 'roomGrade'],
  Captions: ['caption', ...CAPTION_SETTINGS],
  Effects: ['fx', 'fxOff'],
  Cutout: ['behind', 'mask', 'chroma'],
  Design: [],
  Motion: ['animation', 'keys', 'moves', 'path', 'motionBlur', 'follow', 'easing', 'direction'],
  Audio: ['gain', 'levels', 'fadeIn', 'fadeOut', 'muted', 'duck', 'duckLevel', 'enhance', 'studio'],
  Timing: ['reverse', 'speeds'],
  Text: ['title', 'font', 'size', 'weight', 'align', 'italic', 'tracking', 'outline', 'outlineColor', 'boxOpacity', 'boxColor', 'color'],
  Shape: [],
  Parts: ['parts', 'size'],
}

// Two effects only change colour. They are offered with the filters, one look at a time, but keep
// their place among the effects in saved edits.
const LOOK_KINDS: readonly EffectKind[] = ['black-white', 'colour-pop']
export const isLook = (kind: EffectKind) => LOOK_KINDS.includes(kind)
export const lookEffects = EFFECTS.filter(effect => isLook(effect.kind))
/** The effects that move, light or texture the picture, and can be stacked. */
export const stackEffects = EFFECTS.filter(effect => !isLook(effect.kind))
export const looks = [...Object.keys(filters), ...lookEffects.map(effect => effect.label)]

/** The colour look an item has: a filter, or one of the two colour effects. */
export const lookOf = (item: Item): string =>
  (isVisual(item) && lookEffects.find(effect => item.effects.includes(effect.kind))?.label) || (item.props?.filter ?? '')

/** Gives a picture one colour look in place of the one it had. An empty name removes it. */
export function setLook(doc: EditDocument, id: string, look: string): EditDocument {
  const effect = lookEffects.find(entry => entry.label === look)
  const next = setProps(doc, id, { filter: effect || !look ? undefined : look })
  return { ...next, items: next.items.map(item => item.id === id && isVisual(item)
    ? { ...item, effects: [...item.effects.filter(kind => !isLook(kind)), ...(effect ? [effect.kind] : [])] } : item) }
}

const changed = (doc: EditDocument, next: EditDocument) => JSON.stringify(doc.items) === JSON.stringify(next.items) ? doc : next

/** Puts what one Inspector tab holds back to how it started. The same document comes back when there is nothing to reset. */
export function resetTab(doc: EditDocument, id: string, tab: InspectorTab): EditDocument {
  const patch: Props = Object.fromEntries(tabProps[tab].map(key => [key, undefined]))
  const next = setProps(tab === 'Colors' ? setLook(doc, id, '') : doc, id, tab === 'Timing' ? { ...patch, rate: 1 } : patch)
  return changed(doc, { ...next, items: next.items.map(item => {
    if (item.id !== id) return item
    const plain = { ...item, props: item.props && { ...item.props } }
    if (plain.props?.rate === 1) delete plain.props.rate
    if (!plain.props || !Object.keys(plain.props).length) delete plain.props
    if (!isVisual(plain)) return plain
    if (tab === 'Effects') return { ...plain, effects: plain.effects.filter(isLook) }
    return tab === 'Motion' ? { ...plain, transition: undefined } : plain
  }) })
}

/** Puts every adjustment of an item back, keeping what it is and where it sits. */
export function resetItem(doc: EditDocument, id: string): EditDocument {
  const next = setProps(doc, id, { rate: 1 })
  return { ...next, items: next.items.map(item => item.id === id ? { ...item, props: item.props?.sticker ? { sticker: item.props.sticker } : undefined } : item) }
}
