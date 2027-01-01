// The editor's one list of operations. A button, a keyboard shortcut, the Ctrl K palette and the
// AI assistant all run an action from here, so anything a person can do by hand can be asked for
// in words, and the other way round. An action is pure: it takes the document and a small
// context and returns the next document (or throws a message that says how to fix the request).
// Times are in seconds.

import { replaceWords } from './edit-words.ts'
import { actionForKey as sharedActionForKey, type KeyMap } from './shared/keys.ts'
import {
  addText, addTrack, deleteItem, EFFECTS, editDuration, findItem, isClip, isLayer, isShape, isText, isVisual, laneOf, LAYER_EFFECTS, mediaById, trackHasWords, SHAPES, moveItem, placeMedia, removeTrack,
  renameTrack, rippleDelete, setEditName, setFormat, setTransition, splitAt, toggleEffect, topVisualAt, TRANSITIONS, updateText, DEFAULT_TRANSITION,
  MAX_TRANSITION, MIN_TRANSITION,
  type EditDocument, type EffectKind, type Item, type LayerEffect, type Paint, type ShapeItem, type ShapeKind, type TransitionKind,
} from './edit-doc.ts'
import { duplicateItems, linkItems, resizeItem, trimAt } from './edit-precision.ts'
import { frameLayers, lockedChange, setProps } from './edit-render.ts'
import { DEFAULT_RAMP, shapeLevels } from './edit-levels.ts'
import { DEFAULT_SPEED_RAMP, RATE_MAX, RATE_MIN, sourceEnd, speedText } from './edit-time.ts'
import { rampSpeed } from './edit-retime.ts'
import { playOnce, repeatSound } from './edit-repeat.ts'
import { DEFAULT_FREEZE, freezeFrame, MAX_FREEZE } from './edit-retime.ts'
import { addLayer, addShape, effectAmount, enableEffect, moveEffect, separateAudio, updateLayer, updateShape, SHAPE_DEFAULTS } from './edit-elements.ts'
import { MARK_STATES, type MarkState } from './shared/marks.ts'
import { addMarker, clearMarkers, markerNear, markersOf, removeMarker, rippleRemove, setMarkerState, updateMarker } from './edit-markers.ts'
import { breakLines, cardKinds, CARD_PLACES, cardText, showWordsAs, trackCards } from './styles/moments.ts'
import { findStyle, isTitle, ownStyles, recipes, styleDraft, styleGroups, type Group } from './edit-styles.ts'
import { CAPTION_BOXES, CAPTION_GROWS, CAPTION_ALIGNS, CAPTION_CASES, CAPTION_EMPHASIS, CAPTION_FITS, CAPTION_MOTIONS, CAPTION_SPLITS, withCaptionStyle } from './edit-caption-look.ts'
import { stickers, ALIGNS, BEHIND, captions, FONTS, WEIGHTS, filters, MASK_SHAPES, ranges, titles, type Mask, type MaskShape, type Numeric, type Props } from './edit-properties.ts'
import { GRAPHICS, graphicOf } from './edit-graphics.ts'
import { masterAction } from './edit-master.ts'
import { cardAction } from './styles/card-action.ts'
import { gradeActions } from './grade/actions.ts'
import { gradeWords } from './grade/grade.ts'
import { motionActions, motionSummary } from './edit-motion-actions.ts'
import { settleMotion } from './edit-motion.ts'
import { askLine } from './edit-lines.ts'
import { MAX_THUMB_TITLE, putThumb, readTags, setPost, setThumbs, THUMB_PLACES, type Thumb } from './edit-post.ts'

export type Value = number | string | boolean
export type Args = Record<string, Value>
export type ActionCall = { id: string; args: Args }
export type ActionGroup = 'Cut' | 'Timing' | 'Picture' | 'Sound' | 'Text' | 'Tracks' | 'Project' | 'Media' | 'Markers' | 'Shapes' | 'Layers' | 'Motion'

export type Param = {
  name: string
  type: 'number' | 'text' | 'choice' | 'flag'
  hint: string
  optional?: boolean
  min?: number
  max?: number
  choices?: readonly string[]
}

/** What an action may read: the document, the playhead and the selected item ids (the first is the main one). */
export type ActionContext = { doc: EditDocument; time: number; selection: readonly string[] }

export type ActionDef = {
  id: string
  label: string
  group: ActionGroup
  description: string
  keywords?: string
  /** Canonical keys such as "s", "delete", "[" or "ctrl+d". */
  keys?: readonly string[]
  params: readonly Param[]
  /** What the action works on, so a menu can grey it out: a picked item, or nothing in particular. */
  needs?: 'item' | 'visual' | 'clip' | 'text' | 'selection2'
  run: (ctx: ActionContext, args: Args) => EditDocument
}

const round = (value: number) => Math.round(value * 1000) / 1000
const fail = (message: string): never => { throw Error(message) }

// ----------------------------------------------------------------- reading arguments

function num(args: Args, name: string, fallback?: number): number {
  const raw = args[name]
  if (raw === undefined || raw === '') {
    if (fallback === undefined) fail(`“${name}” is missing.`)
    return fallback!
  }
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isFinite(value)) fail(`“${name}” must be a number.`)
  return value
}
function str(args: Args, name: string, fallback?: string): string {
  const raw = args[name]
  if (typeof raw === 'string' && raw.trim()) return raw.trim()
  if (typeof raw === 'number') return String(raw)
  if (fallback === undefined) fail(`“${name}” is missing.`)
  return fallback!
}
function flag(args: Args, name: string, fallback: boolean): boolean {
  const raw = args[name]
  if (typeof raw === 'boolean') return raw
  if (raw === 'true' || raw === 'on' || raw === 'yes') return true
  if (raw === 'false' || raw === 'off' || raw === 'no') return false
  return fallback
}
function oneOf<T extends string>(args: Args, name: string, choices: readonly T[], fallback?: T): T {
  const raw = str(args, name, fallback)
  const found = choices.find(choice => choice.toLowerCase() === raw.toLowerCase())
  return found ?? fail(`“${name}” must be one of ${choices.join(', ')}.`)
}

/** The visual shots in play order: what a person calls “scene 2”. */
export const sceneList = (doc: EditDocument) => doc.items.filter(isVisual).sort((a, b) => a.start - b.start)

/** The item an action is about: one named by id, one named by scene number, the selection, or the picture under the playhead. */
export function targetItem(ctx: ActionContext, args: Args): Item {
  if (typeof args.item === 'string' && args.item) return findItem(ctx.doc, args.item) ?? fail(`There is no item ${args.item} in this edit.`)
  if (args.scene !== undefined && args.scene !== '') {
    const number = num(args, 'scene')
    const shots = sceneList(ctx.doc)
    return shots[number - 1] ?? fail(`There is no scene ${number}. This edit has ${shots.length}.`)
  }
  const picked = ctx.selection.map(id => findItem(ctx.doc, id)).find(Boolean)
  if (picked) return picked
  return topVisualAt(ctx.doc, ctx.time) ?? fail('Select an item on the timeline first, or give its scene number.')
}
const visualTarget = (ctx: ActionContext, args: Args) => {
  const item = targetItem(ctx, args)
  return isVisual(item) ? item : fail('That works on footage and pictures. Select one first.')
}
const clipTarget = (ctx: ActionContext, args: Args) => {
  const item = targetItem(ctx, args)
  return isClip(item) ? item : fail('That works on video footage. Select a clip first.')
}

/** A track named by number (1 is the bottom track), by id, or by its name. */
export function targetTrack(doc: EditDocument, args: Args, name = 'track') {
  const raw = args[name]
  if (raw === undefined || raw === '') return undefined
  const text = String(raw).trim().toLowerCase()
  const byNumber = /^\d+$/.test(text) ? doc.tracks[Number(text) - 1] : undefined
  return byNumber ?? doc.tracks.find(track => track.id === text || track.name.toLowerCase() === text) ?? fail(`There is no track “${raw}”. This edit has ${doc.tracks.length}.`)
}

/** A free spot for a text on the track under the playhead, adding a track when that spot is taken. */
function textSpot(doc: EditDocument, at: number, length: number, wanted?: string) {
  const base = wanted ?? topVisualAt(doc, at)?.track ?? doc.tracks[doc.tracks.length - 1].id
  const clash = doc.items.some(item => item.kind === 'text' && item.track === base && item.start < at + length && item.start + item.length > at)
  if (!clash) return { doc, track: base }
  const layer = addTrack(doc)
  return layer ? { doc: layer.doc, track: layer.id } : fail('There is no room for more text here and no more tracks can be added.')
}

