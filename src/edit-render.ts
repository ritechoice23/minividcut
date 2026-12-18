import {
  editDuration,
  isTimed,
  isVisual,
  mediaById,
  trackCaptions,
  visualsAt,
  type EditDocument,
  type Item,
} from './edit-doc.ts'
import type { Props } from './edit-properties.ts'

export function setProps(doc: EditDocument, id: string, patch: Props): EditDocument {
  const target = doc.items.find((i) => i.id === id)
  if (!target) return doc
  const props = { ...target.props, ...patch }
  const ratio = (target.props?.rate ?? 1) / (props.rate ?? 1)
  const length = target.length * ratio
  if (length < 0.04) return doc
  if (ratio !== 1 && props.motion) props.motion = props.motion.map((k) => ({ ...k, at: k.at * ratio }))
  const items = doc.items.map((i) =>
    i === target
      ? { ...i, props, length }
      : i.start >= target.start + target.length - 0.00001 && ratio !== 1
        ? { ...i, start: i.start + length - target.length }
        : i,
  )
  return { ...doc, items, updatedAt: Date.now() }
}
export function lockedChange(doc: EditDocument, next: EditDocument) {
  return doc.tracks.some(
    (track) =>
      track.locked &&
      (!next.tracks.some((t) => t.id === track.id) ||
        JSON.stringify(doc.items.filter((i) => i.track === track.id)) !==
          JSON.stringify(next.items.filter((i) => i.track === track.id))),
  )
}

export function frameLayers(doc: EditDocument, time: number) {
  return visualsAt(doc, time)
    .reverse()
    .flatMap((item) => {
      const elapsed = time - item.start
      const span = Math.min(item.length, item.transition?.length ?? 0)
      const previous =
        elapsed < span
          ? doc.items
              .filter(isVisual)
              .find((i) => i.track === item.track && Math.abs(i.start + i.length - item.start) < 0.001)
          : undefined
      const progress = previous ? elapsed / span : 1
      return [
        ...(previous ? [{ item: previous, progress: 1, outgoing: item.transition?.kind === 'push' ? progress : 0 }] : []),
        { item, progress, outgoing: 0 },
      ]
    })
}
export const active = (i: Item, time: number) => time >= i.start && time < i.start + i.length
export function compileMix(doc: EditDocument) {
  const speech = doc.tracks.flatMap((t) => (t.muted ? [] : trackCaptions(doc, t.id)))
  return doc.items
    .filter(isTimed)
    .filter((i) => !i.props?.muted && !doc.tracks.find((t) => t.id === i.track)?.muted)
    .map((i) => {
      const source = mediaById(doc, i.media)
      if (!source) throw Error('Missing audio source')
      const p = i.props ?? {}
      return {
        id: i.id,
        path: source.path,
        start: i.start,
        sourceStart: i.sourceStart,
        length: i.length,
        rate: p.rate ?? 1,
        gain: p.gain === -60 ? 0 : 10 ** ((p.gain ?? 0) / 20),
        fadeIn: p.fadeIn ?? 0,
        fadeOut: p.fadeOut ?? 0,
        enhance: !!p.enhance,
        duck: p.duck
          ? speech
              .filter((c) => c.end > i.start && c.start < i.start + i.length)
              .map((c) => [Math.max(0, c.start - i.start), Math.min(i.length, c.end - i.start)])
          : [],
      }
    })
}
export function mixLevel(sound: ReturnType<typeof compileMix>[number], time: number) {
  const t = time - sound.start
  if (t < 0 || t >= sound.length) return 0
  const level = sound.duck.some(([a, b]) => t >= a && t < b) ? 0.251189 : 1
  return (
    sound.gain *
    level *
    Math.min(1, sound.fadeIn ? t / sound.fadeIn : 1) *
    Math.min(1, sound.fadeOut ? (sound.length - t) / sound.fadeOut : 1)
  )
}
export function renderSpec(doc: EditDocument) {
  const frames = Math.ceil(editDuration(doc) * 30 - 1e-7)
  if (frames < 1 || frames > 86400 * 30) throw Error('Choose an edit between one frame and 24 hours.')
  return {
    frames,
    sounds: compileMix(doc),
    width: doc.format === 'landscape' ? 1920 : 1080,
    height: doc.format === 'landscape' ? 1080 : 1920,
  }
}
