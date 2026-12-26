// What a right-click offers in Edits. Each place has a menu of its own, holding only what can be done
// with the thing under the pointer; a place with nothing to offer shows no menu.
import { MOD } from '../shared/keys.ts'
import {
  AlignCenterHorizontal, ArrowLeftToLine, ArrowRightToLine, AudioLines, Blend, Captions, Copy, CopyPlus, Diamond, Eye, EyeOff, Flag, FlagOff, FoldHorizontal,
  Gauge, Link2, Lock, LockOpen, Maximize, MessageCircle, Mic, Music2, Palette, Pause, Pencil, Play, Plus, RectangleHorizontal, RectangleVertical, Repeat,
  RotateCcw, Scissors, Search, Settings2, Shapes, SlidersHorizontal, Snowflake, Split, Trash2, Type, Undo2, UserRound, Volume2, VolumeX, WandSparkles, ZoomIn, ZoomOut,
  ClipboardPaste, Group,
} from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import type { MenuItem, MenuState } from '../ContextMenu'
import { findItem, isClip, isLayer, isShape, isText, isTimed, isVisual, mediaById, topVisualAt, trackHasWords, type EditDocument, type Item, type Media, type TrackSwitch } from '../edit-doc.ts'
import type { Args } from '../edit-actions'
import { animates } from '../edit-motion.ts'
import { graphicOf } from '../edit-graphics.ts'
import { itemTabs, type InspectorTab } from '../edit-workspace'
import { setCaptionView } from './caption-scope'
import { timelineWindow } from '../timeline.ts'
import type { TimelineView } from '../EditTimeline'
import type { Shelf } from '../EditShelf'
import { GUIDES, GUIDE_LABELS, type Guide } from '../edit-guides'
import { copiedMove } from './saved-moves.ts'
import { clock } from './edits-format.ts'

const S = 14
export type EditMenuContext = {
  doc: EditDocument | null
  time: number
  playing: boolean
  /** Everything selected, linked items included. */
  chosen: readonly string[]
  /** Words are picked in the transcript or on the captions row. */
  picked: boolean
  view: TimelineView
  /** How long the timeline is drawn. */
  axis: number
  transcribing: Readonly<Record<string, number>>
  assistant: boolean
  guide: Guide
  comparing: boolean
  canUndo: boolean
  act: (id: string, args?: Args) => boolean
  select: (id: string | null) => void
  seek: (time: number) => void
  toggle: () => void
  /** Opens a tab of the panel on the right. */
  inspect: (tab: InspectorTab) => void
  shelf: (tab: Shelf) => void
  transcript: () => void
  /** Puts a request in the chat box, ready to finish or send. */
  ask: (text: string) => void
  trackSettings: (id: string) => void
  toggleTrack: (id: string, key: TrackSwitch) => void
  removeTrack: (id: string) => void
  addTrack: () => void
  cutWords: () => void
  /** Copies how an item moves, and gives that to others. */
  copyMotion: (id: string) => void
  pasteMotion: (ids: readonly string[]) => void
  /** Deletes everything selected. */
  remove: () => void
  undo: () => void
  zoomBy: (factor: number) => void
  fit: () => void
  guides: (guide: Guide) => void
  compare: (on: boolean) => void
  place: (media: string) => void
  relink: (media: string) => void
  transcribe: (media: string) => void
  cancelTranscribe: (media: string) => void
  removeMedia: (media: string) => void
}
type Built = { title?: string; items: MenuItem[] }

/** Joins groups with a line between them and drops the empty ones. */
export function groups(...all: (MenuItem | false | null | undefined)[][]): MenuItem[] {
  const full = all.map(group => group.filter(Boolean) as MenuItem[]).filter(group => group.length)
  return full.flatMap((group, index) => index ? ['separator' as const, ...group] : group)
}

const titled = (text: string) => text.length > 42 ? `${text.slice(0, 40).trimEnd()}…` : text
export const itemKind = (item: Item) => isClip(item) ? 'Clip' : item.kind === 'image' ? 'Picture' : isShape(item) ? 'Shape' : isLayer(item) ? 'Effect layer' : isText(item) ? (item.props?.sticker ? 'Element' : 'Text') : 'Sound'
export const itemName = (doc: EditDocument, item: Item) => isText(item) ? item.text.split('\n')[0] || 'Text'
  : 'media' in item ? mediaById(doc, item.media)?.name ?? itemKind(item) : itemKind(item)