const COLOURS: Record<string, string> = {
  white: '#ffffff', black: '#000000', red: '#ff4d4d', orange: '#ff9f43', yellow: '#ffd84d', green: '#4ade80', lime: '#cefa72', teal: '#2dd4bf',
  gold: '#f0b93a', silver: '#c9ced6', brown: '#7a4d2c', blue: '#4d8dff', sky: '#6cc4ff', purple: '#a66bff', pink: '#ff7ab8', gray: '#9aa0a6', grey: '#9aa0a6',
}
/** A colour given as #rrggbb, #rgb or a plain name such as “orange”. */
function colour(args: Args, name: string, fallback?: string): string {
  const raw = str(args, name, fallback).toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw
  if (/^#[0-9a-f]{3}$/.test(raw)) return '#' + [...raw.slice(1)].map(c => c + c).join('')
  return COLOURS[raw] ?? fail(`“${name}” must be a colour such as #ff8800 or one of ${Object.keys(COLOURS).join(', ')}.`)
}
const GRAPHIC_NAMES = [...GRAPHICS.map(graphic => graphic.name), ...stickers]
/** Reads "Tree gold, Star #ffffff" against the parts a graphic has. */
function partColours(name: string, text: string): Record<string, string> {
  const parts = Object.keys(graphicOf(name)?.parts ?? {})
  if (!parts.length) fail(`The colors of ${name} cannot be changed.`)
  return Object.fromEntries(text.split(/[,;\n]+/).map(entry => entry.trim()).filter(Boolean).map(entry => {
    const [, said, value] = /^(.+?)\s*(?:[:=]|\s)\s*(\S+)$/.exec(entry) ?? []
    const part = parts.find(part => part.toLowerCase() === said?.trim().toLowerCase()) ?? fail(`${name} has these parts: ${parts.join(', ')}.`)
    return [part, colour({ color: value }, 'color')]
  }))
}
const has = (args: Args, name: string) => args[name] !== undefined && args[name] !== ''

/** A free spot on the overlay lane (titles, shapes and layers share it) near the playhead, adding a track when it is taken. */
function overlaySpot(doc: EditDocument, at: number, length: number, wanted?: string) {
  const base = wanted ?? topVisualAt(doc, at)?.track ?? doc.tracks[doc.tracks.length - 1].id
  const clash = doc.items.some(item => laneOf(item) === 'text' && item.track === base && item.start < at + length && item.start + item.length > at)
  if (!clash) return { doc, track: base }
  const layer = addTrack(doc)
  return layer ? { doc: layer.doc, track: layer.id } : fail('There is no room here and no more tracks can be added.')
}

function setNumeric(ctx: ActionContext, args: Args, item: Item, name: Numeric, value: number) {
  const [min, max] = ranges[name]
  if (value < min || value > max) fail(`${name} goes from ${min} to ${max}.`)
  return setProps(ctx.doc, item.id, { [name]: value } as Props)
}

// --------------------------------------------------------------------- the actions

const choose = (name: string, hint: string, choices: readonly string[], optional = false): Param => ({ name, type: 'choice', hint, choices, optional })
const at = (hint = 'Time in seconds on the timeline; the playhead when left out'): Param => ({ name: 'at', type: 'number', hint, optional: true, min: 0 })
const itemParams: readonly Param[] = [
  { name: 'item', type: 'text', hint: 'Id such as i3; the selected item when left out', optional: true },
  { name: 'scene', type: 'number', hint: 'Or its scene number', optional: true, min: 1 },
]
const trackParam: Param = { name: 'track', type: 'text', hint: 'Track number (1 is the bottom track) or its name', optional: true }
/** The installed fonts, and those this edit has from files. */
const fontsOf = (doc: EditDocument) => [...FONTS, ...(doc.fonts ?? []).map(font => font.name)]
const STYLE_PARTS = ['Colour', 'Zoom', 'Transitions', 'Captions', 'Titles', 'Cards', 'Mix', 'Fixed items'] as const
/** Captions have an action of their own. */
const numeric = (Object.keys(ranges) as Numeric[]).filter(name => !name.startsWith('caption'))

const trackFlag = (id: string, label: string, key: 'muted' | 'locked' | 'hidden', on: boolean): ActionDef => ({
  id, label, group: 'Tracks', description: `${label} a track`, params: [{ name: 'track', type: 'text', hint: 'Track number (1 is the bottom track) or its name' }],
  run: ({ doc }, args) => {
    const track = targetTrack(doc, args) ?? fail('Say which track.')
    if (!!track![key] === on) fail(`${track!.name} is already ${on ? '' : 'not '}${key}.`)
    return { ...doc, updatedAt: Date.now(), tracks: doc.tracks.map(entry => entry === track ? { ...entry, [key]: on } : entry) }
  },
})

const captionFlag = (id: string, label: string, hide: boolean): ActionDef => ({
  id, label, group: 'Tracks', keywords: 'subtitles eye visibility', params: [{ name: 'track', type: 'text', hint: 'Track number or name; every track when left out', optional: true }],
  description: hide ? 'Leave the captions out of the video. Their words stay on the track, to edit, search and cut by.' : 'Show the captions in the video again after hiding them.',
  run: ({ doc }, args) => {
    const only = args.track === undefined || args.track === '' ? undefined : targetTrack(doc, args) ?? fail('Say which track.')
    const affected = doc.tracks.filter(track => (!only || track === only) && trackHasWords(doc, track.id))
    if (!affected.length) fail('There are no captions there.')
    if (affected.every(track => !!track.captionsHidden === hide)) fail(`The captions are already ${hide ? 'hidden' : 'showing'}.`)
    return { ...doc, updatedAt: Date.now(), tracks: doc.tracks.map(track => affected.includes(track) ? { ...track, captionsHidden: hide } : track) }
  },
})

export const ACTIONS: readonly ActionDef[] = [
  {
    id: 'split', label: 'Split at the playhead', group: 'Cut', keys: ['s'], needs: 'item', keywords: 'cut razor divide',
    description: 'Split an item in two at a time on the timeline.', params: [...itemParams, at()],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      const time = num(args, 'at', ctx.time)
      const next = splitAt(ctx.doc, item.id, time)
      return next === ctx.doc ? fail(`That item does not cross ${time.toFixed(1)} s. Choose a time inside it.`) : next
    },
  },
  {
    id: 'delete', label: 'Delete', group: 'Cut', keys: ['delete', 'backspace'], needs: 'item', keywords: 'remove ripple',
    description: 'Delete an item. A single picture closes its gap on the track.', params: itemParams,
    run: (ctx, args) => deleteItem(ctx.doc, targetItem(ctx, args).id),
  },
  {
    id: 'delete-range', label: 'Cut out a time range', group: 'Cut', keywords: 'ripple remove section',
    description: 'Remove a time range from every unlocked track and close the gap.',
    params: [{ name: 'start', type: 'number', hint: 'Start in seconds', min: 0 }, { name: 'end', type: 'number', hint: 'End in seconds', min: 0 }, { name: 'track', type: 'text', hint: 'Only this track; all tracks when left out', optional: true }],
    run: (ctx, args) => {
      const start = num(args, 'start')
      const end = num(args, 'end')
      if (end <= start) fail('The end must come after the start.')
      const track = targetTrack(ctx.doc, args)
      return rippleDelete(ctx.doc, { start, end }, track ? [track.id] : undefined)
    },
  },
  {
    id: 'trim-start', label: 'Trim the start to the playhead', group: 'Cut', keys: ['['], needs: 'item', keywords: 'shorten head',
    description: 'Cut away the part of an item before a time.', params: [...itemParams, at()],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      const next = trimAt(ctx.doc, item.id, num(args, 'at', ctx.time), 'in')
      return next === ctx.doc ? fail('Choose a time inside the item, and unlock its track.') : next
    },
  },
  {
    id: 'trim-end', label: 'Trim the end to the playhead', group: 'Cut', keys: [']'], needs: 'item', keywords: 'shorten tail',
    description: 'Cut away the part of an item after a time.', params: [...itemParams, at()],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      const next = trimAt(ctx.doc, item.id, num(args, 'at', ctx.time), 'out')
      return next === ctx.doc ? fail('Choose a time inside the item, and unlock its track.') : next
    },
  },
  {
    id: 'set-length', label: 'Set the length', group: 'Cut', needs: 'item', keywords: 'duration longer shorter',
    description: 'Make an item a given number of seconds long, keeping its start.', params: [...itemParams, { name: 'length', type: 'number', hint: 'Length in seconds', min: 0.05 }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      const length = num(args, 'length')
      const next = resizeItem(ctx.doc, item.id, 'out', item.start + length)
      return next === ctx.doc ? fail('That length does not fit. There may be no footage left or another item in the way.') : next
    },
  },
  {
    id: 'move', label: 'Move an item', group: 'Cut', needs: 'item', keywords: 'position start track',
    description: 'Move an item to a start time and/or another track.', params: [...itemParams, { name: 'start', type: 'number', hint: 'New start in seconds', optional: true, min: 0 }, trackParam],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      const track = targetTrack(ctx.doc, args)
      const next = moveItem(ctx.doc, item.id, { start: num(args, 'start', item.start), track: track?.id ?? item.track })
      return next === ctx.doc ? fail('There is no room there. Free that spot or unlock the track first.') : next
    },
  },
  {
    id: 'duplicate', label: 'Duplicate', group: 'Cut', keys: ['ctrl+d'], needs: 'item', keywords: 'copy clone',
    description: 'Copy an item to just after itself.', params: itemParams,
    run: (ctx, args) => {
      const ids = ctx.selection.length > 1 && args.item === undefined && args.scene === undefined ? [...ctx.selection] : [targetItem(ctx, args).id]
      const next = duplicateItems(ctx.doc, ids)
      return next === ctx.doc ? fail('There is no room after it. Make space or unlock its track first.') : next
    },
  },
  {
    id: 'link', label: 'Link or unlink the selection', group: 'Cut', keys: ['ctrl+l'], needs: 'selection2', keywords: 'group together',
    description: 'Link the selected items so they move together; selecting linked items again unlinks them.', params: [{ name: 'items', type: 'text', hint: 'Comma separated item ids; the selection when left out', optional: true }],
    run: (ctx, args) => {
      const ids = typeof args.items === 'string' && args.items ? args.items.split(',').map(id => id.trim()).filter(Boolean) : [...ctx.selection]
      if (ids.length < 2) fail('Select two or more items to link.')
      const next = linkItems(ctx.doc, ids)
      return next === ctx.doc ? fail('Those items could not be linked.') : next
    },
  },
  {
    id: 'set-speed', label: 'Set the speed', group: 'Timing', needs: 'clip', keywords: 'slow fast rate retime',
    description: 'Play a clip faster or slower. The clip gets shorter or longer to match and the items after it follow.', params: [...itemParams, { name: 'rate', type: 'number', hint: 'Speed from 0.25 (quarter) to 4 (four times)', min: 0.25, max: 4 }],
    run: (ctx, args) => {
      const item = clipTarget(ctx, args)
      const rate = num(args, 'rate')
      if (rate < 0.25 || rate > 4) fail('Speed can be set from 0.25x to 4x.')
      const next = setProps(ctx.doc, item.id, { rate })
      return next === ctx.doc ? fail('That speed would make the shot too short.') : next
    },
  },
  {
    id: 'set-effect', label: 'Add or remove an effect', group: 'Picture', needs: 'visual', keywords: 'punch zoom glow grain vignette',
    description: 'Turn a look effect on or off for a clip or picture.', params: [...itemParams, choose('kind', 'Which effect', EFFECTS.map(entry => entry.kind)), { name: 'on', type: 'flag', hint: 'true to add, false to remove (default true)', optional: true }],
    run: (ctx, args) => {
      const item = visualTarget(ctx, args)
      const kind = oneOf(args, 'kind', EFFECTS.map(entry => entry.kind)) as EffectKind
      const on = flag(args, 'on', true)
      if (item.effects.includes(kind) === on) fail(`${EFFECTS.find(entry => entry.kind === kind)!.label} is already ${on ? 'on' : 'off'}.`)
      return toggleEffect(ctx.doc, item.id, kind)
    },
  },
  {
    id: 'set-transition', label: 'Set the transition in', group: 'Picture', needs: 'visual', keywords: 'crossfade swipe wipe blend',
    description: 'Blend into a picture from the one before it. Use kind "none" for a straight cut.', params: [...itemParams, choose('kind', 'Transition, or none', ['none', ...TRANSITIONS.map(entry => entry.kind)]), { name: 'length', type: 'number', hint: `Seconds, ${MIN_TRANSITION} to ${MAX_TRANSITION}`, optional: true, min: MIN_TRANSITION, max: MAX_TRANSITION }],
    run: (ctx, args) => {
      const item = visualTarget(ctx, args)
      if (item.start <= 0) fail('Nothing comes before this picture.')
      const kind = oneOf(args, 'kind', ['none', ...TRANSITIONS.map(entry => entry.kind)])
      const length = Math.min(MAX_TRANSITION, Math.max(MIN_TRANSITION, num(args, 'length', item.transition?.length ?? DEFAULT_TRANSITION)))
      return setTransition(ctx.doc, item.id, kind === 'none' ? null : { kind: kind as TransitionKind, length })
    },
  },
  {
    id: 'set-filter', label: 'Set the color look', group: 'Picture', needs: 'visual', keywords: 'grade look noir vivid',
    description: 'Colour-grade a clip or picture with a named filter, or none.', params: [...itemParams, choose('name', 'Filter name, or none', ['none', ...Object.keys(filters)])],
    run: (ctx, args) => {
      const item = visualTarget(ctx, args)
      const name = oneOf(args, 'name', ['none', ...Object.keys(filters)])
      return setProps(ctx.doc, item.id, { filter: name === 'none' ? undefined : name })
    },
  },
  {
    id: 'set-adjust', label: 'Adjust a look value', group: 'Picture', needs: 'item', keywords: 'position scale rotation opacity brightness contrast saturation warmth crop',
    description: 'Set one numeric property of an item: ' + numeric.map(name => `${name} (${ranges[name][0]} to ${ranges[name][1]})`).join(', ') + '.',
    params: [...itemParams, choose('property', 'Which property', numeric), { name: 'value', type: 'number', hint: 'The new value' }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      const name = oneOf(args, 'property', numeric)
      return setNumeric(ctx, args, item, name, num(args, 'value'))
    },
  },
  {
    id: 'set-blend', label: 'Set the blend mode', group: 'Picture', needs: 'visual', keywords: 'screen multiply overlay',
    description: 'How a picture blends with what is under it.', params: [...itemParams, choose('mode', 'Blend mode', ['source-over', 'screen', 'multiply', 'overlay'])],
    run: (ctx, args) => setProps(ctx.doc, visualTarget(ctx, args).id, { blend: oneOf(args, 'mode', ['source-over', 'screen', 'multiply', 'overlay']) }),
  },
  {
    id: 'set-volume', label: 'Set the volume', group: 'Sound', needs: 'item', keywords: 'louder quieter gain level',
    description: 'Set an item\'s level in decibels: 0 is as recorded, 6 is twice as strong, -60 is silent.', params: [...itemParams, { name: 'db', type: 'number', hint: '-60 to 12', min: -60, max: 12 }],
    run: (ctx, args) => setNumeric(ctx, args, targetItem(ctx, args), 'gain', num(args, 'db')),
  },
  {
    id: 'shape-volume', label: 'Change the volume over time', group: 'Sound', needs: 'item', keywords: 'rise fall swell dip automation points louder quieter',
    description: 'Bring part of a sound to another level, with a smooth change on each side. Use it to let music rise after a line or fall away under one. Levels are on top of the volume of the item. Use clear to take all changes away.',
    params: [...itemParams,
      { name: 'from', type: 'number', hint: 'Second on the timeline where the new level is reached; the start of the item when left out', optional: true, min: 0 },
      { name: 'to', type: 'number', hint: 'Second on the timeline where it ends; the end of the item when left out', optional: true, min: 0 },
      { name: 'db', type: 'number', hint: 'Change in dB, -60 to 12; 0 is the normal volume of the item', optional: true, min: -60, max: 12 },
      { name: 'ramp', type: 'number', hint: `Seconds each change takes; ${DEFAULT_RAMP} when left out`, optional: true, min: 0.02, max: 30 },
      { name: 'clear', type: 'flag', hint: 'true to take all volume changes away', optional: true }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      if (item.kind !== 'audio' && !isClip(item)) return fail('Only something with sound has a volume.')
      if (flag(args, 'clear', false)) return item.props?.levels ? setProps(ctx.doc, item.id, { levels: undefined }) : fail('Its volume does not change over time.')
      const [from, to] = [num(args, 'from', item.start) - item.start, num(args, 'to', item.start + item.length) - item.start]
      if (to - from < 0.02 || to <= 0 || from >= item.length) fail(`${item.id} plays from ${round(item.start)}s to ${round(item.start + item.length)}s. Choose a stretch inside that.`)
      return setProps(ctx.doc, item.id, { levels: shapeLevels(item.props?.levels, item.length, { from, to, db: num(args, 'db'), ramp: num(args, 'ramp', DEFAULT_RAMP) }) })
    },
  },
  {
    id: 'ramp-speed', label: 'Change the speed over time', group: 'Timing', needs: 'clip', keywords: 'ramp slow motion fast forward gradual smooth',
    description: 'Play part of a clip faster or slower, with a smooth change of speed on each side. Captions, titles over it and everything after it follow, and voices keep their pitch. Give the stretch in the timeline as it is now; it gets shorter or longer. Use set-speed for one speed all the way.',
    params: [...itemParams,
      { name: 'from', type: 'number', hint: 'Second on the timeline where the new speed is reached', optional: true, min: 0 },
      { name: 'to', type: 'number', hint: 'Second on the timeline where it ends', optional: true, min: 0 },
      { name: 'rate', type: 'number', hint: 'Speed from 0.25 (quarter) to 4 (four times)', optional: true, min: RATE_MIN, max: RATE_MAX },
      { name: 'ramp', type: 'number', hint: `Seconds each change takes; ${DEFAULT_SPEED_RAMP} when left out`, optional: true, min: 0, max: 10 },
      { name: 'clear', type: 'flag', hint: 'true to play all of it at normal speed again', optional: true }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      if (flag(args, 'clear', false)) return rampSpeed(ctx.doc, item.id)
      const [from, to] = [num(args, 'from', item.start), num(args, 'to', item.start + item.length)]
      if (Math.min(to, item.start + item.length) - Math.max(from, item.start) < 0.1) fail(`${item.id} plays from ${round(item.start)}s to ${round(item.start + item.length)}s. Choose a stretch inside that, at least 0.1s long.`)
      const rate = num(args, 'rate')
      if (rate < RATE_MIN || rate > RATE_MAX) fail('Speed can be set from 0.25x to 4x.')
      return rampSpeed(ctx.doc, item.id, { from, to, rate, ramp: num(args, 'ramp', DEFAULT_SPEED_RAMP) })
    },
  },
  {
    id: 'repeat-sound', label: 'Repeat a sound', group: 'Sound', needs: 'item', keywords: 'loop again fill music',
    description: 'Play a sound again and again as one item, until a moment or the end of the edit. It stops before the next sound on its track, so delete copies placed by hand first.',
    params: [...itemParams, { name: 'to', type: 'number', hint: 'Second on the timeline to run to; the end of the edit when left out', optional: true, min: 0 }, { name: 'on', type: 'flag', hint: 'false to play it only once', optional: true }],
    run: (ctx, args) => {
      const { id } = targetItem(ctx, args)
      return flag(args, 'on', true) ? repeatSound(ctx.doc, id, has(args, 'to') ? num(args, 'to') : undefined) : playOnce(ctx.doc, id)
    },
  },
  {
    id: 'set-fade', label: 'Set fades', group: 'Sound', needs: 'item', keywords: 'fade in out',
    description: 'Fade a sound in and/or out, in seconds.', params: [...itemParams, { name: 'in', type: 'number', hint: 'Fade in seconds', optional: true, min: 0, max: 30 }, { name: 'out', type: 'number', hint: 'Fade out seconds', optional: true, min: 0, max: 30 }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      let next = ctx.doc
      if (args.in !== undefined) next = setNumeric({ ...ctx, doc: next }, args, item, 'fadeIn', num(args, 'in'))
      if (args.out !== undefined) next = setNumeric({ ...ctx, doc: next }, args, item, 'fadeOut', num(args, 'out'))
      return next === ctx.doc ? fail('Give a fade “in” or “out” length.') : next
    },
  },
  {
    id: 'mute-item', label: 'Mute or unmute an item', group: 'Sound', needs: 'item', keywords: 'silence',
    description: 'Silence the sound of a clip or sound item.', params: [...itemParams, { name: 'on', type: 'flag', hint: 'true to mute (default), false to unmute', optional: true }],
    run: (ctx, args) => setProps(ctx.doc, targetItem(ctx, args).id, { muted: flag(args, 'on', true) }),
  },
  {
    id: 'set-ducking', label: 'Lower music under speech', group: 'Sound', needs: 'item', keywords: 'duck balance',
    description: 'Dip a music item while words are spoken.', params: [...itemParams, { name: 'on', type: 'flag', hint: 'true to turn on (default)', optional: true }, { name: 'db', type: 'number', hint: 'How far it dips, -40 to 0', optional: true, min: -40, max: 0 }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      if (item.kind !== 'audio') fail('Ducking works on a sound item.')
      let next = setProps(ctx.doc, item.id, { duck: flag(args, 'on', true) })
      if (args.db !== undefined) next = setNumeric({ ...ctx, doc: next }, args, item, 'duckLevel', num(args, 'db'))
      return next
    },
  },
  {
    id: 'set-enhance', label: 'Clean up the sound', group: 'Sound', needs: 'item', keywords: 'noise reduction dialogue',
    description: 'Takes out background noise. studio gives a voice an even, clear studio sound; given alone it leaves the noise setting as it is.', params: [...itemParams, { name: 'on', type: 'flag', hint: 'true to turn on (default)', optional: true }, { name: 'strength', type: 'number', hint: 'Noise taken out in dB: 6 light, 10 normal, 20 strong. Strong can make a voice sound hollow', optional: true, min: 3, max: 30 }, { name: 'studio', type: 'flag', hint: 'An even, clear studio voice', optional: true }],
    run: (ctx, args) => args.strength !== undefined && !(num(args, 'strength') >= 3 && num(args, 'strength') <= 30) ? fail('Noise clean-up goes from 3 to 30 dB.') : setProps(ctx.doc, targetItem(ctx, args).id, { ...(has(args, 'studio') && !has(args, 'on') && !has(args, 'strength') ? {} : { enhance: flag(args, 'on', true) }), ...(has(args, 'studio') ? { studio: flag(args, 'studio', true) || undefined } : {}), ...(args.strength !== undefined ? { noise: num(args, 'strength') } : {}) }),
  },
  {
    id: 'add-text', label: 'Add text', group: 'Text', keys: ['t'], keywords: 'title caption lower third',
    description: 'Show a short text on screen.', params: [{ name: 'text', type: 'text', hint: 'The words, 200 characters at most' }, at(), { name: 'length', type: 'number', hint: 'Seconds on screen (default 2.5)', optional: true, min: 0.2 }, { name: 'style', type: 'choice', hint: 'Title style', choices: titles, optional: true }],
    run: (ctx, args) => {
      const time = num(args, 'at', ctx.time)
      const length = num(args, 'length', 2.5)
      const spot = textSpot(ctx.doc, time, length)
      const added = addText(spot.doc, { track: spot.track, start: time }, str(args, 'text', 'Your text'), length) ?? fail('This edit cannot take more text.')
      return args.style ? setProps(added.doc, added.id, { title: oneOf(args, 'style', titles) }) : added.doc
    },
  },
  {
    id: 'edit-text', label: 'Change a text', group: 'Text', needs: 'text', keywords: 'rewrite words',
    description: 'Replace the words of a text item.', params: [...itemParams, { name: 'text', type: 'text', hint: 'The new words' }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      return isText(item) ? updateText(ctx.doc, item.id, { text: str(args, 'text') }) : fail('That works on a text item.')
    },
  },
  {
    id: 'show-words-as', label: 'Show spoken words as a card', group: 'Text', keywords: 'scripture verse bible big word number card emphasis',
    description: 'Shows what is said between two moments as a card in place of the normal caption: a big word, a big number, a spoken title, where a verse is, Scripture with its reference on a label, or a kind the style of the edit brought. “normal” makes it a caption again. A card follows its words through every cut.',
    params: [{ name: 'from', type: 'number', hint: 'Second where the first of the words is said', min: 0 }, { name: 'to', type: 'number', hint: 'Second where the last of them ends', min: 0 },
      { name: 'as', type: 'text', hint: 'word, number, scripture, title, reference, normal, or a kind of the style' }, { name: 'reference', type: 'text', hint: 'For Scripture: the reference as it was said, such as Psalm 23:1', optional: true },
      { name: 'shown', type: 'text', hint: 'For a word or number: how it is written, such as 2027. Never for Scripture', optional: true }, choose('place', 'Another place than the style gives it', CARD_PLACES, true)],
    run: (ctx, args) => showWordsAs(ctx.doc, num(args, 'from'), num(args, 'to'), {
      as: oneOf(args, 'as', [...cardKinds(ctx.doc.cards), 'normal']), ...(has(args, 'reference') ? { head: str(args, 'reference') } : {}), ...(has(args, 'shown') ? { shown: str(args, 'shown') } : {}), ...(has(args, 'place') ? { place: oneOf(args, 'place', CARD_PLACES) } : {}),
    }),
  },
  {
    id: 'break-lines', label: 'Start a new caption line', group: 'Text', keywords: 'captions split wrap join',
    description: 'Begins a new caption line at the word said at a moment, or joins it to the line before again.',
    params: [at('Second where the word is said; the playhead when left out'), { name: 'join', type: 'flag', hint: 'true to take the break away', optional: true }],
    run: (ctx, args) => breakLines(ctx.doc, [num(args, 'at', ctx.time)], flag(args, 'join', false)),
  },
  {
    id: 'break-row', label: 'Begin a new row in this caption', group: 'Text', keywords: 'captions wrap line break card verse',
    description: 'Inside one caption or card, sets the word said at a moment at the start of a new row, or takes that away again. Rows break by themselves where this is not used.',
    params: [at('Second where the word is said; the playhead when left out'), { name: 'join', type: 'flag', hint: 'true to take it away', optional: true }],
    run: (ctx, args) => breakLines(ctx.doc, [num(args, 'at', ctx.time)], flag(args, 'join', false), 'rows'),
  },
  {
    id: 'set-title-style', label: 'Set the title style', group: 'Text', needs: 'text', keywords: 'font look bold',
    description: 'Give a text item one of the title looks.', params: [...itemParams, choose('style', 'Title style', titles)],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      return isText(item) ? setProps(ctx.doc, item.id, { title: oneOf(args, 'style', titles) }) : fail('That works on a text item.')
    },
  },
  {
    id: 'set-typography', label: 'Style the lettering', group: 'Text', needs: 'text', keywords: 'font weight italic spacing align outline box background stroke',
    description: 'Change how a text looks: font, weight, italic, alignment, letter spacing, an outline, and a box behind the words. Only what is given changes. Use boxOpacity 0 for no box and outline 0 for no outline.',
    params: [...itemParams, { name: 'font', type: 'text', hint: `One of ${FONTS.join(', ')}, or a font from a file that the edit lists`, optional: true }, choose('weight', 'Weight', WEIGHTS, true), choose('align', 'Alignment', ALIGNS, true), { name: 'italic', type: 'flag', hint: 'Slanted letters', optional: true },
      { name: 'tracking', type: 'number', hint: 'Letter spacing, -10 to 50', optional: true, min: -10, max: 50 }, { name: 'outline', type: 'number', hint: 'Outline width, 0 to 30', optional: true, min: 0, max: 30 },
      { name: 'outlineColor', type: 'text', hint: 'Outline colour (#rrggbb or a name)', optional: true }, { name: 'boxOpacity', type: 'number', hint: 'How solid the box behind the words is, 0 to 100', optional: true, min: 0, max: 100 },
      { name: 'boxColor', type: 'text', hint: 'Box colour (#rrggbb or a name)', optional: true }, { name: 'color', type: 'text', hint: 'Letter colour (#rrggbb or a name)', optional: true }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      if (!isText(item)) fail('That works on a text item.')
      const next: Record<string, unknown> = {}
      if (has(args, 'font')) next.font = oneOf(args, 'font', fontsOf(ctx.doc))
      if (has(args, 'weight')) next.weight = oneOf(args, 'weight', WEIGHTS)
      if (has(args, 'align')) next.align = oneOf(args, 'align', ALIGNS)
      if (has(args, 'italic')) next.italic = flag(args, 'italic', false) || undefined
      for (const name of ['tracking', 'outline', 'boxOpacity'] as const) {
        if (!has(args, name)) continue
        const [min, max] = ranges[name]
        const value = num(args, name)
        next[name] = value < min || value > max ? fail(`“${name}” goes from ${min} to ${max}.`) : value || undefined
      }
      for (const name of ['outlineColor', 'boxColor', 'color'] as const) if (has(args, name)) next[name] = colour(args, name)
      if (next.boxOpacity && !has(args, 'boxColor') && !item.props?.boxColor) next.boxColor = '#000000'
      if (!Object.keys(next).length) fail('Say what to change: font, weight, align, italic, tracking, outline or a box.')
      return setProps(ctx.doc, item.id, next as Props)
    },
  },
  {
    id: 'set-caption-style', label: 'Set the caption style', group: 'Text', keywords: 'subtitles words highlight',
    description: 'Change the caption look on one clip, or on every clip when none is given. “Off” hides captions.', params: [...itemParams, choose('style', 'Caption look', captions)],
    run: (ctx, args) => {
      const style = oneOf(args, 'style', captions)
      const only = args.item !== undefined || args.scene !== undefined ? clipTarget(ctx, args).id : undefined
      const clips = ctx.doc.items.filter(isClip).filter(item => !only || item.id === only)
      if (!clips.length) fail('There are no clips to caption.')
      return { ...ctx.doc, updatedAt: Date.now(), items: ctx.doc.items.map(item => isClip(item) && (!only || item.id === only) ? { ...item, props: withCaptionStyle(item.props, style) } : item) }
    },
  },
  {
    id: 'set-caption-size', label: 'Set the caption size', group: 'Text', keywords: 'subtitles bigger smaller',
    description: 'Make captions bigger or smaller on one clip, or on every clip when none is given. Long lines wrap when they no longer fit.', params: [...itemParams, { name: 'percent', type: 'number', hint: '100 is the normal size, 130 clearly bigger', min: 50, max: 200 }],
    run: (ctx, args) => {
      const only = args.item !== undefined || args.scene !== undefined ? clipTarget(ctx, args).id : undefined
      const clips = ctx.doc.items.filter(isClip).filter(item => !only || item.id === only)
      if (!clips.length) fail('There are no clips with captions.')
      return clips.reduce((doc, item) => setNumeric({ ...ctx, doc }, args, item, 'captionSize', num(args, 'percent')), ctx.doc)
    },
  },
  {
    id: 'apply-style', label: 'Apply an edit style', group: 'Picture', keywords: 'look template preset theme',
    description: `Dress the whole edit, or one shot when it is given, in an edit style: colour, transitions, captions, the look of titles and cards, and what the style shows in every video such as a corner tag. It works on tall and wide video and never changes the shape. Built in: ${recipes.map(recipe => recipe.name).join(', ')}. The person's own styles work by their name too. It does not cut unless pacing is on.`,
    params: [{ name: 'style', type: 'text', hint: 'Name of the style' }, { name: 'item', type: 'text', hint: 'Only this shot', optional: true },
      choose('only', 'Just one part of the style', STYLE_PARTS, true),
      { name: 'pacing', type: 'flag', hint: 'Also shorten silent shots to the pace of the style', optional: true }],
    run: (ctx, args) => {
      const name = str(args, 'style')
      const recipe = findStyle(name) ?? fail(`There is no style called “${name}”. There are: ${[...ownStyles(), ...recipes].map(entry => entry.name).join(', ')}.`)
      const only = has(args, 'only') ? oneOf(args, 'only', STYLE_PARTS) : undefined
      const shot = has(args, 'item') ? visualTarget(ctx, args) : undefined
      if (!ctx.doc.items.some(isVisual)) fail('Put footage on the timeline first.')
      const picks: Group[] = only ? [only === 'Colour' ? 'Color' : only] : ['Transitions', 'Color', 'Captions', ...(!shot && ctx.doc.items.some(isTitle) ? ['Titles' as const] : []), ...(!shot ? styleGroups(ctx.doc, recipe).filter(group => group === 'Fixed items' || group === 'Cards' || group === 'Zoom' || (group === 'Mix' && !!(recipe.voice || recipe.music || recipe.master))) : [])]
      if (!shot && flag(args, 'pacing', false)) picks.push('Pacing')
      return { ...styleDraft(ctx.doc, recipe, picks, undefined, shot && new Set([shot.id])), updatedAt: Date.now() }
    },
  },
  {
    id: 'set-captions', label: 'Change how captions look', group: 'Text', keywords: 'subtitles uppercase capitals lowercase font colour position words outline box animation',
    description: 'Changes how captions look on every clip, or on one. The words are not touched, so use this for uppercase. Only what you give changes; a style resets the colours and typeface first.',
    params: [...itemParams, { name: 'style', type: 'text', hint: 'Caption look to start from, one of those set-caption-style takes', optional: true }, choose('letters', 'Capitals', CAPTION_CASES, true),
      { name: 'size', type: 'number', hint: 'Percent, 100 is normal', optional: true, min: 50, max: 200 }, choose('font', 'Typeface', FONTS, true), choose('weight', 'Weight', WEIGHTS, true),
      { name: 'italic', type: 'flag', hint: 'Slanted', optional: true }, { name: 'color', type: 'text', hint: 'Letter colour, #rrggbb or a plain name', optional: true },
      { name: 'accent', type: 'text', hint: 'Colour of the spoken word', optional: true }, choose('emphasis', 'What happens to the spoken word', CAPTION_EMPHASIS, true),
      { name: 'words', type: 'number', hint: 'Most words shown at once, 0 for the whole line', optional: true, min: 0, max: 12 },
      { name: 'position', type: 'number', hint: 'Percent from the top: 13 top, 50 middle, 84 normal', optional: true, min: 5, max: 95 },
      { name: 'outline', type: 'number', hint: '0 to 30', optional: true, min: 0, max: 30 }, { name: 'outlineColor', type: 'text', hint: 'Outline colour', optional: true },
      { name: 'shadow', type: 'number', hint: '0 to 100', optional: true, min: 0, max: 100 }, { name: 'box', type: 'number', hint: 'How solid the box behind is, 0 for none, to 100', optional: true, min: 0, max: 100 },
      { name: 'boxColor', type: 'text', hint: 'Box colour', optional: true }, choose('boxShape', 'One box, or one for each row', CAPTION_BOXES, true), { name: 'round', type: 'number', hint: 'Round box corners', optional: true, min: 0, max: 50 }, { name: 'shadowColor', type: 'text', hint: 'Shadow or glow', optional: true }, choose('motion', 'How words arrive', CAPTION_MOTIONS, true), choose('grow', 'Where more rows go from the position', CAPTION_GROWS, true),
      choose('align', 'Side the rows keep to', CAPTION_ALIGNS, true), choose('fit', 'One line that shrinks, or letters of one size in even rows', CAPTION_FITS, true), choose('split', 'A new caption after six words, or where the speaker pauses', CAPTION_SPLITS, true),
      { name: 'margin', type: 'number', hint: 'Kept free at the sides, percent', optional: true, min: 0, max: 40 }, { name: 'leading', type: 'number', hint: 'Space between rows, percent', optional: true, min: 90, max: 200 },
      { name: 'rest', type: 'number', hint: 'How strong words still to come are, percent', optional: true, min: 0, max: 100 }, { name: 'spacing', type: 'number', hint: 'Letter spacing', optional: true, min: -10, max: 50 }],
    run: (ctx, args) => {
      const only = has(args, 'item') || has(args, 'scene') ? targetItem(ctx, args).id : undefined
      // A recorded voice without a picture has captions too.
      const clips = ctx.doc.items.filter(item => isClip(item) || (item.kind === 'audio' && !!mediaById(ctx.doc, item.media)?.transcript.length)).filter(item => !only || item.id === only)
      if (!clips.length) fail('There are no clips with captions.')
      const patch: Record<string, string | number | boolean> = {}
      const numbers = { size: 'captionSize', words: 'captionWords', position: 'captionY', outline: 'captionOutline', shadow: 'captionShadow', box: 'captionBox', round: 'captionRound', margin: 'captionMargin', leading: 'captionLeading', rest: 'captionRest', spacing: 'captionSpacing' } as const
      for (const [name, key] of Object.entries(numbers)) if (has(args, name)) {
        const [min, max] = ranges[key], value = num(args, name)
        if (value < min || value > max) fail(`${name} goes from ${min} to ${max}.`)
        patch[key] = key === 'captionWords' ? Math.round(value) : value
      }
      const lists = { letters: ['captionCase', CAPTION_CASES], font: ['captionFont', fontsOf(ctx.doc)], weight: ['captionWeight', WEIGHTS], emphasis: ['captionEmphasis', CAPTION_EMPHASIS], motion: ['captionMotion', CAPTION_MOTIONS], align: ['captionAlign', CAPTION_ALIGNS], fit: ['captionFit', CAPTION_FITS], split: ['captionSplit', CAPTION_SPLITS], grow: ['captionGrow', CAPTION_GROWS], boxShape: ['captionBoxShape', CAPTION_BOXES] } as const
      for (const [name, [key, list]] of Object.entries(lists)) if (has(args, name)) patch[key] = oneOf(args, name, list as readonly string[])
      for (const [name, key] of Object.entries({ color: 'captionColor', accent: 'captionAccent', outlineColor: 'captionOutlineColor', boxColor: 'captionBoxColor', shadowColor: 'captionShadowColor' })) if (has(args, name)) patch[key] = colour(args, name)
      if (has(args, 'italic')) patch.captionItalic = flag(args, 'italic', true)
      const style = has(args, 'style') ? oneOf(args, 'style', captions) : undefined
      if (!style && !Object.keys(patch).length) fail('Say what to change, such as letters, size, color or position.')
      const ids = new Set(clips.map(clip => clip.id))
      return { ...ctx.doc, updatedAt: Date.now(), items: ctx.doc.items.map(item => !ids.has(item.id) ? item : { ...item, props: { ...(style ? withCaptionStyle(item.props, style) : item.props), ...patch } as Props }) }
    },
  },
  {
    id: 'add-track', label: 'Add a track', group: 'Tracks', keywords: 'layer',
    description: 'Add a track above the others.', params: [],
    run: ({ doc }) => addTrack(doc)?.doc ?? fail('An edit can have at most 12 tracks.'),
  },
  {
    id: 'remove-track', label: 'Remove a track', group: 'Tracks', keywords: 'delete layer',
    description: 'Remove a track and everything on it. The last track stays.', params: [{ name: 'track', type: 'text', hint: 'Track number or name' }],
    run: ({ doc }, args) => {
      const track = targetTrack(doc, args) ?? fail('Say which track.')
      const next = removeTrack(doc, track!.id)
      return next === doc ? fail('The last track cannot be removed.') : next
    },
  },
  {
    id: 'rename-track', label: 'Rename a track', group: 'Tracks',
    description: 'Give a track a new name.', params: [{ name: 'track', type: 'text', hint: 'Track number or current name' }, { name: 'name', type: 'text', hint: 'New name' }],
    run: ({ doc }, args) => renameTrack(doc, (targetTrack(doc, args) ?? fail('Say which track.'))!.id, str(args, 'name')),
  },
  trackFlag('mute-track', 'Mute a track', 'muted', true),
  trackFlag('unmute-track', 'Unmute a track', 'muted', false),
  trackFlag('lock-track', 'Lock a track', 'locked', true),
  trackFlag('unlock-track', 'Unlock a track', 'locked', false),
  trackFlag('hide-track', 'Hide a track', 'hidden', true),
  trackFlag('show-track', 'Show a track', 'hidden', false),
  captionFlag('hide-captions', 'Hide the captions', true),
  captionFlag('show-captions', 'Show the captions', false),
  {
    id: 'set-format', label: 'Set the frame shape', group: 'Project', keywords: 'portrait landscape 9:16 16:9 aspect ratio reframe',
    description: 'Switch the video between portrait (9:16) and landscape (16:9).', params: [choose('format', 'portrait or landscape', ['portrait', 'landscape'])],
    run: ({ doc }, args) => setFormat(doc, oneOf(args, 'format', ['portrait', 'landscape'])),
  },
  {
    id: 'rename-edit', label: 'Rename this edit', group: 'Project',
    description: 'Give the edit a new name.', params: [{ name: 'name', type: 'text', hint: 'New name' }],
    run: ({ doc }, args) => setEditName(doc, str(args, 'name')),
  },
  {
    id: 'ripple-delete', label: 'Delete and close the gap', group: 'Cut', keys: ['shift+delete'], needs: 'item', keywords: 'ripple remove',
    description: 'Delete an item of any kind and move everything after it on the same track earlier.', params: itemParams,
    run: (ctx, args) => rippleRemove(ctx.doc, targetItem(ctx, args).id),
  },
  {
    id: 'ask-for-voice', label: 'Ask for a line to be recorded', group: 'Sound', keywords: 'voiceover narration record again say redo retake microphone wrong word',
    description: 'Ask the person to record words in their own voice, for a wrong word or new narration. A card with the words appears; nothing changes until they record. Give whole sentences.',
    params: [{ name: 'text', type: 'text', hint: 'Exactly what to say' }, at(), { name: 'until', type: 'number', hint: 'Silence what is said from “at” to here', optional: true }],
    run: (ctx, args) => askLine(ctx.doc, { text: str(args, 'text'), at: num(args, 'at', ctx.time), ...(has(args, 'until') ? { until: num(args, 'until') } : {}) }),
  },
  {
    id: 'write-post', label: 'Write the post text', group: 'Project', keywords: 'title description hashtags caption youtube upload tags',
    description: 'Keep the title, description and hashtags for posting this video. Credits for sounds are added by the app. State only what the video shows or says, or the person told you. What is left out stays as it was.',
    params: [{ name: 'title', type: 'text', hint: 'At most 100 characters', optional: true }, { name: 'description', type: 'text', hint: 'Without hashtags or credits', optional: true },
      { name: 'tags', type: 'text', hint: 'Up to five hashtags, separated by spaces', optional: true }],
    run: (ctx, args) => {
      if (!['title', 'description', 'tags'].some(name => typeof args[name] === 'string')) fail('Give a title, a description or hashtags.')
      const old = ctx.doc.post ?? { title: '', description: '', tags: [] }
      const read = (name: 'title' | 'description') => typeof args[name] === 'string' ? (args[name] as string).trim() : old[name]
      return setPost(ctx.doc, { title: read('title'), description: read('description'), tags: typeof args.tags === 'string' ? readTags(args.tags) : old.tags })
    },
  },
  {
    id: 'make-thumbnail', label: 'Make a thumbnail', group: 'Project', keywords: 'cover picture youtube preview image still',
    description: 'Design a wide thumbnail from a moment of the video with a few large words. An edit keeps up to three; give an id to change one. Pick a sharp frame with a clear face, use two to five words, and look at the result.',
    params: [{ name: 'id', type: 'text', hint: 'Thumbnail to change, such as p1; a new one when left out', optional: true }, at(),
      { name: 'title', type: 'text', hint: 'Two to five words', optional: true }, { name: 'place', type: 'choice', hint: 'Where the words go', choices: THUMB_PLACES, optional: true },
      { name: 'person', type: 'flag', hint: 'Cut the person out and set them in front', optional: true }, { name: 'back', type: 'text', hint: 'Behind: frame, blur or a color', optional: true },
      { name: 'color', type: 'text', hint: 'Color of the words', optional: true }, { name: 'accent', type: 'text', hint: 'Color of the bar beside them', optional: true },
      { name: 'remove', type: 'flag', hint: 'Take this one away', optional: true }],
    run: (ctx, args) => {
      const id = has(args, 'id') ? str(args, 'id') : undefined
      const list = ctx.doc.thumbs ?? []
      if (flag(args, 'remove', false)) return list.some(thumb => thumb.id === id) ? setThumbs(ctx.doc, list.filter(thumb => thumb.id !== id)) : fail('Say which thumbnail to remove.')
      const patch: Partial<Omit<Thumb, 'id'>> = {}
      if (has(args, 'at')) patch.at = num(args, 'at')
      if (typeof args.title === 'string') patch.title = args.title.trim()
      if (has(args, 'place')) patch.place = str(args, 'place') as Thumb['place']
      if (has(args, 'person')) patch.person = flag(args, 'person', false)
      if (has(args, 'back')) patch.back = ['frame', 'blur'].includes(str(args, 'back')) ? str(args, 'back') : colour(args, 'back')
      if (has(args, 'color')) patch.color = colour(args, 'color')
      if (has(args, 'accent')) patch.accent = colour(args, 'accent')
      if ((patch.title?.length ?? 0) > MAX_THUMB_TITLE) fail(`The words can have at most ${MAX_THUMB_TITLE} characters.`)
      const moment = patch.at ?? list.find(thumb => thumb.id === id)?.at ?? ctx.time
      if (!frameLayers(ctx.doc, moment).length) fail('There is no picture at that moment.')
      return putThumb(ctx.doc, id, patch, ctx.time).doc
    },
  },
  {
    id: 'add-marker', label: 'Add a marker', group: 'Markers', keys: ['m'], keywords: 'flag bookmark chapter',
    description: 'Mark a time on the timeline, with an optional name. Markers are snapping points.', params: [at(), { name: 'label', type: 'text', hint: 'A short name', optional: true }],
    run: (ctx, args) => {
      const time = num(args, 'at', ctx.time)
      const next = addMarker(ctx.doc, time, typeof args.label === 'string' ? args.label : '')
      return next === ctx.doc ? fail('There is already a marker here.') : next
    },
  },
  {
    id: 'remove-marker', label: 'Remove a marker', group: 'Markers', keywords: 'delete flag',
    description: 'Remove the marker nearest a time (the playhead when left out), or one by its id (k1).', params: [at(), { name: 'id', type: 'text', hint: 'Marker id such as k1', optional: true }],
    run: (ctx, args) => {
      const found = typeof args.id === 'string' && args.id ? markersOf(ctx.doc).find(marker => marker.id === args.id) : markerNear(ctx.doc, num(args, 'at', ctx.time), 0.5)
      return found ? removeMarker(ctx.doc, found.id) : fail('There is no marker there.')
    },
  },
  {
    id: 'replace-words', label: 'Find and replace words', group: 'Text', keywords: 'find search correct spelling misheard name rename transcript caption text',
    description: 'Write a word or phrase differently everywhere it is said, in the captions and the transcript. The sound and the timing stay.',
    params: [{ name: 'find', type: 'text', hint: 'The words as they are written now' }, { name: 'text', type: 'text', hint: 'The words to put there, exactly as they should look' },
      { name: 'whole', type: 'flag', hint: 'Only whole words; on when left out', optional: true }, { name: 'case', type: 'flag', hint: 'Tell capital letters from small ones', optional: true }],
    run: (ctx, args) => {
      const { doc, count } = replaceWords(ctx.doc, str(args, 'find'), str(args, 'text'), { whole: flag(args, 'whole', true), matchCase: flag(args, 'case', false) })
      return count ? doc : fail(`“${args.find}” is not in the captions.`)
    },
  },
  {
    id: 'rename-marker', label: 'Rename a marker', group: 'Markers',
    description: 'Give the marker nearest a time a name.', params: [at(), { name: 'label', type: 'text', hint: 'The name' }],
    run: (ctx, args) => {
      const found = markerNear(ctx.doc, num(args, 'at', ctx.time), 0.5) ?? fail('There is no marker there.')
      return updateMarker(ctx.doc, found!.id, { label: typeof args.label === 'string' ? args.label : '' })
    },
  },
  {
    id: 'set-marker-state', label: 'Set how far a marker is', group: 'Markers', keywords: 'review todo ready approve note comment',
    description: 'A marker can hold a request: todo is asked for, ready is done and waits for the person to look, approved is accepted. none makes it an ordinary marker.',
    params: [{ name: 'id', type: 'text', hint: 'Marker id such as k1' }, { name: 'state', type: 'choice', hint: 'How far it is', choices: [...MARK_STATES, 'none'] }],
    run: (ctx, args) => {
      const found = markersOf(ctx.doc).find(marker => marker.id === args.id) ?? fail('There is no marker there.')
      return setMarkerState(ctx.doc, found!.id, args.state === 'none' ? undefined : args.state as MarkState)
    },
  },
  {
    id: 'clear-markers', label: 'Remove all markers', group: 'Markers',
    description: 'Remove every marker.', params: [],
    run: ctx => ctx.doc.markers?.length ? clearMarkers(ctx.doc) : fail('There are no markers.'),
  },
  {
    id: 'set-mask', label: 'Mask a picture', group: 'Picture', needs: 'visual', keywords: 'crop shape heart star circle cinematic bars cutout feather',
    description: 'Show only part of a picture: inside a shape, a half (split), cinematic bars or the letters of a text. Use shape "none" to remove the mask. Position and size are percentages of the frame.',
    params: [...itemParams, choose('shape', 'Mask shape, or none', ['none', ...MASK_SHAPES]), { name: 'x', type: 'number', hint: 'Position, -100 to 100', optional: true, min: -100, max: 100 }, { name: 'y', type: 'number', hint: 'Position, -100 to 100', optional: true, min: -100, max: 100 },
      { name: 'size', type: 'number', hint: 'Percent of the frame, 5 to 200', optional: true, min: 5, max: 200 }, { name: 'rotation', type: 'number', hint: 'Degrees', optional: true, min: -180, max: 180 },
      { name: 'feather', type: 'number', hint: 'Soft edge, 0 to 100', optional: true, min: 0, max: 100 }, { name: 'invert', type: 'flag', hint: 'Show the outside instead', optional: true }, { name: 'text', type: 'text', hint: 'The letters for a text mask', optional: true }],
    run: (ctx, args) => {
      const item = visualTarget(ctx, args)
      const shape = oneOf(args, 'shape', ['none', ...MASK_SHAPES])
      if (shape === 'none') return item.props?.mask ? setProps(ctx.doc, item.id, { mask: undefined }) : fail('This picture has no mask.')
      const old = item.props?.mask
      const within = (name: string, value: number, min: number, max: number) => (value < min || value > max ? fail(`“${name}” goes from ${min} to ${max}.`) : value)
      const mask: Mask = {
        shape: shape as MaskShape,
        x: within('x', num(args, 'x', old?.x ?? 0), -100, 100), y: within('y', num(args, 'y', old?.y ?? 0), -100, 100),
        size: within('size', num(args, 'size', old?.size ?? (shape === 'bars' ? 70 : shape === 'text' ? 40 : 60)), 5, 200),
        rotation: within('rotation', num(args, 'rotation', old?.rotation ?? 0), -180, 180), feather: within('feather', num(args, 'feather', old?.feather ?? 0), 0, 100),
        invert: flag(args, 'invert', old?.invert ?? false),
        ...(shape === 'text' ? { text: str(args, 'text', old?.text ?? 'TEXT').slice(0, 40) } : {}),
      }
      return JSON.stringify(old) === JSON.stringify(mask) ? fail('Nothing changed.') : setProps(ctx.doc, item.id, { mask })
    },
  },
  {
    id: 'remove-background', label: 'Remove the background', group: 'Picture', needs: 'visual', keywords: 'cut out person portrait blur backdrop outline without green screen',
    description: 'Show only the person in a clip or photo, without a green screen. Afterwards look at the edges in several frames, mainly hair and hands, and trim or soften them if needed. With "below" there must be a picture or video on a track below.',
    params: [...itemParams,
      { name: 'with', type: 'text', hint: 'What is behind them: below (the track below; the default), own (their own background, graded apart), blur, a color, or none to show the background again', optional: true },
      { name: 'edge', type: 'number', hint: 'Above 0 trims the edge, below 0 widens it', optional: true, min: -100, max: 100 }, { name: 'soft', type: 'number', hint: 'Soft edge, 0 to 100 (default 50)', optional: true, min: 0, max: 100 }, { name: 'repair', type: 'number', hint: 'Takes the old background out of hair and edges, 0 to 100', optional: true, min: 0, max: 100 }],
    run: (ctx, args) => {
      const item = visualTarget(ctx, args)
      const old = item.props?.behind
      if (String(args.with ?? '').toLowerCase() === 'none') return old ? setProps(ctx.doc, item.id, { behind: undefined }) : fail('Its background is not removed.')
      const what = has(args, 'with') ? str(args, 'with', '').trim().toLowerCase() : old?.with ?? BEHIND.with
      const [edge, soft] = [num(args, 'edge', old?.edge ?? BEHIND.edge), num(args, 'soft', old?.soft ?? BEHIND.soft)]
      if (edge < -100 || edge > 100) fail('“edge” goes from -100 to 100.')
      if (soft < 0 || soft > 100) fail('“soft” goes from 0 to 100.')
      const repair = num(args, 'repair', old?.repair ?? 0)
      if (repair < 0 || repair > 100) fail('“repair” goes from 0 to 100.')
      const behind = { with: ['below', 'blur', 'own'].includes(what) ? what : colour(args, 'with'), edge, soft, ...(repair ? { repair } : {}) }
      return JSON.stringify(old) === JSON.stringify(behind) ? fail('Nothing changed.') : setProps(ctx.doc, item.id, { behind })
    },
  },
  {
    id: 'set-chroma', label: 'Remove a color', group: 'Picture', needs: 'visual', keywords: 'green screen blue screen chroma key remove background',
    description: 'Make one colour (such as a green screen) see-through so what is beneath shows. Use color "none" to turn it off.',
    params: [...itemParams, { name: 'color', type: 'text', hint: 'The colour to remove (#rrggbb or a name such as green), or none', optional: true },
      { name: 'tolerance', type: 'number', hint: 'How much counts as that colour, 0 to 100 (default 30)', optional: true, min: 0, max: 100 }, { name: 'softness', type: 'number', hint: 'Soft edge, 0 to 100 (default 20)', optional: true, min: 0, max: 100 }],
    run: (ctx, args) => {
      const item = visualTarget(ctx, args)
      if (String(args.color ?? '').toLowerCase() === 'none') return item.props?.chroma ? setProps(ctx.doc, item.id, { chroma: undefined }) : fail('This picture has no colour key.')
      const old = item.props?.chroma
      const within = (name: string, value: number) => (value < 0 || value > 100 ? fail(`“${name}” goes from 0 to 100.`) : value)
      const chroma = { color: has(args, 'color') ? colour(args, 'color') : old?.color ?? '#00b140', tolerance: within('tolerance', num(args, 'tolerance', old?.tolerance ?? 30)), softness: within('softness', num(args, 'softness', old?.softness ?? 20)) }
      return JSON.stringify(old) === JSON.stringify(chroma) ? fail('Nothing changed.') : setProps(ctx.doc, item.id, { chroma })
    },
  },
  masterAction,
  cardAction({ choose, has, str }),
  ...gradeActions({ itemParams, choose, num, str, flag, has, targetItem }),
  ...motionActions({ itemParams, at, choose, num, str, flag, oneOf, has, targetItem }),
  {
    id: 'freeze-frame', label: 'Freeze frame', group: 'Timing', keys: ['f'], needs: 'clip', keywords: 'hold still pause picture',
    description: 'Hold the picture at a time for a few seconds. The clip is cut there and everything later on the track moves along.',
    params: [...itemParams, at(), { name: 'length', type: 'number', hint: `Seconds to hold (default ${DEFAULT_FREEZE}, up to ${MAX_FREEZE})`, optional: true, min: 0.2, max: MAX_FREEZE }],
    run: (ctx, args) => {
      const clip = clipTarget(ctx, args)
      const time = num(args, 'at', ctx.time)
      if (clip.props?.freeze) fail('This is already a held frame. Pick the footage next to it.')
      return freezeFrame(ctx.doc, clip.id, time, num(args, 'length', DEFAULT_FREEZE))?.doc ?? fail('Put the playhead on the clip first.')
    },
  },
  {
    id: 'reverse', label: 'Reverse a clip', group: 'Timing', needs: 'clip', keywords: 'backwards rewind',
    description: 'Play a clip and its sound backwards. Use on: false to play it forwards again.', params: [...itemParams, { name: 'on', type: 'flag', hint: 'true to reverse (default), false to restore', optional: true }],
    run: (ctx, args) => {
      const clip = clipTarget(ctx, args)
      if (clip.props?.freeze) fail('A held frame has nothing to reverse.')
      const on = flag(args, 'on', !clip.props?.reverse)
      if (!!clip.props?.reverse === on) fail(`This clip is already ${on ? 'reversed' : 'playing forwards'}.`)
      const next = setProps(ctx.doc, clip.id, { reverse: on || undefined })
      return next === ctx.doc ? fail('Nothing changed.') : next
    },
  },
  {
    id: 'add-element', label: 'Add an element', group: 'Shapes', keywords: 'graphic sticker emoji christmas tree bell gift santa subscribe like button background',
    description: 'Put a drawn graphic from find-element on the video. A background fills the frame behind everything and lasts the whole edit unless told otherwise.',
    params: [choose('element', 'Name of the graphic', GRAPHIC_NAMES), at(), { name: 'length', type: 'number', hint: 'Seconds on screen (default 4)', optional: true, min: 0.2 },
      { name: 'colors', type: 'text', hint: 'Colors of its parts, such as Tree gold, Star #ffffff', optional: true }, { name: 'text', type: 'text', hint: 'Words on the Subscribe button', optional: true },
      { name: 'size', type: 'number', hint: 'Size (default 56)', optional: true, min: 8, max: 200 },
      { name: 'x', type: 'number', hint: 'Position, -100 to 100', optional: true, min: -100, max: 100 }, { name: 'y', type: 'number', hint: 'Position, -100 to 100', optional: true, min: -100, max: 100 }],
    run: (ctx, args) => {
      const name = oneOf(args, 'element', GRAPHIC_NAMES)
      const back = graphicOf(name)?.back
      const time = num(args, 'at', back ? 0 : ctx.time)
      const length = num(args, 'length', back ? Math.max(4, editDuration(ctx.doc) - time) : 4)
      const spot = overlaySpot(ctx.doc, time, length)
      const words = has(args, 'text') ? graphicOf(name)?.label ? str(args, 'text') : fail(`${name} has no words on it.`) : name
      const added = addText(spot.doc, { track: spot.track, start: time }, words, length) ?? fail('This edit cannot take more items.')
      return setProps(added.doc, added.id, {
        sticker: name, ...(back ? {} : { size: num(args, 'size', 56) }), ...(has(args, 'x') ? { x: num(args, 'x') } : {}), ...(has(args, 'y') ? { y: num(args, 'y') } : {}),
        ...(has(args, 'colors') ? { parts: partColours(name, str(args, 'colors')) } : {}),
      })
    },
  },
  {
    id: 'color-element', label: 'Color the parts of an element', group: 'Shapes', needs: 'item', keywords: 'graphic sticker recolor',
    description: 'Change the color of named parts of a graphic. The other parts stay as they are.',
    params: [...itemParams, { name: 'colors', type: 'text', hint: 'Such as Tree gold, Star #ffffff; or original for its own colors' }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      const name = item.props?.sticker
      if (!name || !graphicOf(name)) return fail('That works on a graphic with parts.')
      if (str(args, 'colors').trim().toLowerCase() === 'original') return setProps(ctx.doc, item.id, { parts: undefined })
      return setProps(ctx.doc, item.id, { parts: { ...item.props?.parts, ...partColours(name, str(args, 'colors')) } })
    },
  },
  {
    id: 'add-shape', label: 'Add a shape', group: 'Shapes', keywords: 'rectangle box ellipse circle star polygon graphic gradient',
    description: 'Draw a filled shape over the picture. Width and height are percentages of the frame width.',
    params: [choose('shape', 'Which shape', SHAPES.map(entry => entry.kind)), at(), { name: 'length', type: 'number', hint: 'Seconds on screen (default 3)', optional: true, min: 0.2 },
      { name: 'color', type: 'text', hint: 'Fill colour: #rrggbb or a name such as orange', optional: true }, { name: 'color2', type: 'text', hint: 'A second colour makes a gradient', optional: true },
      { name: 'angle', type: 'number', hint: 'Gradient angle in degrees', optional: true, min: -360, max: 360 },
      { name: 'width', type: 'number', hint: 'Percent of frame width', optional: true, min: 1, max: 200 }, { name: 'height', type: 'number', hint: 'Percent of frame width', optional: true, min: 1, max: 200 },
      { name: 'sides', type: 'number', hint: 'Corners of a polygon or points of a star, 3 to 12', optional: true, min: 3, max: 12 },
      { name: 'x', type: 'number', hint: 'Position, -100 to 100', optional: true, min: -100, max: 100 }, { name: 'y', type: 'number', hint: 'Position, -100 to 100', optional: true, min: -100, max: 100 }],
    run: (ctx, args) => {
      const shape = oneOf(args, 'shape', SHAPES.map(entry => entry.kind)) as ShapeKind
      const time = num(args, 'at', ctx.time)
      const length = num(args, 'length', 3)
      const spot = overlaySpot(ctx.doc, time, length)
      const fill: Paint | undefined = has(args, 'color2') ? { kind: 'gradient', from: colour(args, 'color', (SHAPE_DEFAULTS[shape].fill as { color?: string; from?: string }).color ?? (SHAPE_DEFAULTS[shape].fill as { from: string }).from), to: colour(args, 'color2'), angle: num(args, 'angle', 45) }
        : has(args, 'color') ? { kind: 'solid', color: colour(args, 'color') } : undefined
      const added = addShape(spot.doc, shape, { track: spot.track, start: time, length }, {
        ...(fill ? { fill } : {}), ...(has(args, 'width') ? { width: num(args, 'width') } : {}), ...(has(args, 'height') ? { height: num(args, 'height') } : {}), ...(has(args, 'sides') ? { sides: num(args, 'sides') } : {}),
      }) ?? fail('This edit cannot take more items.')
      const place: Props = { ...(has(args, 'x') ? { x: num(args, 'x') } : {}), ...(has(args, 'y') ? { y: num(args, 'y') } : {}) }
      return Object.keys(place).length ? setProps(added.doc, added.id, place) : added.doc
    },
  },
  {
    id: 'edit-shape', label: 'Change a shape', group: 'Shapes', needs: 'item', keywords: 'fill outline stroke corner radius gradient',
    description: 'Change the kind, size, fill, outline or corners of a shape item.',
    params: [...itemParams, { name: 'shape', type: 'text', hint: 'Another shape, one of those add-shape takes', optional: true },
      { name: 'color', type: 'text', hint: 'Fill colour', optional: true }, { name: 'color2', type: 'text', hint: 'Second colour for a gradient; "none" goes back to a flat fill', optional: true },
      { name: 'angle', type: 'number', hint: 'Gradient angle in degrees', optional: true, min: -360, max: 360 },
      { name: 'width', type: 'number', hint: 'Percent of frame width', optional: true, min: 1, max: 200 }, { name: 'height', type: 'number', hint: 'Percent of frame width', optional: true, min: 1, max: 200 },
      { name: 'sides', type: 'number', hint: 'Corners or points, 3 to 12', optional: true, min: 3, max: 12 }, { name: 'corner', type: 'number', hint: 'Rounded corners of a rectangle, 0 to 50', optional: true, min: 0, max: 50 },
      { name: 'outline', type: 'text', hint: 'Outline colour; "none" removes it', optional: true }, { name: 'outlineWidth', type: 'number', hint: 'Outline thickness, 0 to 40', optional: true, min: 0, max: 40 }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      if (!isShape(item)) fail('That works on a shape. Select one first.')
      const shape = item as ShapeItem
      const flat = String(args.color2 ?? '').toLowerCase() === 'none'
      const from = has(args, 'color') ? colour(args, 'color') : shape.fill.kind === 'solid' ? shape.fill.color : shape.fill.from
      const fill: Paint | undefined = flat ? { kind: 'solid', color: from }
        : has(args, 'color2') ? { kind: 'gradient', from, to: colour(args, 'color2'), angle: num(args, 'angle', shape.fill.kind === 'gradient' ? shape.fill.angle : 45) }
          : has(args, 'angle') && shape.fill.kind === 'gradient' ? { ...shape.fill, from, angle: num(args, 'angle') }
            : has(args, 'color') ? (shape.fill.kind === 'gradient' ? { ...shape.fill, from } : { kind: 'solid', color: from }) : undefined
      const none = String(args.outline ?? '').toLowerCase() === 'none'
      const stroke = none ? { color: '#000000', width: 0 } : has(args, 'outline') || has(args, 'outlineWidth')
        ? { color: has(args, 'outline') ? colour(args, 'outline') : shape.stroke?.color ?? '#ffffff', width: num(args, 'outlineWidth', shape.stroke?.width ?? 3) } : undefined
      const next = updateShape(ctx.doc, shape.id, {
        ...(has(args, 'shape') ? { shape: oneOf(args, 'shape', SHAPES.map(entry => entry.kind)) as ShapeKind } : {}), ...(fill ? { fill } : {}), ...(stroke ? { stroke } : {}),
        ...(has(args, 'width') ? { width: num(args, 'width') } : {}), ...(has(args, 'height') ? { height: num(args, 'height') } : {}),
        ...(has(args, 'sides') ? { sides: num(args, 'sides') } : {}), ...(has(args, 'corner') ? { corner: num(args, 'corner') } : {}),
      })
      return next === ctx.doc || JSON.stringify(next.items) === JSON.stringify(ctx.doc.items) ? fail('Nothing changed.') : next
    },
  },
  {
    id: 'add-layer', label: 'Add an effect layer', group: 'Layers', keywords: 'blur dim tint invert black white overlay adjustment',
    description: 'Apply an effect to everything beneath it for a stretch of time, such as a blur or a warm tint.',
    params: [choose('effect', 'Which effect', LAYER_EFFECTS.map(entry => entry.kind)), at(), { name: 'length', type: 'number', hint: 'Seconds it lasts (default 3)', optional: true, min: 0.2 },
      { name: 'amount', type: 'number', hint: 'Strength, 0 to 100 (default 100)', optional: true, min: 0, max: 100 }],
    run: (ctx, args) => {
      const effect = oneOf(args, 'effect', LAYER_EFFECTS.map(entry => entry.kind)) as LayerEffect
      const time = num(args, 'at', ctx.time)
      const length = num(args, 'length', 3)
      const spot = overlaySpot(ctx.doc, time, length)
      return (addLayer(spot.doc, effect, { track: spot.track, start: time, length }, num(args, 'amount', 100)) ?? fail('This edit cannot take more items.')).doc
    },
  },
  {
    id: 'edit-layer', label: 'Change an effect layer', group: 'Layers', needs: 'item',
    description: 'Change which effect a layer applies and how strongly.', params: [...itemParams, choose('effect', 'Which effect', LAYER_EFFECTS.map(entry => entry.kind), true), { name: 'amount', type: 'number', hint: 'Strength, 0 to 100', optional: true, min: 0, max: 100 }],
    run: (ctx, args) => {
      const item = targetItem(ctx, args)
      if (!isLayer(item)) fail('That works on an effect layer. Select one first.')
      const next = updateLayer(ctx.doc, item.id, { ...(has(args, 'effect') ? { effect: oneOf(args, 'effect', LAYER_EFFECTS.map(entry => entry.kind)) as LayerEffect } : {}), ...(has(args, 'amount') ? { amount: num(args, 'amount') } : {}) })
      return JSON.stringify(next.items) === JSON.stringify(ctx.doc.items) ? fail('Nothing changed.') : next
    },
  },
  {
    id: 'separate-audio', label: 'Separate the sound from a video', group: 'Sound', needs: 'clip', keywords: 'detach extract split audio',
    description: 'Move a clip\'s own sound onto its own audio item so it can be trimmed, moved or mixed separately. The clip is silenced.', params: itemParams,
    run: (ctx, args) => {
      const clip = clipTarget(ctx, args)
      if (clip.props?.muted) fail('This clip is already silent.')
      return separateAudio(ctx.doc, clip.id) ?? fail('There is no free place for its sound on this track, or this clip has no file.')
    },
  },
  {
    id: 'move-effect', label: 'Reorder an effect', group: 'Picture', needs: 'visual', keywords: 'stack order earlier later',
    description: 'Move one of a picture\'s effects earlier or later in its stack.', params: [...itemParams, { name: 'kind', type: 'text', hint: 'An effect already on the picture' }, choose('direction', 'Earlier or later', ['earlier', 'later'])],
    run: (ctx, args) => {
      const item = visualTarget(ctx, args)
      const kind = oneOf(args, 'kind', EFFECTS.map(entry => entry.kind)) as EffectKind
      if (!item.effects.includes(kind)) fail('That effect is not on this picture.')
      const next = moveEffect(ctx.doc, item.id, kind, oneOf(args, 'direction', ['earlier', 'later']) === 'earlier' ? -1 : 1)
      return next === ctx.doc ? fail('It is already at that end of the stack.') : next
    },
  },
  {
    id: 'set-effect-state', label: 'Switch an effect on or off, or set its strength', group: 'Picture', needs: 'visual', keywords: 'toggle amount intensity disable',
    description: 'Keep an effect on a picture but switch it off or on, or set how strongly it shows (0 to 100).', params: [...itemParams, { name: 'kind', type: 'text', hint: 'An effect already on the picture' },
      { name: 'on', type: 'flag', hint: 'true to switch on, false to switch off', optional: true }, { name: 'amount', type: 'number', hint: 'Strength, 0 to 100', optional: true, min: 0, max: 100 }],
    run: (ctx, args) => {
      const item = visualTarget(ctx, args)
      const kind = oneOf(args, 'kind', EFFECTS.map(entry => entry.kind)) as EffectKind
      if (!item.effects.includes(kind)) fail('That effect is not on this picture.')
      let next = ctx.doc
      if (has(args, 'on')) next = enableEffect(next, item.id, kind, flag(args, 'on', true))
      if (has(args, 'amount')) next = effectAmount(next, item.id, kind, num(args, 'amount'))
      return next === ctx.doc ? fail('Nothing changed.') : next
    },
  },
  {
    id: 'place-media', label: 'Put media on the timeline', group: 'Media', keywords: 'insert add footage broll',
    description: 'Place a file from the media pool at a time, on a track. Name it by id (m1) or part of its filename.', params: [{ name: 'media', type: 'text', hint: 'Media id or part of its name' }, at(), trackParam],
    run: (ctx, args) => {
      const wanted = str(args, 'media').toLowerCase()
      const media = mediaById(ctx.doc, wanted) ?? ctx.doc.media.find(entry => entry.name.toLowerCase().includes(wanted)) ?? fail(`No file in this edit matches “${wanted}”.`)
      const track = targetTrack(ctx.doc, args)?.id ?? ctx.doc.tracks[ctx.doc.tracks.length - 1].id
      const placed = placeMedia(ctx.doc, media!.id, { track, start: num(args, 'at', ctx.time) })
      return placed?.doc ?? fail('There is no room for it there.')
    },
  },
]

