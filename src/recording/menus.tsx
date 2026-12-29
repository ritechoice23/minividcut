import { MOD } from '../shared/keys.ts'
import {
  ArrowLeftRight, AudioLines, ChevronsUp, Circle, Copy, Crop, EarOff, Expand, Eye, EyeOff, Flag, FlipHorizontal2, FolderOpen, Gauge, Headphones, LayoutGrid, Maximize, Mic, MicOff,
  Monitor, MonitorUp, MousePointer2, Move, Paintbrush, Pause, Pencil, Play, Plus, RectangleHorizontal, RectangleVertical, RefreshCw, RotateCcw, RotateCw,
  Settings2, ShieldCheck, Square, SquareStack, Trash2, Undo2, Video, Volume2, VolumeX, WandSparkles, Waves, X,
} from 'lucide-react'
import type { MenuItem } from '../ContextMenu'
import { isFull, PRESETS, turnBy, type Preset } from './layout'
import { NEUTRAL, nextBoost, sameLook } from './studio'
import { isScreen, type Input, type Look, type Session, type Source, type Tile, type Turn } from './types'

/** Everything a right-click can reach. Each menu below picks what fits the thing that was clicked. */
export type MenuContext = {
  capture: import('../workspace').Capture
  studioVoice: (track: number) => void
  session: Session; inputs: Input[]; tiles: Tile[]; order: string[]; preset: Preset | null; shownAlone?: string; single: boolean; layoutName: string; portrait: boolean; arranging: boolean; canUndo: boolean
  minimize: boolean; copied: Look | null; canStart: boolean
  add: (input: Input) => void; addSystem: () => void; phone: () => void; addCamera: () => void; share: () => void; shareArea: () => void; refresh: () => void
  toggle: (id: string) => void; crop: (id: string) => void; expand: (id: string) => void; frame: (id: string, change: Partial<Pick<Tile, 'fit' | 'mirror' | 'crop' | 'panX' | 'panY'>>) => void
  turn: (id: string, turn: Turn) => void
  round: (id: string, circle: boolean) => void; raise: (id: string, forward: boolean) => void; place: () => void; undo: () => void; reset: () => void
  auto: (id: string) => void; look: (id: string, look: Look) => void; copy: (look: Look) => void; cursor: (id: string, shown: boolean) => void
  pickScreen: (id: string) => void; rename: (id: string) => void; reconnect: (id: string) => void; remove: (id: string) => void
  mix: (id: string, gain: number, muted: boolean) => void; clean: (id: string, on: boolean) => void; cancel: (id: string, on: boolean) => void
  boost: (id: string, boost: number) => void; level: (id: string, on: boolean) => void; alone: (id: string) => void; muteAll: (muted: boolean) => void
  master: (gain: number) => void; monitor: (on: boolean) => void; canMonitor: boolean; hear: (ids: string[], on: boolean) => void
  choose: (preset: Preset) => void; showAlone: (id: string) => void; layout: () => void; swap: () => void; orient: (portrait: boolean) => void; fullScreen: () => void
  start: () => void; stop: () => void; cancelTake: () => void; pause: (paused: boolean) => void; mark: (undo?: boolean) => void; folder: () => void; reveal: () => void
  shield: (on: boolean) => void; setMinimize: (on: boolean) => void; recommended: () => void
}

type Built = { title: string; items: MenuItem[] }
const S = 14

/** Joins groups with a line between them and drops the empty ones. */
function groups(...all: (MenuItem | false | null | undefined)[][]): MenuItem[] {
  const full = all.map(group => group.filter(Boolean) as MenuItem[]).filter(group => group.length)
  return full.flatMap((group, index) => index ? ['separator' as const, ...group] : group)
}

