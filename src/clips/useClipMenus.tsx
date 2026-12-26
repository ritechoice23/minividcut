// Right-click menus in Clips: the menu for a clip, and the menus on the timeline, the viewer
// and the clips list.
import { MOD } from '../shared/keys.ts'
import {
  ArrowDownToLine, AudioLines, Check, ChevronLeft, ChevronRight, Copy, Crop, Film, Flag, FolderPlus, Gauge, Layers,
  Move, Music2, Pause, Pencil, Play, Plus, RotateCcw, ScissorsLineDashed, Search, Settings as SettingsIcon, Sparkles,
  Split, Subtitles, Trash2, ZoomIn, ZoomOut,
} from 'lucide-react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { clipSegments, MAX_CLIPS, stamp, validRange, type Clip } from '../clip'
import { clipRate, rateLabel } from '../clip-speed'
import type { MenuItem } from '../ContextMenu'
import { CENTER } from '../framing'
import { markNear } from '../shared/marks'
import { MAX_TIMELINE_ZOOM } from '../timeline'
import type { AppTab } from '../workspace'
import { selectDuration, selectHasSource, setVoiceSource, useSession, videoElement } from './session-store'
import { setContextMenu, setMomentsOpen, setPaletteOpen, setRenaming, timelineBody, useUi } from './ui-store'
import { selectBusy, useClipLocked, useExportState } from './export-store'
import { useClipDocument } from './document-store'
import { setSettingsOpen, useApp } from '../app-store'
import { useCanPosition, useCanSaveRange, useCanTrim, useClipName, useDisabled, usePlayerPlaying, useTimelineScale, useTrimDisabled } from './derived'
import { seek, sequenceNow } from './playback-actions'
import { selectClip, zoomTimelineTo } from './timeline-actions'
import { useTimelineWindow } from './useTimelineView'
import { captionJob, useEditingCaptionJob } from './caption-store'
import { musicPlayer, useCanMixPreview } from './music-store'
import { askInput } from './find-store'
import { clipActions } from './action-registry'
import { registerClipActions } from './action-registry'

export type ClipMenusContext = {
  projectBusy: boolean
  TABS: AppTab[]
}

const TYPING = 'input:not([type="range"]):not([type="checkbox"]), textarea, select, [contenteditable="true"]'

export function useClipMenus(context: ClipMenusContext) {
  const { projectBusy, TABS } = context
  const {
    addClip, addMarkAt, captionClip, chooseVideo, ck, duplicateClip, editBoundary, exportOnly, goHome, openExport,
    openInEdits, previewClip, removeClip, removeMarkId, resetTimeline, setFramePosition, splitAtPlayhead, titleClip,
    togglePanel, togglePlay, trimSection, updateClip,
  } = clipActions
  const playerPlaying = usePlayerPlaying()
  const canMixPreview = useCanMixPreview()
  const canTrim = useCanTrim()
  const editingCaptionJob = useEditingCaptionJob()
  const canSaveRange = useCanSaveRange()
  const canPosition = useCanPosition()
  const { toSource } = useTimelineScale()
  const { visibleTime, markShown } = useTimelineWindow()
  const disabled = useDisabled()
  const trimDisabled = useTrimDisabled()
  const clipName = useClipName()
  const recordingNow = useApp(state => state.recordingNow)
  const appTab = useApp(state => state.appTab)
  const settingsOpen = useApp(state => state.settingsOpen)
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
          sequenceNow().player.current?.pause()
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
    // Every other screen has menus of its own. These are for Clips.
    if (window.getSelection()?.toString().trim() && window.getSelection()!.containsNode(target, true)) return
    if (appTab !== 'clips' || settingsOpen) { if (!target.closest(TYPING)) event.preventDefault(); return }
    if (target.closest(TYPING)) return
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
    const word = target.closest<HTMLElement>('.transcript-words button')
    if (word) {
      const text = word.textContent ?? ''
      setContextMenu({ ...at, title: `“${text}”`, items: [
        { label: 'Copy the word', icon: <Copy size={14} />, run: () => void navigator.clipboard.writeText(text) },
        { label: 'Find and replace words…', icon: <Search size={14} />, run: () => word.closest('.sheet')?.querySelector<HTMLInputElement>('.find-replace input')?.focus() },
        'separator',
        { label: 'Cut the picked words', icon: <ScissorsLineDashed size={14} />, danger: true, disabled: !word.parentElement?.querySelector('[aria-pressed="true"]'),
          run: () => word.closest('.sheet')?.querySelector<HTMLButtonElement>('.transcript-actions .button.primary')?.click() },
      ] })
      return
    }
    // The side panels and their controls have nothing to offer here.
    if (target.closest('.sheet, .tool-rail, .topbar, dialog, [role="dialog"], button')) return
    setContextMenu({ ...at, items: [
      { label: 'New project…', icon: <FolderPlus size={14} />, shortcut: ck('open'), disabled: busy || loading, run: () => void chooseVideo() },
      ...(hasSource ? [
        { label: 'Go home', icon: <Film size={14} />, disabled: projectBusy, run: () => void goHome() },
        { label: 'Find clips with AI…', icon: <Sparkles size={14} />, shortcut: ck('find'), run: () => { setMomentsOpen(true); askInput.current?.focus() } },
      ] : []),
      { label: 'All actions…', icon: <Search size={14} />, shortcut: `${MOD} K`, run: () => setPaletteOpen(true) },
      'separator',
      ...(hasSource ? [{ label: 'Export…', icon: <ArrowDownToLine size={14} />, disabled: loading, run: openExport }] : []),
      { label: 'Settings', icon: <SettingsIcon size={14} />, run: () => setSettingsOpen(true) },
    ] })
  }
  registerClipActions({ openContextMenu })
  return { openContextMenu }
}