const byId = new Map(ACTIONS.map(action => [action.id, action]))
export const actionById = (id: string) => byId.get(id)

/** Adds actions defined by later modules (markers, masks, retime) to the same list. */
export function registerActions(more: readonly ActionDef[]) {
  for (const action of more) {
    if (byId.has(action.id)) continue
    ;(ACTIONS as ActionDef[]).push(action)
    byId.set(action.id, action)
  }
}

/** Why an action cannot be used right now, or null when it can. Used to grey out menu entries. */
export function unavailable(action: ActionDef, ctx: ActionContext): string | null {
  if (!ctx.doc.items.length && action.needs) return 'Add something to the timeline first.'
  if (action.needs === 'selection2') return ctx.selection.length < 2 ? 'Select two or more items.' : null
  if (!action.needs) return null
  let item: Item | undefined
  try { item = targetItem(ctx, {}) } catch { return 'Select an item on the timeline.' }
  if (action.needs === 'visual' && !isVisual(item)) return 'Select a clip or picture.'
  if (action.needs === 'clip' && !isClip(item)) return 'Select a video clip.'
  if (action.needs === 'text' && !isText(item)) return 'Select a text.'
  return null
}

/** Runs one action. Throws a plain message when it cannot be done; never returns the document unchanged. */
export function runAction(id: string, ctx: ActionContext, args: Args = {}): { doc: EditDocument; label: string } {
  const action = byId.get(id) ?? fail(`There is no action called “${id}”.`)
  const made = action!.run(ctx, args)
  const next = made === ctx.doc ? made : settleMotion(ctx.doc, made)
  if (next === ctx.doc) fail(`${action!.label} changed nothing.`)
  if (lockedChange(ctx.doc, next)) fail('This change affects a locked track. Unlock it first.')
  return { doc: next, label: action!.label }
}

