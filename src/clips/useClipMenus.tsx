// Right-click menus in Clips: the menu for a clip, and the menus on the timeline, the viewer
// and the clips list.
import {
  ArrowDownToLine, AudioLines, Check, ChevronLeft, ChevronRight, Copy, Crop, Film, Flag, FolderPlus, Gauge, Layers,
  Move, Music2, Pause, Pencil, Play, Plus, RotateCcw, ScissorsLineDashed, Search, Settings as SettingsIcon, Sparkles,
  Split, Subtitles, Trash2, ZoomIn, ZoomOut,
} from 'lucide-react'
import type { MouseEvent as ReactMouseEvent, RefObject } from 'react'
import { clipSegments, MAX_CLIPS, stamp, validRange, type Clip, type Range } from '../clip'
import type { Draft } from '../clip-draft'
import { clipRate, rateLabel } from '../clip-speed'
import type { MenuItem } from '../ContextMenu'
import { CENTER, type FramePosition } from '../framing'
import type { useSequenceCompositor } from '../sequence-compositor'
import { markNear } from '../shared/marks'
import { MAX_TIMELINE_ZOOM } from '../timeline'
import type { AppTab } from '../workspace'
import type { CaptionJob } from './caption-job'
import type { Panel } from './editor-shared'
import { selectDuration, selectHasSource, setVoiceSource, useSession, videoElement } from './session-store'
import { setContextMenu, setMomentsOpen, setPaletteOpen, setRenaming, useUi } from './ui-store'
import { selectBusy, useClipLocked, useExportState } from './export-store'
import { useClipDocument } from './document-store'
import { setSettingsOpen, useApp } from '../app-store'
import { useClipName, useDisabled, useTrimDisabled } from './derived'

export type ClipMenusContext = {
  addClip: () => void
  addMarkAt: (at: number) => void
  askInput: RefObject<HTMLInputElement | null>
  canMixPreview: boolean
  canPosition: boolean
  canSaveRange: boolean
  canTrim: boolean
  captionClip: (clip: Clip) => void
  captionJob: RefObject<CaptionJob | null>
  chooseVideo: (draft?: Draft) => Promise<void>
  ck: (id: string) => string | undefined
  duplicateClip: (clip: Clip) => void
  editBoundary: (side: keyof Range, value: number, original?: Range) => boolean
  editingCaptionJob: boolean
  exportOnly: (clip: Clip) => void
  goHome: () => Promise<void>
  markShown: (at: number) => boolean
  musicPlayer: RefObject<HTMLAudioElement | null>
  openExport: () => void
  openInEdits: (clip: Clip) => Promise<void>
  playerPlaying: boolean
  previewClip: (clip: Clip, remaining?: number[]) => void
  projectBusy: boolean
  removeClip: (clip: Clip) => void
  removeMarkId: (id: string) => void
  resetTimeline: () => void
  seek: (position: number, keepSequence?: boolean) => void
  selectClip: (clip: Clip) => void
  sequence: ReturnType<typeof useSequenceCompositor>
  setFramePosition: (next: FramePosition) => void
  splitAtPlayhead: () => void
  TABS: AppTab[]
  timelineBody: RefObject<HTMLDivElement | null>
  titleClip: (clip: Clip) => Promise<void>
  togglePanel: (next: Exclude<Panel, null>) => void
  togglePlay: () => void
  toSource: (time: number) => number
  trimSection: () => void
  updateClip: (clip: Clip) => void
  visibleTime: { start: number; end: number; span: number; maxStart: number; }
  zoomTimelineTo: (requested: number) => void
}