function severalMenu(c: EditMenuContext): Built {
  const count = c.chosen.length
  return { title: `${count} selected`, items: groups(
    [
      { label: 'Duplicate them', icon: <CopyPlus size={S} />, shortcut: `${MOD} D`, run: () => c.act('duplicate') },
      { label: 'Link or unlink them', icon: <Link2 size={S} />, shortcut: `${MOD} L`, run: () => c.act('link', { items: c.chosen.join(',') }) },
      { label: 'Group or ungroup them', icon: <Group size={S} />, shortcut: `${MOD} G`, run: () => c.act('group', { items: c.chosen.join(',') }) },
    ],
    [
      { label: 'Arrive one after another', icon: <Diamond size={S} />, run: () => c.act('stagger', { items: c.chosen.join(',') }) },
      !!copiedMove() && { label: 'Paste the movement', icon: <ClipboardPaste size={S} />, run: () => c.pasteMotion(c.chosen) },
    ],
    [{ label: `Delete ${count} items`, icon: <Trash2 size={S} />, shortcut: 'Del', danger: true, run: c.remove }],
  ) }
}

export function itemMenu(doc: EditDocument, item: Item, c: EditMenuContext): Built {
  const inside = c.time > item.start + 1e-6 && c.time < item.start + item.length - 1e-6
  const on: Args = { item: item.id }
  const tab = (name: InspectorTab, label: string, icon: ReactNode): MenuItem | false =>
    itemTabs(item).includes(name) && { label, icon, run: () => { c.select(item.id); c.inspect(name) } }
  const media = 'media' in item ? mediaById(doc, item.media) : undefined
  const held = isClip(item) && !!item.props?.freeze
  const muted = !!item.props?.muted
  return { title: titled(itemName(doc, item)), items: groups(
    [
      { label: 'Split at the playhead', icon: <Scissors size={S} />, shortcut: 'S', disabled: !inside || isText(item), run: () => c.act('split', on) },
      inside && { label: 'Trim the start to the playhead', icon: <ArrowLeftToLine size={S} />, shortcut: '[', run: () => c.act('trim-start', on) },
      inside && { label: 'Trim the end to the playhead', icon: <ArrowRightToLine size={S} />, shortcut: ']', run: () => c.act('trim-end', on) },
    ],
    isClip(item) ? [
      tab('Timing', 'Speed…', <Gauge size={S} />),
      !held && { label: item.props?.reverse ? 'Play forwards' : 'Play backwards', icon: <RotateCcw size={S} />, run: () => c.act('reverse', { ...on, on: !item.props?.reverse }) },
      !held && inside && { label: 'Freeze this frame', icon: <Snowflake size={S} />, shortcut: 'F', run: () => c.act('freeze-frame', on) },
    ] : [],
    isText(item) && graphicOf(item.props?.sticker) ? [tab('Parts', 'Colors of its parts…', <Palette size={S} />)] : isText(item) ? [tab('Text', 'Edit the words…', <Pencil size={S} />)] : isShape(item) ? [tab('Shape', 'Colors and size…', <Shapes size={S} />)] : [],
    isVisual(item) ? [
      tab('Colors', 'Colors…', <Palette size={S} />),
      tab('Effects', 'Effects…', <WandSparkles size={S} />),
      tab('Cutout', 'Mask and green screen…', <Shapes size={S} />),
      tab('Design', 'Design layers…', <Pencil size={S} />),
      item.start > 0 && { label: 'Transition…', icon: <Blend size={S} />, run: () => { c.select(item.id); c.shelf('Transitions') } },
      tab('Layout', 'Position and size…', <AlignCenterHorizontal size={S} />),
      tab('Motion', 'Animation…', <Diamond size={S} />),
      (isClip(item) || item.kind === 'image') && { label: item.props?.behind ? 'Show the background again' : 'Remove the background', icon: <UserRound size={S} />, run: () => { c.act('remove-background', { ...on, with: item.props?.behind ? 'none' : 'below' }); if (!item.props?.behind) { c.select(item.id); c.inspect('Cutout') } } },
    ] : [tab('Motion', 'Animation…', <Diamond size={S} />)],
    item.kind !== 'audio' && item.kind !== 'layer' ? [
      (animates(item.props) || !!item.props?.animation) && { label: 'Copy the movement', icon: <Copy size={S} />, run: () => c.copyMotion(item.id) },
      !!copiedMove() && { label: 'Paste the movement', icon: <ClipboardPaste size={S} />, run: () => c.pasteMotion([item.id]) },
    ] : [],
    isTimed(item) && !held ? [
      { label: muted ? 'Unmute' : 'Mute', icon: muted ? <Volume2 size={S} /> : <VolumeX size={S} />, run: () => c.act('mute-item', { ...on, on: !muted }) },
      tab('Audio', 'Volume and fades…', <SlidersHorizontal size={S} />),
      item.kind === 'audio' && !item.props?.reverse && { label: item.loop ? 'Play it once' : 'Repeat to the end', icon: <Repeat size={S} />, run: () => c.act('repeat-sound', { ...on, on: !item.loop }) },
      isClip(item) && !muted && { label: 'Separate the sound', icon: <Music2 size={S} />, run: () => c.act('separate-audio', on) },
      isClip(item) && !!media && !media.transcript.length && c.transcribing[media.id] === undefined && { label: 'Transcribe', icon: <Mic size={S} />, run: () => c.transcribe(media.id) },
      isClip(item) && !!media?.transcript.length && tab('Captions', 'Captions…', <Captions size={S} />),
    ] : [],
    [
      c.assistant && { label: 'Ask the AI about this…', icon: <MessageCircle size={S} />, run: () => { c.select(item.id); c.ask('') } },
      { label: 'Duplicate', icon: <CopyPlus size={S} />, shortcut: `${MOD} D`, run: () => c.act('duplicate', on) },
    ],
    [
      { label: 'Delete', icon: <Trash2 size={S} />, shortcut: 'Del', danger: true, run: () => { if (c.act('delete', on)) c.select(null) } },
      !isVisual(item) && { label: 'Delete and close the gap', icon: <FoldHorizontal size={S} />, shortcut: 'Shift Del', danger: true, run: () => { if (c.act('ripple-delete', on)) c.select(null) } },
    ],
  ) }
}