export const MAX_CALLS = 30

/** Runs a list of calls in order; the next call sees the result of the last. */
export function runCalls(doc: EditDocument, calls: readonly ActionCall[], context: { time: number; selection: readonly string[] }): { doc: EditDocument; labels: string[] } {
  let current = doc
  const labels: string[] = []
  for (const call of calls.slice(0, MAX_CALLS)) {
    const done = runAction(call.id, { doc: current, ...context }, call.args)
    current = done.doc
    labels.push(done.label)
  }
  return { doc: current, labels }
}

// ----------------------------------------------------------------------- shortcuts

export { keyOf, keysLabel, type KeyMap } from './shared/keys.ts'

/** The action a key press runs, honouring a person's own bindings over the defaults. */
export function actionForKey(key: string, custom: KeyMap = {}): ActionDef | undefined {
  return sharedActionForKey(ACTIONS, key, custom)
}

// ------------------------------------------------------------------- for the assistant

const signature = (action: ActionDef) => action.params.map(param => {
  const type = param.type === 'choice' ? param.choices!.join('|') : param.type === 'flag' ? 'true|false' : param.type
  return `${param.name}${param.optional ? '?' : ''}: ${type}`
}).join(', ')

/** The action list as the assistant sees it: name, arguments and what it does. */
export function actionCatalog(): string {
  return ACTIONS.map(action => `- ${action.id}(${signature(action)}) ${action.description}`).join('\n')
}

