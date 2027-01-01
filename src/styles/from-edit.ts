// Turns a finished edit into a style, so that a look that was set by hand can be used on the next
// video. Only how things look is taken: never the footage, the words that were said or the cuts.

import { CAPTION_SETTINGS } from '../edit-caption-look.ts'
import { editDuration, isClip, isVisual, mediaById, type ClipItem, type EditDocument, type ImageItem, type Item } from '../edit-doc.ts'
import type { Props } from '../edit-properties.ts'
import type { Recipe } from '../edit-styles.ts'
import { MAX_FIXED, type Fixed } from './fixed.ts'
import { liftOpening } from './opening.ts'
import { ranges } from '../edit-ranges.ts'
import { ADJUST } from './look.ts'
import { HOLDS, placePicture, placeText, type Hold, type Place } from './place.ts'

/** A file of the edit that the style needs a copy of, and the name it goes by until it has one. */
export type Wanted = { path: string; file: string }
const fileName = (path: string) => (path.split(/[\\/]/).pop() ?? 'file').replace(/[^A-Za-z0-9 ._()-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(-100) || 'file'
const common = <T,>(list: readonly T[]): T | undefined => {
  const counts = new Map<string, { value: T; count: number }>()
  for (const value of list) { const key = JSON.stringify(value) ?? ''; counts.set(key, { value, count: (counts.get(key)?.count ?? 0) + 1 }) }
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.value
}

/** The place that puts something where it is now. `put` says where a place would put it. */
function placeOf(p: Props, hold: Hold, size: number, put: (place: Place) => Props): Place {
  const spot: Place = { hold, x: 0, y: 0, size }
  for (const axis of ['x', 'y'] as const) {
    // A place moves things evenly, so two tries tell how far one step goes.
    const [near, far] = [put({ ...spot, [axis]: 4 })[axis]!, put({ ...spot, [axis]: 14 })[axis]!], step = (far - near) / 10
    if (step) spot[axis] = Math.min(100, Math.max(-100, Math.round((4 + ((p[axis] ?? 0) - near) / step) * 10) / 10))
  }
  return spot
}
const holdOf = (x: number, y: number): Hold => {
  const name = [y < -18 ? 'top' : y > 18 ? 'bottom' : '', x < -18 ? 'left' : x > 18 ? 'right' : ''].filter(Boolean).join('-') || 'center'
  return HOLDS.includes(name as Hold) ? name as Hold : 'center'
}

export function styleFromEdit(edit: EditDocument, name: string): { recipe: Recipe; files: Wanted[] } {
  const { doc, lifted } = liftOpening(edit), opening = lifted?.opening
  // A closing that a style added is not part of what was filmed.
  const closing = doc.items.find((item): item is ClipItem => isClip(item) && !!item.by?.part.startsWith('fixed:'))
  const total = editDuration({ ...doc, items: doc.items.filter(item => item !== closing) }), files: Wanted[] = []
  const need = (path: string) => {
    const old = files.find(entry => entry.path === path)
    if (old) return old.file
    let file = fileName(path)
    for (let at = 2; files.some(entry => entry.file === file); at++) file = fileName(path).replace(/(\.[^.]*)?$/, ` ${at}$1`)
    files.push({ path, file })
    return file
  }
  const whole = (item: Item) => item.length >= total * 0.9 && total > 0
  const pictures = doc.items.filter((item): item is ClipItem | ImageItem => isVisual(item))
  const shots = pictures.filter(item => item.kind === 'clip' && item !== closing && !item.props?.tuck).sort((a, b) => a.start - b.start)
  // The track with most footage is the one the style is about.
  const track = common(shots.map(item => item.track)), main = shots.filter(item => item.track === track)
  if (!main.length) throw Error('Put footage on the timeline first. A style is made from how it looks.')
  const look = <K extends keyof Props>(key: K) => common(main.map(item => item.props?.[key]))
  const spoken = main.filter(item => isClip(item) && mediaById(doc, item.media)?.transcript.length && item.props?.caption !== 'Off')
  const captionSet = Object.fromEntries(CAPTION_SETTINGS.flatMap(key => { const value = common(spoken.map(item => item.props?.[key])); return value === undefined ? [] : [[key, value]] })) as Props
  const scales = main.map(item => item.props?.scale ?? 100), closer = common(scales.filter(scale => scale > 101)), close = main.find(item => item.props?.scale === closer && closer !== undefined)
  const around = (at: number | undefined) => closer ? Math.min(100, Math.max(0, Math.round(50 + (at ?? 0) / (1 - closer / 100)))) : 50
  const joins = main.slice(1).map(item => item.transition?.kind ?? 'none' as const), blend = common(main.flatMap(item => item.transition ? [item.transition.length] : []))
  const titles = doc.items.filter(item => item.kind === 'text' && !whole(item) && !item.props?.sticker), title = titles[0]?.props
  const music = doc.items.find(item => item.kind === 'audio' && !mediaById(doc, item.media)?.transcript.length)

  const fixed: Fixed[] = []
  const add = (entry: Record<string, unknown>) => { if (fixed.length < MAX_FIXED) fixed.push({ id: `item-${fixed.length + 1}`, when: 'all', ...entry } as Fixed) }
  for (const item of doc.items) {
    const p = item.props ?? {}, behind = p.tuck ? { behind: true } : {}
    if (main.includes(item as ClipItem)) continue
    // A logo or a shade at the start or the end belongs to every video as well. Words there mostly belong to this one.
    const part: { when?: 'start' | 'end'; seconds?: number } | undefined = whole(item) ? {} : item.length > 30 || item.length < 0.5 || (item.kind === 'text' && !item.by?.part.startsWith('fixed:')) ? undefined
      : item.start <= 0.3 ? { when: 'start', seconds: Math.round(item.length * 10) / 10 } : item.start + item.length >= total - 0.3 ? { when: 'end', seconds: Math.round(item.length * 10) / 10 } : undefined
    if (!part) continue
    if (item.kind === 'text' && !p.sticker) {
      const size = Math.round((p.size ?? ranges.size[2]) / 480 * (doc.format === 'portrait' ? 1920 : 1080) / 10.8 * 10) / 10
      const hold = item.by?.place?.hold ?? holdOf((p.x ?? 0) + (p.align === 'Left' ? -42 : p.align === 'Right' ? 42 : 0), p.y ?? 0)
      const set = Object.fromEntries(['font', 'weight', 'italic', 'color', 'tracking', 'outline', 'outlineColor', 'boxOpacity', 'boxColor', 'boxPadX', 'boxPadY', 'boxRound'].flatMap(key => p[key as keyof Props] === undefined ? [] : [[key, p[key as keyof Props]]]))
      add({ kind: 'text', ...part, text: item.text, title: p.title ?? 'Bold', ...(Object.keys(set).length ? { set } : {}), ...behind, place: item.by?.place && !item.by.own ? item.by.place : placeOf(p, hold, size, place => placeText(place, doc.format, p.title)) })
    } else if (item.kind === 'image') {
      const media = mediaById(doc, item.media)
      if (!media) continue
      const base = { kind: 'picture', ...part, file: need(media.path), width: media.width, height: media.height, ...behind, ...(p.blend && p.blend !== 'source-over' ? { blend: p.blend } : {}), ...(p.opacity !== undefined && p.opacity < 100 ? { opacity: p.opacity } : {}) }
      if (!p.fit) { add({ ...base, cover: true, place: { hold: 'center', x: 0, y: 0, size: 100 } }); continue }
      const { w, h } = doc.format === 'portrait' ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 }, ratio = media.width / Math.max(1, media.height)
      const size = Math.round(Math.min(w / ratio, h) * (p.scale ?? 100) / 100 / 10.8 * 10) / 10
      add({ ...base, place: item.by?.place && !item.by.own ? item.by.place : placeOf(p, holdOf(p.x ?? 0, p.y ?? 0), Math.min(100, Math.max(1, size)), place => placePicture(place, doc.format, media.width, media.height)) })
    } else if (item.kind === 'shape' && item.shape === 'rectangle' && item.fill.kind === 'gradient' && item.fill.toOpacity !== undefined && (item.width >= 100 || Math.abs(item.fill.angle % 180) < 1)) {
      const tall = doc.format === 'portrait' ? 16 / 9 : 9 / 16, side = Math.abs(item.fill.angle % 180) < 1, size = Math.round(Math.min(100, side ? item.width : item.height / tall))
      add({ kind: 'shade', ...part, color: item.fill.to, opacity: item.fill.toOpacity, from: side ? Math.abs(item.fill.angle) < 1 ? 'right' : 'left' : (p.y ?? 0) < 0 ? 'top' : size >= 99 && item.fill.fromOpacity ? 'all' : 'bottom', size: Math.max(5, size), ...behind, place: { hold: 'center', x: 0, y: 0, size: 100 } })
    }
  }
  const ending = closing && mediaById(doc, closing.media), start = opening && isClip(opening) ? mediaById(doc, opening.media) : undefined
  if (start) add({ kind: 'video', file: need(start.path), width: start.width, height: start.height, seconds: opening!.length, when: 'before', place: { hold: 'center', x: 0, y: 0, size: 100 } })
  if (ending) add({ kind: 'video', file: need(ending.path), width: ending.width, height: ending.height, seconds: closing.length, when: 'after', place: { hold: 'center', x: 0, y: 0, size: 100 } })
  const fonts = (doc.fonts ?? []).map(font => ({ name: font.name, file: need(font.path) }))
  const clean = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T
  const grain = common(main.map(item => item.effects.includes('grain') ? item.props?.fx?.grain ?? item.props?.intensity ?? 80 : undefined))
  const push = common(main.map(item => item.effects.includes('slow-zoom') ? Math.round((item.props?.fx?.['slow-zoom'] ?? item.props?.intensity ?? 80) * 0.15 * 10) / 10 : 0)) ?? 0
  const recipe = clean<Recipe>({
    version: 2, name, category: 'Saved',
    shot: Math.min(30, Math.max(0.5, Math.round(main.reduce((sum, item) => sum + item.length, 0) / main.length * 2) / 2)),
    transition: common(joins) ?? 'none', filter: look('filter') ?? '', title: title?.title ?? 'Bold', caption: (spoken.length ? common(spoken.map(item => item.props?.caption)) : undefined) ?? 'Highlight',
    intensity: look('filter') ? look('intensity') ?? 100 : undefined, blend,
    adjust: main.some(item => ADJUST.some(key => item.props?.[key])) ? Object.fromEntries(ADJUST.flatMap(key => look(key) ? [[key, look(key)]] : [])) : undefined,
    effect: common(main.map(item => item.effects.find(effect => effect !== 'grain' && effect !== 'slow-zoom'))),
    captionSet: Object.keys(captionSet).length ? captionSet : undefined,
    titleSet: title && Object.keys(title).length ? clean({ font: title.font, weight: title.weight, color: title.color, tracking: title.tracking, animation: title.animation }) : undefined,
    grade: look('grade'), roomGrade: look('roomGrade'), behind: look('behind'),
    zoom: closer && close && closer <= 200 ? { to: closer, x: around(close.props?.x), y: around(close.props?.y), push } : push ? { to: 100, x: 50, y: 50, push } : undefined,
    grain, voice: main.some(item => item.props?.studio) || undefined,
    music: music ? { gain: music.props?.gain ?? 0, dip: music.props?.duck ? music.props.duckLevel ?? -12 : 0 } : undefined,
    master: doc.master && { loudness: doc.master.loudness, even: doc.master.even, small: doc.master.small },
    cards: doc.cards, fixed: fixed.length ? fixed : undefined, fonts: fonts.length ? fonts : undefined,
  })
  return { recipe, files }
}

/** The style with the names its files got in its own folder. */
export function withFiles(recipe: Recipe, names: ReadonlyMap<string, string>): Recipe {
  const named = (file: string) => names.get(file) ?? file
  return { ...recipe, ...(recipe.fixed ? { fixed: recipe.fixed.map(entry => 'file' in entry ? { ...entry, file: named(entry.file) } : entry) } : {}), ...(recipe.fonts ? { fonts: recipe.fonts.map(font => ({ ...font, file: named(font.file) })) } : {}) }
}
