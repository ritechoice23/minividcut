// How the viewer shows the effects and transitions of the picture on top at the
// playhead. The viewer shows one picture, so a transition is shown as a change in the
// incoming clip (it fades, zooms or slides in) rather than a blend of two frames.
// It is a preview: the exported video will blend the two clips properly.

import { topVisualAt, type EditDocument, type EffectKind, type ImageItem, type ClipItem } from './edit-doc.ts'

export type Look = { transform: string; filter: string; opacity: number; /** 0 to 1 black laid over the picture. */ veil: number }

export const PUNCH_IN = 1.15
export const SLOW_ZOOM_END = 1.12

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value))
const has = (clip: ClipItem | ImageItem, kind: EffectKind) => clip.effects.includes(kind)

export function previewLook(doc: EditDocument, time: number): Look {
  const clip = topVisualAt(doc, time)
  if (!clip) return { transform: 'none', filter: 'none', opacity: 1, veil: 0 }
  const progress = clip.length > 0 ? clamp((time - clip.start) / clip.length) : 0
  let scale = 1
  if (has(clip, 'punch-in')) scale *= PUNCH_IN
  if (has(clip, 'slow-zoom')) scale *= 1 + (SLOW_ZOOM_END - 1) * progress
  const filters: string[] = []
  if (has(clip, 'colour-pop')) filters.push('contrast(1.15)', 'saturate(1.35)')
  if (has(clip, 'black-white')) filters.push('grayscale(1)')

  let opacity = 1
  let veil = 0
  let shift = 0
  const transition = clip.transition
  if (transition && time - clip.start < transition.length) {
    const p = clamp((time - clip.start) / transition.length)
    if (transition.kind === 'crossfade') opacity = p
    else if (transition.kind === 'dip-black') veil = 1 - p
    else if (transition.kind === 'quick-zoom') { scale *= 1.3 - 0.3 * p; opacity = 0.4 + 0.6 * p }
    else { shift = (1 - p) * 18; opacity = 0.5 + 0.5 * p }
  }
  const parts = [shift ? `translateX(${shift.toFixed(2)}%)` : '', scale !== 1 ? `scale(${scale.toFixed(4)})` : ''].filter(Boolean)
  return { transform: parts.join(' ') || 'none', filter: filters.join(' ') || 'none', opacity: Number(opacity.toFixed(3)), veil: Number(veil.toFixed(3)) }
}