const sec = (value: number) => round(value).toString() + 's'

/** A compact picture of the timeline for the assistant: tracks, items with ids, the playhead and the selection. */
export function timelineSummary(ctx: ActionContext): string {
  const { doc } = ctx
  const lines = [`Edit "${doc.name}", ${doc.format}, ${sec(editDuration(doc))} long. Playhead at ${sec(ctx.time)}.`]
  if (doc.lines) lines.push(`Lines waiting for the person to record: ${doc.lines.map(line => `at ${sec(line.at)}${line.until === undefined ? '' : ` to ${sec(line.until)}`} "${line.text.slice(0, 80)}"`).join('; ')}`)
  if (doc.master) lines.push(`Mastered to ${doc.master.loudness} LUFS, evenness ${doc.master.even}, small speakers ${doc.master.small}.`)
  if (doc.post) lines.push(`Post: title "${doc.post.title}", hashtags ${doc.post.tags.join(' ') || 'none'}, description "${doc.post.description.slice(0, 300).replace(/\s+/g, ' ')}"`)
  if (doc.thumbs) lines.push(`Thumbnails: ${doc.thumbs.map(thumb => `${thumb.id} at ${sec(thumb.at)} "${thumb.title}" (words ${thumb.place}, behind: ${thumb.back}${thumb.person ? ', person cut out' : ''})`).join('; ')}`)
  doc.tracks.forEach((track, index) => {
    const flags = [track.muted && 'muted', track.locked && 'locked', track.hidden && 'hidden', track.captionsHidden && 'captions hidden'].filter(Boolean).join(', ')
    lines.push(`Track ${index + 1} "${track.name}"${flags ? ` (${flags})` : ''}:`)
    for (const item of doc.items.filter(entry => entry.track === track.id).sort((a, b) => a.start - b.start)) {
      const media = 'media' in item ? mediaById(doc, item.media)?.name : undefined
      const detail = item.kind === 'text' ? `"${item.text.slice(0, 60)}"` : item.kind === 'shape' ? `${item.shape} ${item.fill.kind === 'solid' ? item.fill.color : `${item.fill.from}→${item.fill.to}`}` : item.kind === 'layer' ? `${item.effect} ${item.amount}%` : media ?? ''
      const scene = isVisual(item) ? ` scene ${sceneList(doc).indexOf(item) + 1}` : ''
      const effects = isVisual(item) && item.effects.length ? ` effects ${item.effects.map(kind => (item.props?.fxOff?.includes(kind) ? `${kind}(off)` : kind)).join('+')}` : ''
      const props = item.props ?? {}
      const isSound = item.kind === 'clip' || item.kind === 'audio'
      const state = [
        item.kind === 'clip' && `plays ${sec(item.sourceStart)}-${sec(sourceEnd(item))} of ${item.media}`,
        (props.speeds?.length || (props.rate && props.rate !== 1)) && `speed ${speedText(props)}`, props.filter && `filter ${props.filter}`, props.grade && `graded: ${gradeWords(props.grade)}`, props.roomGrade && `background graded: ${gradeWords(props.roomGrade)}`, props.tuck && 'behind the person', props.behind && `person cut out over ${props.behind.with}`,
        item.kind === 'clip' && `captions ${props.caption ?? captions[0]}${props.captionSize ? ` at ${props.captionSize}%` : ''}${props.captionCase && props.captionCase !== 'As written' ? ` in ${props.captionCase.toLowerCase()}` : ''}`, isSound && props.muted && 'muted', isSound && props.gain && `volume ${props.gain} dB`,
        isSound && props.levels?.length && `volume changes: ${props.levels.slice(0, 12).map(level => `${level.db > 0 ? '+' : ''}${level.db} dB at ${sec(item.start + level.at)}`).join(', ')}${props.levels.length > 12 ? ' and more' : ''}`,
        item.kind === 'audio' && item.loop && 'repeats',
        isSound && props.enhance && 'sound cleaned up', isSound && props.studio && 'studio voice', isSound && props.duck && 'lowered under speech', props.fadeIn && `fades in ${props.fadeIn}s`, props.fadeOut && `fades out ${props.fadeOut}s`,
        isVisual(item) && item.transition && `enters with ${item.transition.kind}`, props.scale && props.scale !== 100 && `scale ${props.scale}%`,
        motionSummary(item),
      ].filter(Boolean).join(', ')
      lines.push(`  ${item.id} ${item.kind}${scene} ${detail} ${sec(item.start)}-${sec(item.start + item.length)}${effects}${state ? ` (${state})` : ''}${ctx.selection.includes(item.id) ? ' [selected]' : ''}`)
    }
  })
  const cards = doc.tracks.filter(track => !track.hidden).flatMap(track => trackCards(doc, track.id))
  if (cards.length) lines.push(`Cards for spoken words: ${cards.slice(0, 40).map(cue => `${cue.card.as} ${sec(cue.start)}-${sec(cue.end)} "${cardText(cue.card, cue.text, ctx.doc.cards).replace('\n', ' | ').slice(0, 80)}"`).join('; ')}`)
  if (doc.fonts?.length) lines.push(`Fonts from files: ${doc.fonts.map(font => font.name).join(', ')}`)
  if (doc.markers?.length) lines.push('Markers: ' + doc.markers.map(marker => `${marker.id} at ${sec(marker.at)}${marker.label ? ` "${marker.label}"` : ''}${marker.state ? ` (${marker.state})` : ''}`).join('; '))
  if (doc.media.length) lines.push('Media: ' + doc.media.map(entry => `${entry.id} ${entry.kind} "${entry.name}" ${sec(entry.duration)}`).join('; '))
  return lines.join('\n')
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Reads the action calls an assistant returned. Unknown actions and non-plain arguments are dropped. */
export function parseCalls(value: unknown): ActionCall[] {
  if (!Array.isArray(value)) return []
  const calls: ActionCall[] = []
  for (const entry of value.slice(0, MAX_CALLS)) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !byId.has(entry.id)) continue
    const args: Args = {}
    // Assistants give arguments as name and value pairs; a plain object is read too.
    const given = Array.isArray(entry.args) ? entry.args.flatMap(pair => isRecord(pair) && typeof pair.name === 'string' ? [[pair.name, pair.value] as const] : [])
      : isRecord(entry.args) ? Object.entries(entry.args) : []
    for (const [key, raw] of given) {
      if (typeof raw === 'number' ? Number.isFinite(raw) : typeof raw === 'string' || typeof raw === 'boolean') args[key] = (typeof raw === 'string' ? raw.slice(0, 400) : raw) as Value
    }
    calls.push({ id: entry.id, args })
  }
  return calls
}

/** Arguments that only say which item is meant; the person sees that on the timeline. */
const POINTERS = new Set(['item', 'scene', 'track', 'id'])
/** A short readable line for a call, for the list the person sees: "Set the color look: Noir". */
export function describeCall(call: ActionCall): string {
  const said = Object.entries(call.args).flatMap(([key, value]) => {
    if (POINTERS.has(key) || value === true || value === 'true' || value === '') return []
    if (value === false || value === 'false') return ['off']
    return [key === 'at' || key === 'time' ? `at ${sec(Number(value))}` : String(value)]
  }).join(', ')
  return `${byId.get(call.id)?.label ?? call.id}${said ? `: ${said}` : ''}`
}

/** Applies calls to a document with nothing selected, for previews that are not tied to a playhead. */
export function applyCalls(doc: EditDocument, calls: readonly ActionCall[], time = 0): EditDocument {
  return runCalls(doc, calls, { time, selection: [] }).doc
}

