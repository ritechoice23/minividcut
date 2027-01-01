// The small moving pictures on the tiles of the library: an effect, a colour, a transition, a caption
// or a title, each shown on a drawn scene. Like the edit styles, every one is a tiny edit drawn by the
// renderer that draws and exports real ones, and none of it is the person's own footage.

import { addMedia, addText, EFFECTS, newEdit, TRANSITIONS, type EditDocument, type EffectKind, type Item, type TransitionKind } from './edit-doc.ts'
import type { EffectFamily } from './edit-effects.ts'
import { captionLook } from './edit-caption-look.ts'
import { noise } from './edit-effect-canvas.ts'
import type { Props } from './edit-properties.ts'
import { lookEffects } from './edit-workspace.ts'
import { styleArt } from './style-art.ts'
import { titleLook } from './edit-title-styles.ts'
import type { Sample } from './style-sample.ts'

export type LookTab = 'Text' | 'Captions' | 'Effects' | 'Transitions' | 'Colors'

/** A scene that lets each family show what it does: light needs dark, weather needs sky. */
const scenes: Record<EffectFamily, string> = {
  Movement: 'Fast cuts', Light: 'Quiet moments', Texture: 'Old tape', Atmosphere: 'Night drive', Distort: 'Talking head', Frame: 'Travel film', Color: 'Talking head',
}
/** The moment that shows an effect best while it stands still, in seconds of a three-second clip. */
const stills: Partial<Record<EffectKind, number>> = {
  'slow-zoom': 2.8, 'zoom-back': 0.1, 'pan-left': 2.8, 'pan-right': 2.8, 'tilt-up': 2.8, 'tilt-down': 2.8, 'bounce-in': 0.02, 'spin-in': 0.12, pulse: 1.01, sway: 1,
  flash: 0.07, 'fade-in': 0.35, 'fade-out': 2.6,
  glitch: (Array.from({ length: 24 }, (_, step) => step).find(step => step > 3 && noise(step, 40) <= 0.45) ?? 4) / 12 + 0.01,
}
const midway: Partial<Record<TransitionKind, number>> = { 'dip-black': 0.34, 'dip-white': 0.34, flash: 0.3, blur: 0.6, 'quick-zoom': 0.5, star: 0.42, heart: 0.42 }

type Shot = { picture: string; length: number; effects?: EffectKind[]; props?: Props; transition?: { kind: TransitionKind; length: number }; words?: string }
function sample(shots: readonly Shot[], still: number): Sample {
  let doc: EditDocument = { ...newEdit({ id: 'look-sample', name: 'Sample', now: 0 }), format: 'landscape' }
  const pictures = new Map<string, string>()
  let start = 0
  shots.forEach((shot, at) => {
    const added = addMedia(doc, { kind: 'video', path: `look:${at}`, name: 'Sample', duration: shot.length, width: 640, height: 360,
      transcript: shot.words ? [{ start: 0.1, end: shot.length - 0.1, text: shot.words }] : [] })
    if (!added) return
    const id = `shot${at}`
    pictures.set(id, shot.picture)
    const item: Item = { id, kind: 'clip', media: added.id, track: doc.tracks[0].id, start, sourceStart: 0, length: shot.length, effects: shot.effects ?? [], ...(shot.props ? { props: shot.props } : {}), ...(shot.transition ? { transition: shot.transition } : {}) }
    doc = { ...added.doc, items: [...added.doc.items, item] }
    start += shot.length
  })
  return { doc, seconds: start, still, pictures }
}

export function lookSample(tab: LookTab, label: string): Sample {
  if (tab === 'Effects') {
    const { kind, family } = EFFECTS.find(entry => entry.label === label)!
    return sample([{ picture: styleArt(scenes[family]).pictures[0], length: 3, effects: [kind] }], stills[kind] ?? 1.3)
  }
  if (tab === 'Transitions') {
    const { kind } = TRANSITIONS.find(entry => entry.label === label)!
    return sample([{ picture: styleArt('Travel film').pictures[0], length: 0.9 }, { picture: styleArt('Birthday party').pictures[0], length: 1.9, transition: { kind, length: 1.1 } }], 0.9 + 1.1 * (midway[kind] ?? 0.5))
  }
  if (tab === 'Colors') {
    const effect = lookEffects.find(entry => entry.label === label)
    // While it plays, the colour wipes in over the picture as it was filmed.
    const [picture] = styleArt('Talking head').pictures
    return sample([{ picture, length: 1 }, { picture, length: 2.2, transition: { kind: 'swipe', length: 0.7 }, ...(effect ? { effects: [effect.kind] } : { props: { filter: label } }) }], 2.6)
  }
  if (tab === 'Captions') {
    // A tile is a tenth of the width of a video, so its words are drawn larger, and near where they would sit.
    const look = captionLook({ caption: label })
    return sample([{ picture: styleArt('Quiet moments').pictures[0], length: 2.4, words: 'Say it like this',
      props: { caption: label, captionSize: Math.min(400, look.size * 3.6) / look.size * 100, captionY: look.y < 40 ? 24 : look.y < 65 ? 50 : 72 } }], 1.15)
  }
  const plain = sample([{ picture: styleArt('Travel film').pictures[0], length: 2.6 }], 1.2)
  const { card } = titleLook(label)
  const added = addText(plain.doc, { track: plain.doc.tracks.at(-1)!.id, start: 0 }, card?.sample ?? 'Your title', 2.6)
  return added ? { ...plain, doc: { ...added.doc, items: added.doc.items.map(item => item.id === added.id ? { ...item, props: { title: label, animation: 'Rise', ...(card ? { y: 0, size: Math.min(200, card.size * (card.head ? 9 : 7)) } : { size: 150 }) } } : item) } } : plain
}