function colour(source: Source, c: MenuContext): MenuItem[] {
  return [
    { label: 'Auto color', icon: <WandSparkles size={S} />, run: () => c.auto(source.id) },
    { label: 'Copy color', icon: <Copy size={S} />, run: () => c.copy(source.look) },
    { label: 'Paste color', icon: <Paintbrush size={S} />, disabled: !c.copied || sameLook(c.copied, source.look), run: () => c.copied && c.look(source.id, c.copied) },
    { label: 'Reset color', icon: <RotateCcw size={S} />, disabled: sameLook(source.look, NEUTRAL), run: () => c.look(source.id, NEUTRAL) },
  ]
}

const crop = (source: Source, c: MenuContext, cropped: boolean): (MenuItem | false)[] => [
  { label: isScreen(source.kind) ? 'Choose an area…' : 'Crop to a region…', icon: <Crop size={S} />, run: () => c.crop(source.id) },
  cropped && { label: isScreen(source.kind) ? 'Record the whole screen' : 'Use the whole picture', icon: <Maximize size={S} />, run: () => c.frame(source.id, { crop: { x: 0, y: 0, w: 1, h: 1 } }) },
]

/** One source by itself, and the way back to the layout. */
const solo = (id: string, c: MenuContext): (MenuItem | false)[] => {
  const alone = c.single && c.tiles[0]?.source === id
  return [
    !alone && { label: 'Show only this', icon: <Maximize size={S} />, run: () => c.showAlone(id) },
    alone && c.order.length > 1 && { label: `Back to ${c.layoutName}`, icon: <LayoutGrid size={S} />, shortcut: '0', run: c.layout },
  ]
}
/** Swapping seats, or going to the next source when one fills the frame. */
const swapping = (c: MenuContext): MenuItem => ({ label: c.single ? 'Next source' : 'Swap sources', icon: <ArrowLeftRight size={S} />, disabled: c.order.length < 2, run: c.swap })

const rotate = (source: Source, c: MenuContext): (MenuItem | false)[] => [
  { label: 'Rotate right', icon: <RotateCw size={S} />, run: () => c.turn(source.id, turnBy(source.turn, 90)) },
  { label: 'Rotate left', icon: <RotateCcw size={S} />, run: () => c.turn(source.id, turnBy(source.turn, -90)) },
  Boolean(source.turn) && { label: 'Stop rotating', icon: <Undo2 size={S} />, run: () => c.turn(source.id, 0) },
]

const manage = (source: Source, c: MenuContext): MenuItem[] => [
  { label: 'Rename', icon: <Pencil size={S} />, run: () => c.rename(source.id) },
  { label: 'Reconnect', icon: <RotateCw size={S} />, run: () => c.reconnect(source.id) },
  { label: 'Remove', icon: <Trash2 size={S} />, danger: true, run: () => c.remove(source.id) },
]

/** A row in the list: whether it shows, where it comes from and what it is called. */
function sourceRow(source: Source, c: MenuContext, cropped: boolean): MenuItem[] {
  const shown = c.tiles.some(tile => tile.source === source.id)
  const screen = isScreen(source.kind)
  return groups(
    [{ label: shown ? 'Hide from the recording' : 'Show in the recording', icon: shown ? <EyeOff size={S} /> : <Eye size={S} />, run: () => c.toggle(source.id) }, ...solo(source.id, c), ...crop(source, c, cropped)],
    rotate(source, c),
    screen ? [
      c.capture.screenControls && { label: source.cursor ? 'Hide the pointer' : 'Show the pointer', icon: <MousePointer2 size={S} />, run: () => c.cursor(source.id, !source.cursor) },
      { label: 'Share something else…', icon: <Monitor size={S} />, run: () => c.pickScreen(source.id) },
    ] : colour(source, c),
    manage(source, c),
  )
}

