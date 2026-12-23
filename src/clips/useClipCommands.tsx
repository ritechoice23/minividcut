// Everything the command palette (Ctrl K) offers: the Clips actions, and the Edits actions
// while Edits is open.
import { invoke } from '@tauri-apps/api/core'
import {
  ArrowDownToLine, AudioLines, Check, ChevronLeft, ChevronRight, Clapperboard, Copy, Crop, Film, Flag, FolderOpen,
  FolderPlus, Keyboard, Layers, Minus, Monitor, Move, Music2, Palette, Pencil, Play, Plus, Redo2, RotateCcw, ScanFace,
  ScissorsLineDashed, Settings as SettingsIcon, Smartphone, Sparkles, Split, Subtitles, Trash2, Undo2, Video, Volume2,
  WandSparkles, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import type { CaptionStyle } from '../captions'
import { splitRange, type Clip, type Range } from '../clip'
import type { Draft } from '../clip-draft'
import type { PaletteCommand } from '../CommandPalette'
import { ACTIONS, keysLabel, unavailable } from '../edit-actions'
import { useEditHost } from '../edit-bridge'
import { CENTER_OUTCOME, TIGHTEN_OUTCOME, type splitOutcome } from '../editor-guidance'
import { activeTime } from '../editor-store'
import type { EditAsk } from '../EditsView'
import { CENTER, type FramePosition } from '../framing'
import type { Mark } from '../shared/marks'
import type { AppUpdate } from '../useAppUpdate'
import type { AppTab } from '../workspace'
import { message, setFraming, setReviewIndex, setSections, type Panel } from './editor-shared'
import { setMuted, setNotice, setPanel, setRenaming, setShortcuts, setSplitMode, useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { useSpeech } from './speech-store'
import { selectCanRedo, selectCanUndo, selectSelectedClip, useClipDocument } from './document-store'
import { setFormat, setSettingsOpen, useApp } from '../app-store'
import { redoEdit, undoEdit } from './edit-actions'
import { useCanOpenPanels, useCanPosition, useCanSaveRange, useCanTrim, useDisabled, useExportSummary, useFindingSpeaker, useOutputFormat, useOutputFraming, usePlayerPlaying, useSelectedLocked, useTrimDisabled } from './derived'
import { zoomTimelineTo } from './timeline-actions'
import { useCaptionsRunning } from './caption-store'
import { useFind } from './find-store'

export type ClipCommandsContext = {
  addClip: () => void
  addDesign: (kind: "text" | "shape") => string | undefined
  addMarkAt: (at: number) => void
  applyCaptionStyle: (style: CaptionStyle) => boolean
  askEdits: (ask: EditAsk, show?: boolean) => void
  cancelExport: () => void
  captionStyle: CaptionStyle | undefined
  centerOnSpeaker: () => Promise<void>
  chooseExportFolder: () => Promise<void>
  chooseVideo: (draft?: Draft) => Promise<void>
  ck: (id: string) => string | undefined
  clearAllMarks: () => void
  clearMoments: () => void
  duplicateClip: (clip: Clip) => void
  editBoundary: (side: keyof Range, value: number, original?: Range) => boolean
  exportOnly: (clip: Clip) => void
  goHome: () => Promise<void>
  listenToVideo: (auto?: boolean) => Promise<void>
  openExport: () => void
  openInEdits: (clip: Clip) => Promise<void>
  projectBusy: boolean
  removeClip: (clip: Clip) => void
  resetRange: () => void
  resetTimeline: () => void
  reviewSection: (parts: Range[], index: number) => void
  setFramePosition: (next: FramePosition) => void
  setRecordRename: Dispatch<SetStateAction<number>>
  setRenameSignal: Dispatch<SetStateAction<number>>
  showRecord: () => void
  showSplit: (tab?: "find" | "time") => void
  splitAtPlayhead: () => void
  splitDetail: ReturnType<typeof splitOutcome>
  splitParts: (parts: Range[] | null, selectLast?: boolean) => void
  stepMarkFrom: (back: boolean) => void
  TABS: AppTab[]
  tightenClips: (targets: Clip[]) => void
  titleClip: (clip: Clip) => Promise<void>
  toggleAutoTitles: () => Promise<void>
  togglePanel: (next: Exclude<Panel, null>) => void
  togglePlay: () => void
  trimSection: () => void
  updateClip: (clip: Clip) => void
  updates: AppUpdate
}

export function useClipCommands(context: ClipCommandsContext) {
  const {
    addClip, addDesign, addMarkAt, applyCaptionStyle, askEdits, cancelExport, captionStyle, centerOnSpeaker,
    chooseExportFolder, chooseVideo, ck, clearAllMarks, clearMoments, duplicateClip, editBoundary, exportOnly, goHome,
    listenToVideo, openExport, openInEdits, projectBusy, removeClip, resetRange, resetTimeline, reviewSection,
    setFramePosition, setRecordRename, setRenameSignal, showRecord, showSplit, splitAtPlayhead, splitDetail,
    splitParts, stepMarkFrom, TABS, tightenClips, titleClip, toggleAutoTitles, togglePanel, togglePlay, trimSection,
    updateClip, updates,
  } = context
  const moments = useFind(state => state.moments)
  const momentRunning = useFind(state => state.momentRunning)
  const playerPlaying = usePlayerPlaying()
  const canTrim = useCanTrim()
  const captionsRunning = useCaptionsRunning()
  const canSaveRange = useCanSaveRange()
  const canPosition = useCanPosition()
  const findingSpeaker = useFindingSpeaker()
  const noVideo = useDisabled()
  const disabled = useDisabled()
  const canOpenPanels = useCanOpenPanels()
  const selectedLocked = useSelectedLocked()
  const trimDisabled = useTrimDisabled()
  const format = useOutputFormat()
  const framing = useOutputFraming()
  const summary = useExportSummary()
  const appTab = useApp(state => state.appTab)
  const recordingNow = useApp(state => state.recordingNow)
  const range = useClipDocument(state => state.range)
  const clips = useClipDocument(state => state.clips)
  const sections = useClipDocument(state => state.sections)
  const reviewIndex = useClipDocument(state => state.reviewIndex)
  const marks = useClipDocument(state => state.marks)
  const selectedClip = useClipDocument(selectSelectedClip)
  const canUndo = useClipDocument(selectCanUndo)
  const canRedo = useClipDocument(selectCanRedo)
  const listening = useSpeech(state => state.listening)
  const autoTitles = useSpeech(state => state.autoTitles)
  const titleProgress = useSpeech(state => state.titleProgress)
  const cancelingExport = useExportState(state => state.cancelingExport)
  const busy = useExportState(selectBusy)
  const splitMode = useUi(state => state.splitMode)
  const timelineZoom = useUi(state => state.timelineZoom)
  const muted = useUi(state => state.muted)
  const editHost = useEditHost()
  const editCommands: PaletteCommand[] = editHost ? ACTIONS.map(action => {
    const why = unavailable(action, editHost.context())
    return { id: 'edit:' + action.id, group: 'Edits · ' + action.group, label: action.label, detail: why ?? action.description, keywords: action.keywords, shortcut: keysLabel(editHost.keymap[action.id] ?? action.keys), disabled: !!why, run: () => { editHost.run(action.id) } }
  }) : []
  const commands: PaletteCommand[] = [
    { id: 'open', group: 'Video', label: 'Open video…', icon: <FolderOpen size={16} />, shortcut: ck('open'), keywords: 'import file new project', run: () => void chooseVideo() },
    { id: 'new-project', group: 'Project', label: 'Turn a long video into shorts…', icon: <FolderPlus size={16} />, keywords: 'start create another video new project clips', disabled: projectBusy, run: () => void chooseVideo() },
    { id: 'new-edit', group: 'Project', label: 'Edit a video…', icon: <Layers size={16} />, keywords: 'timeline tracks new edit start', run: () => askEdits({ kind: 'new' }) },
    { id: 'switch-project', group: 'Project', label: 'Go home', icon: <Film size={16} />, keywords: 'all projects switch open recent home back', disabled: noVideo || projectBusy, run: () => void goHome() },
    { id: 'rename-project', group: 'Project', label: 'Rename project…', icon: <Pencil size={16} />, keywords: 'projects name', disabled: noVideo, run: () => setRenameSignal(count => count + 1) },
    { id: 'play', group: 'Video', label: playerPlaying ? 'Pause' : 'Play', icon: <Play size={16} />, shortcut: 'Space', disabled: noVideo, run: togglePlay },
    { id: 'mute', group: 'Video', label: muted ? 'Unmute preview' : 'Mute preview', icon: <Volume2 size={16} />, disabled: noVideo, run: () => setMuted(value => !value) },
    { id: 'find', group: 'Find', label: 'Find clips with AI…', icon: <Sparkles size={16} />, shortcut: ck('find'), keywords: 'smart split moments search', disabled: noVideo, run: () => showSplit() },
    { id: 'clear-find', group: 'Find', label: 'Clear clip suggestions', icon: <Trash2 size={16} />, disabled: !moments.length || momentRunning, run: clearMoments },
    { id: 'listen', group: 'Find', label: 'Show what is said on the timeline', icon: <AudioLines size={16} />, keywords: 'transcript words listen', disabled: noVideo || listening !== null, run: () => void listenToVideo() },
    { id: 'add', group: 'Edit', label: selectedLocked ? 'New clip' : 'Add current range as clip', icon: <Plus size={16} />, shortcut: ck('add-clip'), disabled: trimDisabled || !canSaveRange, run: addClip },
    { id: 'mark-in', group: 'Edit', label: 'Mark In at playhead', icon: <ChevronLeft size={16} />, shortcut: ck('mark-in'), disabled: trimDisabled, run: () => editBoundary('start', activeTime()) },
    { id: 'mark-out', group: 'Edit', label: 'Mark Out at playhead', icon: <ChevronRight size={16} />, shortcut: ck('mark-out'), disabled: trimDisabled, run: () => editBoundary('end', activeTime()) },
    { id: 'reset-range', group: 'Edit', label: 'Reset trim range', icon: <RotateCcw size={16} />, disabled: trimDisabled, run: resetRange },
    { id: 'split-playhead', group: 'Edit', label: 'Split range at playhead', detail: splitDetail, icon: <Split size={16} />, disabled: trimDisabled || !canSaveRange, run: splitAtPlayhead },
    ...[15, 30, 60, 120, 300].map(seconds => ({ id: `split-${seconds}`, group: 'Edit', label: `Split range every ${seconds < 60 ? `${seconds} seconds` : `${seconds / 60} min`}`,
      icon: <Split size={16} />, keywords: splitMode === 'add' ? 'split and add clips' : 'mark sections', disabled: trimDisabled || !canSaveRange, run: () => splitParts(splitRange(range, seconds)) })),
    { id: 'split-mode', group: 'Edit', label: splitMode === 'mark' ? 'Splits add clips instead of marking' : 'Splits only mark sections', icon: <Split size={16} />, run: () => setSplitMode(mode => mode === 'mark' ? 'add' : 'mark') },
    { id: 'delete-range', group: 'Edit', label: 'Delete range from the video (ripple)', icon: <ScissorsLineDashed size={16} />, keywords: 'trim remove cut', disabled: !canTrim, run: trimSection },
    { id: 'add-marker', group: 'Markers', label: 'Add a marker at the playhead', icon: <Flag size={16} />, shortcut: ck('add-marker'), keywords: 'flag bookmark chapter mark', disabled: noVideo, run: () => addMarkAt(activeTime()) },
    { id: 'next-marker', group: 'Markers', label: 'Go to the next marker', icon: <ChevronRight size={16} />, disabled: noVideo || !marks.length, run: () => stepMarkFrom(false) },
    { id: 'prev-marker', group: 'Markers', label: 'Go to the previous marker', icon: <ChevronLeft size={16} />, disabled: noVideo || !marks.length, run: () => stepMarkFrom(true) },
    { id: 'clear-markers', group: 'Markers', label: 'Remove all markers', icon: <Trash2 size={16} />, disabled: noVideo || !marks.length, run: clearAllMarks },
    { id: 'undo', group: 'Edit', label: 'Undo', icon: <Undo2 size={16} />, shortcut: 'Ctrl Z', disabled: !canUndo, run: undoEdit },
    { id: 'redo', group: 'Edit', label: 'Redo', icon: <Redo2 size={16} />, shortcut: 'Ctrl Shift Z', disabled: !canRedo, run: redoEdit },
    { id: 'zoom-in', group: 'Timeline', label: 'Zoom in', icon: <ZoomIn size={16} />, shortcut: ck('zoom-in'), disabled: noVideo, run: () => zoomTimelineTo(timelineZoom * 2) },
    { id: 'zoom-out', group: 'Timeline', label: 'Zoom out', icon: <ZoomOut size={16} />, shortcut: ck('zoom-out'), disabled: noVideo, run: () => zoomTimelineTo(timelineZoom / 2) },
    { id: 'zoom-fit', group: 'Timeline', label: 'Fit entire timeline', icon: <Minus size={16} />, shortcut: ck('zoom-fit'), disabled: noVideo, run: () => zoomTimelineTo(1) },
    { id: 'reset-timeline', group: 'Timeline', label: 'Reset timeline', detail: 'Rewind, fit the whole video, and reset In and Out', icon: <RotateCcw size={16} />, disabled, run: resetTimeline },
    ...(sections.length ? [
      { id: 'next-section', group: 'Timeline', label: 'Review next marked section', icon: <ChevronRight size={16} />, run: () => reviewSection(sections, reviewIndex === null ? 0 : Math.min(sections.length - 1, reviewIndex + 1)) },
      { id: 'clear-sections', group: 'Timeline', label: 'Clear section marks', icon: <X size={16} />, run: () => { setSections([]); setReviewIndex(null) } },
    ] : []),
    { id: 'auto-title', group: 'Clips', label: autoTitles ? 'Turn off automatic clip titles' : 'Name new clips automatically with AI', icon: <Sparkles size={16} />, keywords: 'auto title', disabled: busy, run: () => void toggleAutoTitles() },
    { id: 'tighten-all', group: 'Clips', label: 'Remove pauses and ums from all clips', detail: TIGHTEN_OUTCOME, icon: <WandSparkles size={16} />, keywords: 'silence filler tighten dead air um uh', disabled: busy || !clips.length, run: () => tightenClips(clips) },
    ...(selectedClip ? [
      { id: 'tighten', group: 'Clips', label: 'Remove pauses and ums from selected clip', detail: TIGHTEN_OUTCOME, icon: <WandSparkles size={16} />, keywords: 'silence filler tighten dead air um uh', disabled: busy, run: () => tightenClips([selectedClip]) },
      { id: 'retitle', group: 'Clips', label: selectedClip.title ? 'Retitle selected clip with AI' : 'Title selected clip with AI', icon: <Sparkles size={16} />, disabled: busy || captionsRunning || Boolean(titleProgress), run: () => void titleClip(selectedClip) },
      { id: 'rename', group: 'Clips', label: 'Rename selected clip', icon: <Pencil size={16} />, shortcut: 'F2', disabled: selectedLocked, run: () => setRenaming(selectedClip.id) },
      { id: 'duplicate', group: 'Clips', label: 'Duplicate selected clip', icon: <Copy size={16} />, disabled: busy, run: () => duplicateClip(selectedClip) },
      { id: 'update-range', group: 'Clips', label: 'Update selected clip from trim range', icon: <Check size={16} />, disabled: busy || !canSaveRange, run: () => updateClip(selectedClip) },
      { id: 'remove', group: 'Clips', label: 'Remove selected clip', icon: <Trash2 size={16} />, disabled: selectedLocked, run: () => removeClip(selectedClip) },
    ] : []),
    { id: 'captions', group: 'Captions', label: 'Captions — edit, regenerate, style', icon: <Subtitles size={16} />, disabled: !canOpenPanels, run: () => togglePanel('captions') },
    { id: 'transcript', group: 'Edit', label: 'Edit video from the transcript', icon: <AudioLines size={16} />, disabled: !canOpenPanels, run: () => togglePanel('transcript') },
    { id: 'caption-style-all', group: 'Captions', label: 'Apply caption style to all clips', icon: <Copy size={16} />, disabled: !captionStyle || busy || captionsRunning, run: () => { if (captionStyle) applyCaptionStyle(captionStyle) } },
    { id: 'text', group: 'Add', label: 'Design overlays', keywords: 'text image shape watermark logo', icon: <Layers size={16} />, disabled: !canOpenPanels || busy, run: () => togglePanel('design') },
    { id: 'add-text', group: 'Add', label: 'Add a text block', icon: <Plus size={16} />, disabled: !canOpenPanels || busy, run: () => { setPanel('design'); addDesign('text') } },
    { id: 'music', group: 'Add', label: 'Background music', icon: <Music2 size={16} />, disabled: !canOpenPanels, run: () => togglePanel('music') },
    { id: 'bookends', group: 'Add', label: 'Intro / outro', icon: <Clapperboard size={16} />, disabled: !canOpenPanels || busy, run: () => togglePanel('bookends') },
    { id: 'color', group: 'Output', label: 'Color — looks and custom color', keywords: 'colour filter grade correction warmth contrast saturation brightness', icon: <Palette size={16} />, disabled: !canOpenPanels, run: () => togglePanel('color') },
    { id: 'frame', group: 'Output', label: 'Frame — fill, fit and position', icon: <Crop size={16} />, disabled: !canOpenPanels, run: () => togglePanel('frame') },
    { id: 'format', group: 'Output', label: format === 'portrait' ? 'Switch to Landscape 16:9' : 'Switch to Vertical 9:16', icon: format === 'portrait' ? <Monitor size={16} /> : <Smartphone size={16} />, disabled: selectedLocked, run: () => setFormat(format === 'portrait' ? 'landscape' : 'portrait') },
    { id: 'center-speaker', group: 'Output', label: 'Center the frame on the speaker', detail: CENTER_OUTCOME, icon: <ScanFace size={16} />, keywords: 'face reframe crop vertical track', disabled: !canPosition || findingSpeaker, run: () => void centerOnSpeaker() },
    { id: 'framing', group: 'Output', label: framing === 'fill' ? 'Fit the whole picture' : 'Fill the frame', icon: <Crop size={16} />, disabled: selectedLocked, run: () => setFraming(framing === 'fill' ? 'fit' : 'fill') },
    { id: 'center', group: 'Output', label: 'Center picture in frame', icon: <Move size={16} />, disabled: !canPosition, run: () => setFramePosition(CENTER) },
    { id: 'export', group: 'Output', label: 'Export clips…', icon: <ArrowDownToLine size={16} />, shortcut: ck('export'), disabled: noVideo, run: openExport },
    { id: 'edit-selected', group: 'Project', label: 'Open selected clip in Edits', icon: <Layers size={16} />, disabled: noVideo || !selectedClip || busy, run: () => { if (selectedClip) void openInEdits(selectedClip) } },
    { id: 'export-selected', group: 'Output', label: 'Export only the selected clip', icon: <ArrowDownToLine size={16} />, disabled: noVideo || !selectedClip || busy, run: () => { if (selectedClip) exportOnly(selectedClip) } },
    { id: 'cancel-export', group: 'Output', label: 'Cancel export', icon: <X size={16} />, disabled: !busy || cancelingExport, run: cancelExport },
    { id: 'export-folder', group: 'Output', label: 'Open export folder', icon: <FolderOpen size={16} />, disabled: !summary?.saved, run: () => void invoke('open_export_folder').catch(error => setNotice(message(error))) },
    { id: 'choose-folder', group: 'Output', label: 'Change export folder…', icon: <FolderOpen size={16} />, run: () => void chooseExportFolder() },
    ...(TABS.includes('record') ? [
      { id: 'record', group: 'Record', label: 'Record cameras or your screen', icon: <Video size={16} />, keywords: 'webcam podcast screen capture microphone studio', run: showRecord },
      { id: 'rename-recording', group: 'Record', label: 'Rename recording…', icon: <Pencil size={16} />, keywords: 'file name take', disabled: appTab !== 'record' || recordingNow, run: () => setRecordRename(count => count + 1) },
    ] : []),
    { id: 'settings', group: 'App', label: 'Settings', icon: <SettingsIcon size={16} />, keywords: 'preferences models updates', run: () => setSettingsOpen(true) },
    { id: 'shortcuts', group: 'App', label: 'Keyboard shortcuts', icon: <Keyboard size={16} />, run: () => setShortcuts(true) },
    { id: 'updates', group: 'App', label: 'Check for updates', icon: <RotateCcw size={16} />, run: () => void updates.checkForUpdates(true) },    ...editCommands,
  ]
  return { commands }
}
