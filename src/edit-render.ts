import { touchedBy } from './styles/place.ts'
import {
  editDuration,
  isTimed,
  isVisual,
  laneOf,
  mediaById,
  spokenStretches,
  visualsAt,
  type AudioItem,
  type ClipItem,
  type EditDocument,
  type Item,
} from './edit-doc.ts'
import type { Props } from './edit-properties.ts'
import { levelAt } from './edit-levels.ts'
import { retimeMotion } from './edit-motion.ts'
import { elapsedAt, played, sourceEnd, sourceLength } from './edit-time.ts'

export function setProps(doc: EditDocument, id: string, patch: Props): EditDocument {
  const target = doc.items.find((i) => i.id === id)
  if (!target) return doc
  let props: Props = { ...target.props, ...patch }
  for (const key of Object.keys(props) as (keyof Props)[]) if (props[key] === undefined) delete props[key]
  // One speed for all of it takes the place of speed points, and the other way round.
  if (patch.speeds) delete props.rate
  else if (patch.rate !== undefined) delete props.speeds
  const bent = !!(props.speeds || target.props?.speeds)
  const ratio = (target.props?.rate ?? 1) / (props.rate ?? 1)
  /** Where a moment of the item comes to be, both in seconds from its start. */
  const moved = (at: number) => bent ? elapsedAt(props, played(target.props, at)) : at * ratio
  const length = moved(target.length)
  if (length < 0.04) return doc
  const retimed = length !== target.length || (bent && (!!patch.speeds || 'rate' in patch))
  if (retimed) props = retimeMotion(props, moved)
  if (retimed && props.levels) props.levels = props.levels.map((level) => ({ ...level, at: moved(level.at) }))
  const change = length - target.length
  const by = touchedBy(target.by, Object.keys(patch))
  const after = (i: Item) => i !== target && i.start >= target.start + target.length - 0.00001
  // Something on another lane that reaches past the start of the shot stays, so what follows it there
  // moves up only as far as there is room.
  const shifts = new Map<string, number>()
  const lane = (i: Item) => i.track + ' ' + laneOf(i)
  const shift = (i: Item) => {
    const known = shifts.get(lane(i))
    if (known !== undefined) return known
    const mates = doc.items.filter((other) => lane(other) === lane(i) && other !== target)
    const first = Math.min(...mates.filter(after).map((other) => other.start))
    const room = lane(i) === lane(target) ? change : Math.max(0, ...mates.filter((other) => !after(other)).map((other) => other.start + other.length)) - first
    const by = Math.max(change, Math.min(0, room))
    shifts.set(lane(i), change > 0 ? change : by)
    return shifts.get(lane(i))!
  }
  const items = doc.items.map((i) =>
    i === target ? { ...i, props, length, ...(by ? { by } : {}) } : change !== 0 && after(i) ? { ...i, start: i.start + shift(i) } : i,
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
  const visible = visualsAt(doc, time).reverse()
  const layers = visible.flatMap((item, index) => {
    const elapsed = time - item.start
    const span = Math.min(item.length, item.transition?.length ?? 0)
    const previous =
      elapsed < span
        ? doc.items.filter(isVisual).find((i) => i.track === item.track && Math.abs(i.start + i.length - item.start) < 0.001)
        : undefined
    const underneath = visible[index - 1]
    const overlap = !previous && elapsed < span && underneath && underneath.start < item.start
    const progress = previous || overlap ? elapsed / span : 1
    return [
      ...(previous ? [{ item: previous, progress: 1, outgoing: item.transition?.kind === 'push' ? progress : 0 }] : []),
      { item, progress, outgoing: 0 },
    ]
  })
  for (let index = 1; index < layers.length; index++) {
    const incoming = layers[index]
    if (incoming.progress < 1 && incoming.item.transition?.kind === 'push') {
      layers[index - 1].outgoing = incoming.progress
    }
  }
  return layers
}
export const active = (i: Item, time: number) => time >= i.start && time < i.start + i.length
/** How long the music takes to dip and to come back around speech, in seconds. */
export const DUCK_FADE = 0.2
/** The most speech regions one sound may carry. The renderer refuses more. */
export const DUCK_REGIONS_MAX = 400
const DEFAULT_DUCK_DB = -12

/**
 * Joins speech regions that sit close together, so the music stays down through
 * a sentence break instead of pumping up and down, and so a long talk never
 * produces more regions than the renderer accepts. The pause that is bridged
 * grows only as far as it has to.
 */
export function mergeDuck(regions: number[][], limit = DUCK_REGIONS_MAX): number[][] {
  const sorted = regions.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
  for (let gap = DUCK_FADE * 3; ; gap *= 2) {
    const out: number[][] = []
    for (const [a, b] of sorted) {
      const last = out[out.length - 1]
      if (last && a - last[1] <= gap) last[1] = Math.max(last[1], b)
      else out.push([a, b])
    }
    if (out.length <= limit || gap > 1e6) return out
  }
}

/** 0 outside speech, 1 inside it, and a straight ramp of DUCK_FADE on each side. */
export function duckAmount(regions: number[][], t: number): number {
  let amount = 0
  for (const [a, b] of regions) {
    if (t < a - DUCK_FADE || t > b + DUCK_FADE) continue
    amount += Math.min(1, (t - (a - DUCK_FADE)) / DUCK_FADE, (b + DUCK_FADE - t) / DUCK_FADE)
  }
  return Math.max(0, Math.min(1, amount))
}
/** Long enough that a cut in the middle of a sound does not click, too short to be heard as a fade. */
export const JOIN_FADE = 0.008
/** Whether the sound of an item runs on into the next one, as it does after a plain split. */
function runsOn(a: ClipItem | AudioItem, b: ClipItem | AudioItem) {
  if (a.props?.speeds || b.props?.speeds) return false
  const rate = a.props?.rate ?? 1
  return a.media === b.media && a.track === b.track && rate === (b.props?.rate ?? 1) && !a.props?.reverse && !b.props?.reverse
    && Math.abs(a.start + a.length - b.start) < 0.002 && Math.abs(sourceEnd(a) - b.sourceStart) < 0.002
}
export function compileMix(doc: EditDocument) {
  const timed = doc.items.filter(isTimed)
  const speech = doc.tracks.flatMap((t) => (t.muted ? [] : spokenStretches(doc, t.id)))
  return doc.items
    .filter(isTimed)
    .filter((i) => !i.props?.muted && !i.props?.freeze && !doc.tracks.find((t) => t.id === i.track)?.muted)
    .map((i) => {
      const source = mediaById(doc, i.media)
      if (!source) throw Error('A sound in this edit has lost its file. Use Relink media to find it, then export again.')
      const p = i.props ?? {}
      const loop = i.kind === 'audio' && i.loop
      const offset = loop ? i.sourceStart % source.duration : i.sourceStart
      const near = timed.filter((other) => other !== i && other.media === i.media)
      const cutIn = i.sourceStart > 0.01 && !loop && !near.some((other) => runsOn(other, i))
      const cutOut = !loop && !p.reverse && sourceEnd(i) < source.duration - 0.01 && !near.some((other) => runsOn(i, other))
      const repeats = loop ? Math.ceil((offset + sourceLength(i)) / source.duration) - 1 : 0
      return {
        id: i.id,
        path: source.path,
        start: i.start,
        sourceStart: offset,
        ...(repeats > 0 ? { repeats } : {}),
        length: i.length,
        rate: p.speeds ? 1 : (p.rate ?? 1),
        ...(p.speeds ? { speeds: p.speeds.map(({ at, rate }) => [at, rate]) } : {}),
        ...(p.reverse ? { reverse: true } : {}),
        gain: p.gain === -60 ? 0 : 10 ** ((p.gain ?? 0) / 20),
        ...(p.levels?.length ? { levels: p.levels.map(({ at, db }) => [at, db]) } : {}),
        fadeIn: p.fadeIn || (cutIn ? JOIN_FADE : 0),
        fadeOut: p.fadeOut || (cutOut ? JOIN_FADE : 0),
        enhance: !!p.enhance,
        ...(p.studio ? { studio: true } : {}),
        noise: p.noise ?? 10,
        duck: p.duck
          ? mergeDuck(
              speech
                .filter((c) => c.end > i.start && c.start < i.start + i.length)
                .map((c) => [Math.max(0, c.start - i.start), Math.min(i.length, c.end - i.start)]),
            )
          : [],
        duckLevel: 10 ** ((p.duckLevel ?? DEFAULT_DUCK_DB) / 20),
        duckFade: DUCK_FADE,
      }
    })
}
export function mixLevel(sound: ReturnType<typeof compileMix>[number], time: number) {
  const t = time - sound.start
  if (t < 0 || t >= sound.length) return 0
  const dip = duckAmount(sound.duck, t)
  const level = sound.duckLevel * dip + (1 - dip)
  return (
    sound.gain *
    (sound.levels ? 10 ** (levelAt(sound.levels.map(([at, db]) => ({ at, db })), t) / 20) : 1) *
    level *
    Math.min(1, sound.fadeIn ? t / sound.fadeIn : 1) *
    Math.min(1, sound.fadeOut ? (sound.length - t) / sound.fadeOut : 1)
  )
}
/** How an edit is exported. The shape (wide or tall) comes from the edit; these set its size and smoothness. */
export type FileOptions = { recover?:boolean; copy?:boolean; codec?: "h264" | "hevc" | "prores"; range?: { start: number; end: number }; verify?: boolean }
export type ExportOptions = FileOptions & { height: number; fps: number; /** Target loudness in LUFS, or leave out to keep levels as mixed. */ loudness?: number }
export const EXPORT_DEFAULT: ExportOptions = { height: 1080, fps: 30 }
export const EXPORT_HEIGHTS = [720, 1080, 1440, 2160]
export const EXPORT_RATES = [24, 30, 60]
export function renderSpec(doc: EditDocument, options: ExportOptions = EXPORT_DEFAULT) {
  const { height, fps } = options
  if (!EXPORT_HEIGHTS.includes(height) || !EXPORT_RATES.includes(fps)) throw Error('Choose a supported export size and frame rate.')
  const duration = editDuration(doc)
  const {start,end} = options.range ?? {start:0,end:duration}
  if (options.range && (![start,end].every(Number.isFinite) || start < 0 || end > duration + 1e-6 || end <= start))
    throw Error('Choose a start and end within the edit.')
  const frames = Math.ceil((end-start) * fps - 1e-7)
  if (frames < 1 || frames > 86400 * fps) throw Error('Choose an edit between one frame and 24 hours.')
  const long = (height * 16) / 9
  return {
    frames,
    fps,
    sounds: compileMix(doc),
    width: doc.format === 'landscape' ? long : height,
    height: doc.format === 'landscape' ? height : long,
  }
}

/** Source-only mode explicitly skips compositing, captions and the sound mix. */
export function sourceCuts(doc:EditDocument,range?:FileOptions['range']) {
  const clips=doc.items.filter(i=>i.kind==='clip').sort((a,b)=>a.start-b.start)
  const source=clips[0] && mediaById(doc,clips[0].media)
  if(!source || !clips.length) throw Error('Add a video first.')
  let cursor=range?.start??0
  const end=range?.end??editDuration(doc)
  const cuts:number[][]=[]
  const paths:string[]=[]
  for(const clip of clips){
    const from=Math.max(clip.start,range?.start??0), to=Math.min(clip.start+clip.length,end)
    if(to<=from) continue
    const p=clip.props
    if(Math.abs(from-cursor)>.001 || p?.reverse || p?.freeze || p?.speeds || (p?.rate??1)!==1)
      throw Error('Use consecutive cuts at normal speed.')
    const media=mediaById(doc,clip.media)
    if(!media) throw Error("Relink missing footage first.")
    paths.push(media.path)
    cuts.push([clip.sourceStart+from-clip.start,to-from])
    cursor=to
  }
  if(!cuts.length || Math.abs(end-cursor)>.001) throw Error('Choose a continuous video range.')
  return {source:paths[0],cuts,...(paths.some(path=>path!==paths[0])?{paths}:{})}
}