/** A picture on the stage: how it sits in the frame comes first. */
function tile(picture: Tile, source: Source, c: MenuContext): MenuItem[] {
  const { id } = source
  const index = c.tiles.indexOf(picture)
  const several = c.tiles.length > 1
  return groups(
    solo(id, c),
    [
      ...crop(source, c, !isFull(picture.crop)),
      !isFull(picture.rect) && { label: 'Expand to the whole frame', icon: <Expand size={S} />, run: () => c.expand(id) },
      { label: picture.fit ? 'Fill its place' : 'Fit without cropping', icon: <Square size={S} />, run: () => c.frame(id, { fit: !picture.fit }) },
      { label: picture.mirror ? 'Stop mirroring' : 'Mirror', icon: <FlipHorizontal2 size={S} />, run: () => c.frame(id, { mirror: !picture.mirror }) },
      (picture.panX !== .5 || picture.panY !== .5) && { label: 'Centre the picture', icon: <Move size={S} />, run: () => c.frame(id, { panX: .5, panY: .5 }) },
      !isFull(picture.rect) && { label: picture.circle ? 'Make it a rectangle' : 'Make it a circle', icon: <Circle size={S} />, run: () => c.round(id, !picture.circle) },
    ],
    rotate(source, c),
    [
      several && index < c.tiles.length - 1 && { label: 'Bring forward', icon: <SquareStack size={S} />, shortcut: c.arranging ? ']' : undefined, run: () => c.raise(id, true) },
      several && index > 0 && { label: 'Send back', icon: <SquareStack size={S} />, shortcut: c.arranging ? '[' : undefined, run: () => c.raise(id, false) },
      !c.arranging && { label: 'Move and resize', icon: <Move size={S} />, run: c.place },
      c.arranging && { label: 'Undo', icon: <Undo2 size={S} />, shortcut: `${MOD} Z`, disabled: !c.canUndo, run: c.undo },
    ],
    isScreen(source.kind) ? [] : colour(source, c),
    [{ label: 'Hide from the recording', icon: <EyeOff size={S} />, run: () => c.toggle(id) }],
  )
}

function microphone(source: Source, c: MenuContext): MenuItem[] {
  const track = c.session.saved?.trackSources.findIndex(([device]) => device === source.deviceId) ?? -1
  const others = c.session.sources.filter(item => item.kind === 'microphone' || item.kind === 'system').length > 1
  return groups(
    [
      { label: source.muted ? 'Unmute' : 'Mute', icon: source.muted ? <Mic size={S} /> : <MicOff size={S} />, run: () => c.mix(source.id, source.gain, !source.muted) },
      others && { label: 'Mute everything else', icon: <EarOff size={S} />, run: () => c.alone(source.id) },
      { label: 'Set volume to 0 dB', icon: <RotateCcw size={S} />, disabled: !source.gain, run: () => c.mix(source.id, 0, source.muted) },
      source.kind === 'microphone' && { label: source.leveling ? 'Stop auto level' : 'Set level automatically', icon: <Gauge size={S} />, run: () => c.level(source.id, !source.leveling) },
      source.kind === 'microphone' && {
        label: source.boost === 20 ? 'Remove the +20 dB boost' : source.boost === 10 ? 'Boost by 20 dB instead of 10' : 'Boost by 10 dB',
        icon: <ChevronsUp size={S} />, run: () => c.boost(source.id, nextBoost(source.boost)),
      },
      { label: source.clean ? 'Turn off clean voice' : 'Clean voice', icon: <AudioLines size={S} />, run: () => c.clean(source.id, !source.clean) },
      track >= 0 && c.session.phase === 'setup' && { label: 'Improve voice in saved take…', icon: <WandSparkles size={S} />, run: () => c.studioVoice(track + 1) },
      { label: source.cancel ? 'Keep the room echo' : 'Remove room echo', icon: <Waves size={S} />, run: () => c.cancel(source.id, !source.cancel) },
      { label: source.heard ? 'Leave out of my headphones' : 'Play in my headphones', icon: <Headphones size={S} />, run: () => c.hear([source.id], !source.heard) },
    ],
    manage(source, c),
  )
}