export function useClipMenus(context: ClipMenusContext) {
  const {
    addClip, addMarkAt, askInput, canMixPreview, canPosition, canSaveRange, canTrim, captionClip, captionJob,
    chooseVideo, ck, duplicateClip, editBoundary, editingCaptionJob, exportOnly, goHome, markShown, musicPlayer,
    openExport, openInEdits, playerPlaying, previewClip, projectBusy, removeClip, removeMarkId, resetTimeline, seek,
    selectClip, sequence, setFramePosition, splitAtPlayhead, TABS, timelineBody, titleClip, togglePanel, togglePlay,
    toSource, trimSection, updateClip, visibleTime, zoomTimelineTo,
  } = context
  const disabled = useDisabled()
  const trimDisabled = useTrimDisabled()
  const clipName = useClipName()
  const recordingNow = useApp(state => state.recordingNow)
  const range = useClipDocument(state => state.range)
  const clips = useClipDocument(state => state.clips)
  const marks = useClipDocument(state => state.marks)
  const busy = useExportState(selectBusy)
  const clipLocked = useClipLocked()
  const timelineZoom = useUi(state => state.timelineZoom)
  const source = useSession(state => state.source)
  const loading = useSession(state => state.loading)
  const sourceHasNoAudio = useSession(state => state.sourceHasNoAudio)
  const duration = useSession(selectDuration)
  const hasSource = useSession(selectHasSource)
  const video = videoElement
  const clipMenuItems = (clip: Clip): MenuItem[] => {
    const locked = clipLocked(clip.id)
    return [
      { label: 'Play this clip', icon: <Play size={14} />, disabled: disabled || !canMixPreview, run: () => previewClip(clip) },
      { label: 'Rename', icon: <Pencil size={14} />, shortcut: 'F2', disabled: locked, run: () => { selectClip(clip); setRenaming(clip.id) } },
      { label: clip.title ? 'Retitle with AI' : 'Title with AI', icon: <Sparkles size={14} />, disabled: locked, run: () => void titleClip(clip) },
      { label: 'Edit captions', icon: <Subtitles size={14} />, disabled: locked, run: () => captionClip(clip) },
      { label: 'Music for this clip', icon: <Music2 size={14} />, disabled: locked, run: () => { selectClip(clip); togglePanel('music') } },
      { label: `Speed${clipRate(clip) !== 1 ? ` · ${rateLabel(clipRate(clip))}` : ''}…`, icon: <Gauge size={14} />, disabled: locked, run: () => { selectClip(clip); togglePanel('frame') } },
      ...(TABS.includes('record') && source ? [{
        label: 'Improve voice…', icon: <AudioLines size={14} />, disabled: locked || busy || recordingNow || sourceHasNoAudio || !!source.partial,
        run: () => {
          video.current?.pause()
          musicPlayer.current?.pause()
          sequence.player.current?.pause()
          setVoiceSource({ path: source.path, range: [clip.start, clip.end] })
        },
      }] : []),
      'separator',
      { label: 'Update from timeline range', icon: <Check size={14} />, disabled: locked || busy || !validRange(range, duration), run: () => updateClip(clip) },
      { label: 'Duplicate', icon: <Copy size={14} />, disabled: busy || clips.length >= MAX_CLIPS, run: () => duplicateClip(clip) },
      { label: 'Open in Edits', icon: <Layers size={14} />, disabled: locked || busy, run: () => void openInEdits(clip) },
      { label: 'Export only this clip', icon: <ArrowDownToLine size={14} />, disabled: busy, run: () => exportOnly(clip) },
      'separator',
      { label: 'Remove clip', icon: <Trash2 size={14} />, danger: true, disabled: locked || Boolean(captionJob.current?.keys.has(`clip-${clip.id}`)), run: () => removeClip(clip) },
    ]
  }

  // Right-click shows actions for whatever is under the pointer. Text fields
  // keep the system menu so copy and paste still work there.
  const openContextMenu = (event: ReactMouseEvent) => {
    const target = event.target as HTMLElement
    if (target.closest('input:not([type="range"]):not([type="checkbox"]), textarea, select, [contenteditable="true"]')) return
    event.preventDefault()
    const at = { x: event.clientX, y: event.clientY }
    const clipElement = target.closest<HTMLElement>('[data-clip-id]')
    const clip = clipElement ? clips.find(item => item.id === Number(clipElement.dataset.clipId)) : undefined
    if (clip) {
      setContextMenu({ ...at, title: clipName(clip), items: clipMenuItems(clip) })
      return
    }
    const lane = target.closest<HTMLElement>('.track, .ruler, .sound-lane, .words-lane, .music-lane')
    if (lane && hasSource) {
      const bounds = (timelineBody.current ?? lane).getBoundingClientRect()
      const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / Math.max(1, bounds.width)))
      const time = Math.max(0, Math.min(duration, toSource(visibleTime.start + fraction * visibleTime.span)))
      const under = lane.classList.contains('track')
        ? clips.find(item => clipSegments(item).some(segment => time >= segment.start && time <= segment.end))
        : undefined
      if (under) {
        setContextMenu({ ...at, title: clipName(under), items: [
          { label: 'Move playhead here', icon: <Play size={14} />, run: () => seek(time) }, 'separator', ...clipMenuItems(under),
        ] })
        return
      }
      const nearMark = markNear(marks.filter(mark => markShown(mark.at)), time, visibleTime.span * 0.012)
      setContextMenu({ ...at, title: `Timeline · ${stamp(time)}`, items: [
        { label: 'Move playhead here', icon: <Play size={14} />, run: () => seek(time) },
        nearMark ? { label: `Remove marker${nearMark.label ? ` “${nearMark.label}”` : ''}`, icon: <Flag size={14} />, run: () => removeMarkId(nearMark.id) }
          : { label: 'Add marker here', icon: <Flag size={14} />, shortcut: ck('add-marker'), run: () => addMarkAt(time) },
        { label: 'Set In here', icon: <ChevronRight size={14} />, disabled: trimDisabled, run: () => { editBoundary('start', time) } },
        { label: 'Set Out here', icon: <ChevronLeft size={14} />, disabled: trimDisabled, run: () => { editBoundary('end', time) } },
        'separator',
        { label: 'Add clip from In–Out', icon: <Plus size={14} />, shortcut: ck('add-clip'), disabled: trimDisabled || !canSaveRange || editingCaptionJob, run: addClip },
        { label: 'Split at playhead', icon: <Split size={14} />, disabled: trimDisabled || !canSaveRange || editingCaptionJob, run: splitAtPlayhead },
        { label: 'Delete In–Out range', icon: <ScissorsLineDashed size={14} />, danger: true, disabled: !canTrim, run: trimSection },
        'separator',
        { label: 'Zoom in', icon: <ZoomIn size={14} />, shortcut: ck('zoom-in'), disabled: timelineZoom === MAX_TIMELINE_ZOOM, run: () => zoomTimelineTo(timelineZoom * 2) },
        { label: 'Zoom out', icon: <ZoomOut size={14} />, shortcut: ck('zoom-out'), disabled: timelineZoom === 1, run: () => zoomTimelineTo(timelineZoom / 2) },
        { label: 'Fit whole video', icon: <Film size={14} />, shortcut: ck('zoom-fit'), disabled: timelineZoom === 1, run: () => zoomTimelineTo(1) },
        { label: 'Reset timeline', icon: <RotateCcw size={14} />, disabled, run: resetTimeline },
      ] })
      return
    }
    if (target.closest('.stage') && hasSource) {
      setContextMenu({ ...at, title: 'Preview', items: [
        { label: playerPlaying ? 'Pause' : 'Play', icon: playerPlaying ? <Pause size={14} /> : <Play size={14} />, shortcut: 'Space', run: togglePlay },
        { label: 'Add clip from In–Out', icon: <Plus size={14} />, shortcut: ck('add-clip'), disabled: trimDisabled || !canSaveRange || editingCaptionJob, run: addClip },
        'separator',
        { label: 'Center picture', icon: <Move size={14} />, disabled: !canPosition, run: () => setFramePosition(CENTER) },
        { label: 'Frame settings', icon: <Crop size={14} />, run: () => togglePanel('frame') },
        { label: 'Captions', icon: <Subtitles size={14} />, run: () => togglePanel('captions') },
        'separator',
        { label: 'Export…', icon: <ArrowDownToLine size={14} />, disabled: !hasSource || loading, run: openExport },
      ] })
      return
    }
    setContextMenu({ ...at, items: [
      { label: 'New project…', icon: <FolderPlus size={14} />, shortcut: ck('open'), disabled: busy || loading, run: () => void chooseVideo() },
      { label: 'Go home', icon: <Film size={14} />, disabled: !hasSource || projectBusy, run: () => void goHome() },
      { label: 'Find clips with AI…', icon: <Sparkles size={14} />, shortcut: ck('find'), disabled: !hasSource, run: () => { setMomentsOpen(true); askInput.current?.focus() } },
      { label: 'All actions…', icon: <Search size={14} />, shortcut: 'Ctrl K', run: () => setPaletteOpen(true) },
      'separator',
      { label: 'Export…', icon: <ArrowDownToLine size={14} />, disabled: !hasSource || loading, run: openExport },
      { label: 'Settings', icon: <SettingsIcon size={14} />, run: () => setSettingsOpen(true) },
    ] })
  }
  return { openContextMenu }
}