export function mediaMenu(media: Media, doc: EditDocument, c: EditMenuContext): Built {
  const used = doc.items.some(item => 'media' in item && item.media === media.id)
  const working = c.transcribing[media.id] !== undefined
  return { title: titled(media.name), items: groups(
    [{ label: 'Put at the playhead', icon: <Plus size={S} />, run: () => c.place(media.id) }],
    [
      media.kind !== 'image' && !media.transcript.length && !working && { label: 'Transcribe', icon: <Mic size={S} />, run: () => c.transcribe(media.id) },
      working && { label: 'Stop transcribing', icon: <AudioLines size={S} />, run: () => c.cancelTranscribe(media.id) },
      { label: 'Locate the file again…', icon: <Link2 size={S} />, run: () => c.relink(media.id) },
    ],
    [{ label: used ? 'Remove (it is on the timeline)' : 'Remove from this edit', icon: <Trash2 size={S} />, danger: true, disabled: used, run: () => c.removeMedia(media.id) }],
  ) }
}

function trackMenu(doc: EditDocument, id: string, c: EditMenuContext): Built | null {
  const track = doc.tracks.find(entry => entry.id === id)
  if (!track) return null
  const flip = (key: 'locked' | 'hidden' | 'muted') => () => c.toggleTrack(id, key)
  return { title: track.name, items: groups(
    [
      { label: 'Name and order…', icon: <Settings2 size={S} />, run: () => c.trackSettings(id) },
      { label: track.locked ? 'Unlock' : 'Lock', icon: track.locked ? <LockOpen size={S} /> : <Lock size={S} />, run: flip('locked') },
      { label: track.hidden ? 'Show' : 'Hide', icon: track.hidden ? <Eye size={S} /> : <EyeOff size={S} />, run: flip('hidden') },
      { label: track.muted ? 'Unmute' : 'Mute', icon: track.muted ? <Volume2 size={S} /> : <VolumeX size={S} />, run: flip('muted') },
    ],
    [{ label: 'Add a track', icon: <Plus size={S} />, run: c.addTrack }],
    [{ label: 'Remove this track', icon: <Trash2 size={S} />, danger: true, disabled: doc.tracks.length < 2, run: () => c.removeTrack(id) }],
  ) }
}