const system = (source: Source | undefined, c: MenuContext): MenuItem[] => source ? groups(
  [
    { label: source.muted ? 'Unmute' : 'Mute', icon: source.muted ? <Volume2 size={S} /> : <VolumeX size={S} />, run: () => c.mix(source.id, source.gain, !source.muted) },
    { label: 'Set volume to 0 dB', icon: <RotateCcw size={S} />, disabled: !source.gain, run: () => c.mix(source.id, 0, source.muted) },
  ],
  [{ label: 'Stop recording system audio', icon: <Trash2 size={S} />, danger: true, run: () => c.remove(source.id) }],
) : [{ label: 'Record system audio', icon: <Volume2 size={S} />, run: c.addSystem }]

function mixer(c: MenuContext): MenuItem[] {
  const sounds = c.session.sources.filter(source => source.kind === 'microphone' || source.kind === 'system')
  const loud = sounds.some(source => !source.muted)
  return groups(
    [
      { label: loud ? 'Mute everything' : 'Unmute everything', icon: loud ? <VolumeX size={S} /> : <Volume2 size={S} />, disabled: !sounds.length, run: () => c.muteAll(loud) },
      { label: 'Set master to 0 dB', icon: <RotateCcw size={S} />, disabled: !c.session.master, run: () => c.master(0) },
      c.capture.monitoring && { label: c.session.monitoring ? 'Stop monitoring' : 'Monitor audio', icon: <Headphones size={S} />,
        disabled: !c.session.monitoring && !c.canMonitor, run: () => c.monitor(!c.session.monitoring) },
    ],
    spare(c, 'microphone'),
  )
}

const spare = (c: MenuContext, kind?: Input['kind']): MenuItem[] => c.inputs
  .filter(input => (!kind || input.kind === kind) && !c.session.sources.some(source => source.deviceId === input.id))
  .map(input => ({ label: `Add ${input.name}`, icon: input.kind === 'camera' ? <Video size={S} /> : <Mic size={S} />, run: () => c.add(input) }))

const screens = (c: MenuContext): MenuItem[] => [
  ...c.capture.phone ? [{ label: 'Phone camera…', icon: <Video size={S} />, run: c.phone }] : [],
  ...c.capture.screen ? [
  { label: 'Share a screen or window…', icon: <MonitorUp size={S} />, run: c.share },
  { label: 'Share an area of the screen…', icon: <Crop size={S} />, run: c.shareArea }] : [],
]

function stage(c: MenuContext): MenuItem[] {
  const setup = c.session.phase === 'setup'
  return groups(
    c.tiles.length ? [
      { label: c.arranging ? 'Finish arranging' : 'Arrange', icon: <Move size={S} />, run: c.place },
      c.arranging && { label: 'Undo', icon: <Undo2 size={S} />, shortcut: `${MOD} Z`, disabled: !c.canUndo, run: c.undo },
      swapping(c),
      !c.preset && { label: 'Undo my arrangement', icon: <RotateCcw size={S} />, run: c.reset },
      { label: 'Full screen preview', icon: <Maximize size={S} />, run: c.fullScreen },
    ] : [],
    [c.capture.camera && { label: 'Add camera', icon: <Video size={S} />, run: c.addCamera }, ...screens(c)],
    setup ? [{ label: c.portrait ? 'Landscape video' : 'Portrait video', icon: c.portrait ? <RectangleHorizontal size={S} /> : <RectangleVertical size={S} />, run: () => c.orient(!c.portrait) }] : [],
  )
}