function timelineMenu(at: number, c: EditMenuContext, track?: string): Built {
  return { title: clock(at), items: groups(
    [
      { label: 'Move the playhead here', icon: <Play size={S} />, run: () => c.seek(at) },
      { label: 'Add a marker here', icon: <Flag size={S} />, shortcut: 'M', run: () => c.act('add-marker', { at }) },
      !!track && { label: 'Add text here', icon: <Type size={S} />, run: () => c.act('add-text', { text: 'Your title', at }) },
    ],
    track ? [{ label: 'Add a track', icon: <Plus size={S} />, run: c.addTrack }, { label: 'Track settings…', icon: <Settings2 size={S} />, run: () => c.trackSettings(track) }]
      : [{ label: 'Remove all markers', icon: <FlagOff size={S} />, disabled: !c.doc?.markers?.length, run: () => c.act('clear-markers') }],
    [
      { label: 'Zoom in', icon: <ZoomIn size={S} />, run: () => c.zoomBy(2) },
      { label: 'Zoom out', icon: <ZoomOut size={S} />, disabled: c.view.zoom <= 1, run: () => c.zoomBy(.5) },
      { label: 'Fit the whole edit', icon: <FoldHorizontal size={S} />, disabled: c.view.zoom <= 1, run: c.fit },
    ],
    [{ label: 'Undo', icon: <Undo2 size={S} />, shortcut: `${MOD} Z`, disabled: !c.canUndo, run: c.undo }],
  ) }
}

function wordsMenu(c: EditMenuContext, at: number | null, track: string, text?: string): Built {
  const unseen = !!c.doc?.tracks.find(entry => entry.id === track)?.captionsHidden
  return { title: text ? `“${titled(text)}”` : 'Captions', items: groups(
    [
      at !== null && { label: 'Move the playhead here', icon: <Play size={S} />, run: () => c.seek(at) },
      { label: 'Cut the picked words', icon: <Scissors size={S} />, shortcut: 'Del', danger: true, disabled: !c.picked, run: c.cutWords },
      c.assistant && c.picked && { label: 'Ask the AI about these words…', icon: <MessageCircle size={S} />, run: () => c.ask('') },
    ],
    [{ label: unseen ? 'Show captions in the video' : 'Hide captions in the video', icon: unseen ? <Eye size={S} /> : <EyeOff size={S} />, run: () => c.toggleTrack(track, 'captionsHidden') }],
    [
      !!text && { label: 'Copy the word', icon: <Copy size={S} />, run: () => void navigator.clipboard.writeText(text) },
      { label: 'Find and replace words…', icon: <Search size={S} />, run: c.transcript },
      { label: 'All caption lines…', icon: <Pencil size={S} />, run: () => { setCaptionView('text'); c.shelf('Captions') } },
      { label: 'Caption styles…', icon: <Captions size={S} />, run: () => { setCaptionView('style'); c.shelf('Captions') } },
    ],
  ) }
}

function previewMenu(doc: EditDocument, c: EditMenuContext, stage: Element | null): Built {
  const shot = topVisualAt(doc, c.time)
  return { title: 'Preview', items: groups(
    [
      { label: c.playing ? 'Pause' : 'Play', icon: c.playing ? <Pause size={S} /> : <Play size={S} />, shortcut: 'Space', run: c.toggle },
      { label: 'Fill the screen', icon: <Maximize size={S} />, run: () => void stage?.requestFullscreen() },
    ],
    shot ? [
      { label: 'Select this shot', icon: <Split size={S} />, run: () => c.select(shot.id) },
      { label: 'Colors…', icon: <Palette size={S} />, run: () => { c.select(shot.id); c.inspect('Colors') } },
      { label: 'Position and size…', icon: <AlignCenterHorizontal size={S} />, run: () => { c.select(shot.id); c.inspect('Layout') } },
    ] : [],
    [
      { label: 'Add text here', icon: <Type size={S} />, shortcut: 'T', run: () => c.act('add-text', { text: 'Your title' }) },
      { label: 'Add a marker', icon: <Flag size={S} />, shortcut: 'M', run: () => c.act('add-marker') },
    ],
    [
      doc.format === 'portrait'
        ? { label: 'Make it wide (16:9)', icon: <RectangleHorizontal size={S} />, run: () => c.act('set-format', { format: 'landscape' }) }
        : { label: 'Make it tall (9:16)', icon: <RectangleVertical size={S} />, run: () => c.act('set-format', { format: 'portrait' }) },
      ...GUIDES.filter(guide => guide !== c.guide).map(guide => ({ label: guide === 'off' ? 'Hide the guides' : `Guides: ${GUIDE_LABELS[guide]}`, run: () => c.guides(guide) })),
      { label: c.comparing ? 'Stop comparing' : 'Compare with the original', icon: <Eye size={S} />, run: () => c.compare(!c.comparing) },
    ],
  ) }
}

/** The title and items for what is under `target`, or null when nothing can be done there. */
function menuAt(target: HTMLElement, x: number, c: EditMenuContext): Built | null {
  const { doc } = c
  if (!doc) return null
  const near = (selector: string) => target.closest<HTMLElement>(selector)
  const itemId = near('[data-item-id]')?.dataset.itemId
  const item = itemId ? findItem(doc, itemId) : undefined
  if (item) {
    if (c.chosen.length > 1 && c.chosen.includes(item.id)) return severalMenu(c)
    c.select(item.id)
    return itemMenu(doc, item, c)
  }
  const file = mediaById(doc, near('[data-media-id]')?.dataset.mediaId ?? '')
  if (file) return mediaMenu(file, doc, c)
  const tile = near('.studio-tile, .style-card, [data-style]')
  if (tile) {
    const button = tile.matches('button') ? tile as HTMLButtonElement : tile.querySelector('button')
    const name = button?.querySelector('.studio-tile-name span, :scope > span:last-child')?.textContent ?? ''
    const style = !!near('.style-card, [data-style]')
    // Captions and titles always have a style, so the one in use cannot be taken off.
    const removable = !tile.closest('.wide') && button?.getAttribute('aria-pressed') === 'true'
    const verb = tile.querySelector('.tlabel')?.textContent?.trim()
    return button && { title: name, items: [{ label: style ? 'Look closer' : verb === 'Add' ? 'Add at the playhead' : removable ? 'Take it off' : 'Use it',
      icon: style ? <Eye size={S} /> : <Plus size={S} />, run: () => button.click() }] }
  }
  const ruler = document.querySelector('.edits-view .et-ruler')?.getBoundingClientRect()
  const win = timelineWindow(c.axis, c.view.zoom, c.view.start)
  const at = ruler ? Math.max(0, Math.min(c.axis, win.start + win.span * (x - ruler.left) / Math.max(1, ruler.width))) : c.time
  if (near('.et-lane.captions')) return trackHasWords(doc, near('.et-lane')!.dataset.track!) ? wordsMenu(c, at, near('.et-lane')!.dataset.track!, near('.word')?.textContent ?? undefined) : timelineMenu(at, c)
  const track = near('.et-head, .et-lane')?.dataset.track
  if (near('.et-head')) return track ? trackMenu(doc, track, c) : null
  if (near('.et-lane')) return timelineMenu(at, c, track)
  if (near('.et-corner')) return { title: 'Timeline', items: [{ label: 'Add a track', icon: <Plus size={S} />, run: c.addTrack }] }
  if (near('.et-ruler, .edit-timeline')) return timelineMenu(at, c)
  const said = near('[data-said]')
  if (said) return wordsMenu(c, null, said.textContent ?? undefined)
  if (near('.edit-stage, .edit-frame')) return previewMenu(doc, c, document.querySelector('.edits-view .edit-stage'))
  return null
}

const TYPING = 'input:not([type="range"]):not([type="checkbox"]):not([type="color"]), textarea, select, [contenteditable="true"]'
/** True where the system menu belongs: a field being typed in, or text the person has selected. */
export const keepsSystemMenu = (target: HTMLElement) => !!target.closest(TYPING)
  || (!!window.getSelection()?.toString().trim() && window.getSelection()!.containsNode(target, true))

export function openEditMenu(event: MouseEvent, c: EditMenuContext, show: (menu: MenuState) => void) {
  const target = event.target as HTMLElement
  event.stopPropagation()
  if (keepsSystemMenu(target)) return
  event.preventDefault()
  // The menu key has no pointer position, so its menu opens at the thing itself.
  const bounds = target.getBoundingClientRect()
  const place = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : { x: bounds.left, y: bounds.bottom }
  const built = menuAt(target, place.x, c)
  show(built?.items.length ? { ...place, ...built } : null)
}