function transport(c: MenuContext): MenuItem[] {
  const { phase, marks } = c.session
  if (phase === 'recording' || phase === 'paused') return groups(
    [
      { label: 'Mark this moment', icon: <Flag size={S} />, shortcut: 'M', run: () => c.mark() },
      marks.length > 0 && { label: 'Remove the last moment', icon: <Undo2 size={S} />, run: () => c.mark(true) },
    ],
    [
      { label: phase === 'paused' ? 'Resume' : 'Pause', icon: phase === 'paused' ? <Play size={S} /> : <Pause size={S} />, run: () => c.pause(phase === 'recording') },
      { label: 'Stop and save', icon: <Square size={S} />, shortcut: c.capture.globalKeys ? 'Ctrl Shift F9' : undefined, run: c.stop },
      { label: 'Cancel recording…', icon: <X size={S} />, run: c.cancelTake },
    ],
    [{ label: 'Open folder', icon: <FolderOpen size={S} />, run: c.reveal }],
  )
  return groups(
    [{ label: 'Start recording', icon: <Circle size={S} />, disabled: phase !== 'setup' || !c.canStart, run: c.start }],
    [
      { label: 'Change folder…', icon: <FolderOpen size={S} />, disabled: phase !== 'setup', run: c.folder },
      { label: 'Open folder', icon: <FolderOpen size={S} />, run: c.reveal },
    ],
  )
}

const settings = (c: MenuContext): MenuItem[] => groups(
  [
    c.capture.screenControls && { label: c.session.shield ? 'Let MiniVidCut be recorded' : 'Hide MiniVidCut from recordings', icon: <ShieldCheck size={S} />, run: () => c.shield(!c.session.shield) },
    c.capture.globalKeys && { label: c.minimize ? 'Keep this window open' : 'Minimize for display recordings', icon: <Monitor size={S} />, run: () => c.setMinimize(!c.minimize) },
  ],
  [{ label: 'Use the recommended settings', icon: <Settings2 size={S} />, disabled: c.session.phase !== 'setup', run: c.recommended }],
)

/** Builds the menu for `place`, the `data-menu` value nearest to the pointer. */
export function menuFor(place: string, cropped: (id: string) => boolean, c: MenuContext): Built | null {
  const at = place.indexOf(':')
  const [kind, id] = at < 0 ? [place, ''] : [place.slice(0, at), place.slice(at + 1)]
  const source = c.session.sources.find(item => item.id === id)
  if (kind === 'crop') return null
  if (kind === 'source' && source) return { title: source.label, items: sourceRow(source, c, cropped(id)) }
  if (kind === 'tile' && source) {
    const picture = c.tiles.find(item => item.source === id)
    return picture ? { title: source.label, items: tile(picture, source, c) } : null
  }
  if (kind === 'colour' && source) return { title: `${source.label} color`, items: colour(source, c) }
  if (kind === 'channel' && source) return source.kind === 'system' ? { title: 'System audio', items: system(source, c) } : { title: source.label, items: microphone(source, c) }
  if (kind === 'system') return { title: 'System audio', items: system(undefined, c) }
  if (kind === 'master' || kind === 'mixer') return { title: kind === 'master' ? 'Master' : 'Audio mixer', items: mixer(c) }
  if (kind === 'device') {
    const input = c.inputs.find(item => item.id === id)
    return input ? { title: input.name, items: [{ label: 'Add to the recording', icon: <Plus size={S} />, run: () => c.add(input) }, { label: 'Look for devices again', icon: <RefreshCw size={S} />, run: c.refresh }] } : null
  }
  if (kind === 'sources') return { title: 'Video', items: groups(spare(c), screens(c), [{ label: 'Look for devices again', icon: <RefreshCw size={S} />, run: c.refresh }]) }
  if (kind === 'layout') {
    const preset = PRESETS.find(item => item.id === id)
    return preset ? { title: preset.label, items: groups(
      [{ label: 'Use this layout', icon: <LayoutGrid size={S} />, disabled: c.preset === preset.id && !c.shownAlone, run: () => c.choose(preset.id) }],
      [swapping(c), { label: 'Arrange by hand', icon: <Move size={S} />, disabled: !c.tiles.length || c.arranging, run: c.place }],
    ) } : null
  }
  if (kind === 'transport') return { title: 'Recording', items: transport(c) }
  if (kind === 'settings') return { title: 'Recording settings', items: settings(c) }
  return { title: 'Preview', items: stage(c) }
}
