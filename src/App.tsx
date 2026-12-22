import { Choice } from './ui/controls'
import { editFromShort, prepareHandoff, resolveExtras, type HandoffFile } from './edit-handoff'
import { Fragment, memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { Channel, convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { confirm, open, save } from '@tauri-apps/plugin-dialog'
import {
  ArrowDownToLine, AudioLines, Check, ChevronLeft, ChevronRight, Clapperboard, Copy, Crop, Ellipsis, FastForward, Film, FolderOpen,
  Flag, Gauge, Keyboard, Layers, LoaderCircle, Minus, Monitor, Move, Music2, Pause, Pencil, Play, Plus, Redo2, Rewind, RotateCcw,
  Scissors, ScissorsLineDashed, ScanFace, Search, Settings as SettingsIcon, SlidersHorizontal, Smartphone, Sparkles, Split, Square, Subtitles, Trash2,
  Undo2, Volume2, VolumeX, WandSparkles, X, ZoomIn, ZoomOut, FolderPlus, Video,
  BookOpen, Flame, Heart, Laugh, Lightbulb, ListChecks, Quote, Rocket, Sun, Zap,
} from 'lucide-react'
import {
  clipDuration, clipSegments, cutRange, deleteFromRanges, keptDuration, keptParts, MAX_CLIPS,
  MIN_RANGE, moveBoundary, normalizeClip, parseTime, rangesOverlap, resizeClipEdge, segmentAt, splitRange, stamp,
  trimClips, validRange, withSegments,
} from './clip'
import type { Clip, Range } from './clip'
import { joinedRanges, timelineAxis, visiblePieces } from './timeline-axis'
import { extendReadyFootage, labelRows, MAX_TIMELINE_ZOOM, panTimeline, snapTime, timelineFrames, timelineOverlaps, timelineTime, timelineWindow, ZOOM_STEPS, zoomAround, zoomTimeline } from './timeline'
import { CENTER, frameTravel, panPosition, positionOnFace } from './framing'
import type { FramePosition, Framing } from './framing'
import { cutTotal, findCuts, removeCuts, wordsIn } from './tighten'
import { groupExportStates, summarizeExport } from './export-progress'
import { exportChoice, resultIsCurrent } from './export-selection'
import type { ExportProgress, ExportState } from './export-progress'
import { ClipRow, clipColor } from './ClipRow'
import type { ClipRowActions } from './ClipRow'
import { ClipActions } from './ClipActions'
import { clipReviewStatus, keptClipIds, REVIEW_OPTIONS, reviewPosition } from './clip-review'
import type { ClipReviewStatus } from './clip-review'
import { ContextMenu } from './ContextMenu'
import type { MenuItem, MenuState } from './ContextMenu'
type MomentPick = { index: number | null; confident: boolean; strength: number }
import { Settings } from './Settings'
import type { Section } from './Settings'
import { AgentSetup } from './AgentSetup'
import { PercentInput } from './PercentInput'
import { AGENT_CANCELED, AGENT_SIGNED_OUT, AgentFormatError, agentMessage, agentMeta, buildAgentPrompt, buildTitlePrompt, parseAgentClips, parseAgentDescription, parseAgentTitle, pickBest, windowCues, AGENT_CHUNK_SECONDS } from './agents'
import { UpdatePrompt } from './UpdatePrompt'
import { useAppUpdate } from './useAppUpdate'
import { exportFileName, readEditorGuidance, readPreferences, RECENT_COMMAND_LIMIT, writeEditorGuidance, writePreferences } from './preferences'
import type { AgentId, EditorStep, Format, Preferences, Quality } from './preferences'
import { CENTER_OUTCOME, EDITOR_HINTS, editorStep, splitOutcome, TIGHTEN_OUTCOME } from './editor-guidance'
import { CaptionEditor, CaptionStylePanel, progressLabel } from './CaptionEditor'
import { CaptionPreview } from './CaptionPreview'
import { prepareCaptionOverlay, prepareDesignOverlay } from './caption-export'
import { DesignMenu } from './DesignMenu'
import type { DesignEntry, ProjectLayerEntry } from './DesignMenu'
import { DesignPreview, useDesignImages } from './DesignPreview'
import { importDesignImage } from './design-assets'
import { copyDesignText, createDesignLayer, DESIGN_MAX_LAYERS, designLayersFor, designVisible, normalizeDesignLayers, reorderDesignLayer } from './design-layers'
import type { DesignImage, DesignLayer } from './design-layers'
import type { TextOverlay } from './text-overlay'
import type { CaptionModel, CaptionProgress } from './CaptionEditor'
import { captionCut, captionSlice, captionsForKept, clipsNeedingCaptions, DEFAULT_CAPTION_STYLE, offsetCaption, restyleCaptionedClip } from './captions'
import type { CaptionCue, CaptionStyle, CaptionTrack } from './captions'
import { DEFAULT_MOMENT_QUERY, missingTranscriptRanges, MOMENT_BATCH_SECONDS, MOMENT_PRESETS, momentCandidates, momentLimit, momentRequest, momentStatusText, momentWindow, momentWorthy } from './moments'
import type { Moment, MomentSearchStatus } from './moments'
import { MusicMenu } from './MusicMenu'
import { Waveform } from './Waveform'
import { SoundLane } from './SoundLane'
import { WordsLane } from './WordsLane'
import { TranscriptEditor } from './TranscriptEditor'
import { prepareClipExport } from './clip-export'
import { CommandPalette } from './CommandPalette'
import { ACTIONS, keysLabel, unavailable } from './edit-actions'
import { useEditHost } from './edit-bridge'
import type { PaletteCommand } from './CommandPalette'
import { ActivityPanel, EDITOR_ACTIVITY_ID } from './ActivityPanel'
import { ProjectsHome } from './ProjectsHome'
import { FolderProject } from './FolderProject'
import type { FolderTarget } from './FolderProject'
import { readLibraries } from './library'
import type { LibraryVideo } from './library'
import { shotsToClips } from './folder-shots'
import { ProjectTitle } from './ProjectTitle'
import { EditsView } from './EditsView'
import type { EditAsk, EditRequest } from './EditsView'
import type { EditMeta } from './edit-doc'
import { RecordView } from './recording/RecordView'
import { StudioVoice, type VoiceSource } from './recording/StudioVoice'
import { momentClips } from './recording/studio'
import { canRecord, TAB_LABELS, workspaceTabs, type AppTab } from './workspace'

import { useCapture } from './recording/capabilities'
import { cleanProjectName, isProjectId, nameFromVideo, newProjectId, readProjects, removeProject, uniqueName, upsertProject, writeProjects } from './projects'
import type { ProjectMeta } from './projects'
import { parseDraft } from './clip-draft'
import { addMark, markNear, removeMark, stepMark, updateMark } from './shared/marks'
import type { Mark } from './shared/marks'
import { MarkerFlags } from './MarkerFlags'
import type { Draft, VideoInfo } from './clip-draft'
import type { ActivityJob } from './ActivityPanel'
import { ExportDialog } from './ExportDialog'
import { usePublisher } from './usePublisher'
import { defaultPublishTitle, episodeLink } from './publish'
import type { ExportItem } from './ExportDialog'
import { activeLook, applyLook, CAPTION_LOOKS } from './caption-looks'
import { useShortcuts } from './shortcuts'
import { CLIP_ACTIONS, clipKeyLabel, clipKeyOf } from './clip-actions'
import { parseSubtitles, toAss, toSrt, toVtt } from './subtitles'
import { captionFileName, exportedCues, placeCues } from './clip-subtitles'
import { EditGuides } from './EditGuides'
import { CLIP_SPEEDS, clipRate, outputSeconds, rateLabel, scaleCaptions, withRate } from './clip-speed'
import { GUIDES, GUIDE_LABELS, type Guide } from './edit-guides'
import { actionForKey, needsFreeTyping } from './shared/keys'
import type { ImportedTrack } from './MusicMenu'
import { DEFAULT_MUSIC_VOLUME, effectiveMusic, kainoKey, musicGain, musicPosition, musicTrackKey, mixStorageKey } from './music'
import type { KainoCollection, Music, MusicTrack } from './music'
import { BookendsMenu } from './BookendsMenu'
import { effectiveBookends } from './bookends'
import { footageOf } from './duplicates'
import { useSequenceCompositor } from './sequence-compositor'
import { activeTime, playbackClock, selectTimelineTime, useEditor, usePlaybackTime } from './editor-store'
import { isPlaybackShortcut, isTextEditing } from './playback-shortcut'
import type { Bookend, Bookends } from './bookends'

type LinkProgress = { received: number; total: number | null; preview?: string; duration?: number }
type Panel = 'videos' | 'captions' | 'transcript' | 'design' | 'music' | 'bookends' | 'frame' | null
type ExportSettings = { format: Format; framing: Framing; position: FramePosition; quality: Quality }
const DRAFT_KEY = 'minividcut.draft'
const AUTO_TITLES_KEY = 'minividcut.auto-titles'
const TITLE_DOWNLOAD_KEY = 'minividcut.title-download-allowed'
const EXPORT_FOLDER_KEY = 'minividcut.export-folder'

function readDraft(): Draft | null {
  try { return parseDraft(localStorage.getItem(DRAFT_KEY)) } catch { return null }
}

/** Records a project in the saved list, keeping its name if it already has one. */
function touchProject(fields: Pick<ProjectMeta, 'id' | 'sourceName' | 'sourcePath' | 'duration' | 'clips'>) {
  const list = readProjects(localStorage)
  const previous = list.find(project => project.id === fields.id)
  const now = Date.now()
  const name = previous?.name ?? uniqueName(nameFromVideo(fields.sourceName), list.map(project => project.name))
  const meta = { ...fields, name, createdAt: previous?.createdAt ?? now, updatedAt: now }
  writeProjects(localStorage, upsertProject(list, meta))
  return meta
}

const draftProject = (draft: Draft, id: string) => ({
  id, sourceName: draft.source.name, sourcePath: draft.source.path, duration: draft.source.duration, clips: draft.clips.length,
})

/**
 * The work in progress when the app opened. Drafts saved before projects existed
 * become the first project, so nobody loses what they were doing.
 */
function startupWork(): { draft: Draft | null; projects: ProjectMeta[] } {
  const draft = readDraft()
  if (!draft) return { draft: null, projects: readProjects(localStorage) }
  const id = isProjectId(draft.projectId) ? draft.projectId : newProjectId()
  const saved = { ...draft, projectId: id }
  if (!readProjects(localStorage).some(project => project.id === id)) touchProject(draftProject(saved, id))
  return { draft: saved, projects: readProjects(localStorage) }
}

const saveProjectFile = (draft: Draft) => isTauri() && isProjectId(draft.projectId)
  ? invoke('project_save', { id: draft.projectId, json: JSON.stringify(draft) }).then(() => true, () => false)
  : Promise.resolve(false)

type ExportBatch = {
  ranges: readonly Clip[]; states: ExportState[]; weights: Range[]; running: boolean; options: ExportSettings
}

const EXTENSIONS = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mts', 'm2ts', 'wmv', 'mpg', 'mpeg', 'ts', '3gp']
const FORMATS = {
  landscape: { ratio: '16:9', aspect: 16 / 9, size: '1920 × 1080', label: 'Landscape', icon: Monitor },
  portrait: { ratio: '9:16', aspect: 9 / 16, size: '1080 × 1920', label: 'Portrait', icon: Smartphone },
}
const musicTrackName = (track: MusicTrack) => track.kind === 'library' ? track.id : track.name
const PRESET_ICONS: Record<string, ReactNode> = {
  takeaways: <Lightbulb size={14} />, trending: <Flame size={14} />, motivational: <Rocket size={14} />,
  inspiring: <Sun size={14} />, funny: <Laugh size={14} />, story: <BookOpen size={14} />, tips: <ListChecks size={14} />,
  facts: <Zap size={14} />, emotional: <Heart size={14} />, quotes: <Quote size={14} />,
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

function Key({ children }: { children: ReactNode }) {
  return <kbd>{children}</kbd>
}

function ClockDisplay({ duration, toView }: { duration: number; toView: (time: number) => number }) {
  const time = usePlaybackTime()
  const sequenceTime = useEditor(state => state.sequenceTime)
  const sequenceDuration = useEditor(state => state.sequenceDuration)
  const sequenceActive = useEditor(state => state.sequenceActive)
  return <span className="clock"><strong>{stamp(sequenceActive ? sequenceTime : toView(time), true)}</strong><span>/ {stamp(sequenceActive ? sequenceDuration : duration)}</span></span>
}

function TimelinePlayhead({ pct, inView, onDrag, onMove }: {
  pct: (value: number) => number; inView: (value: number) => boolean
  onDrag: (event: ReactPointerEvent) => void; onMove: (event: ReactPointerEvent) => void
}) {
  // Follow the composited preview in source time so the playhead tracks the
  // picture instead of freezing at the last scrub position.
  const time = useEditor(selectTimelineTime)
  if (!inView(time)) return null
  return <div className="playhead" style={{ left: `${pct(time)}%` }}>
    <span className="playhead-grip" title="Drag to seek" aria-hidden="true"
      onPointerDown={onDrag} onPointerMove={onMove} />
  </div>
}

function AccessibleScrubber({ duration, seek, toView }: { duration: number; seek: (time: number) => void; toView: (time: number) => number }) {
  const time = toView(useEditor(selectTimelineTime))
  return <input className="accessible-scrubber" aria-label="Playhead time" type="range"
    min={0} max={duration} step="any" value={time} onChange={event => seek(Number(event.target.value))} />
}

function TimeField({ label, value, onChange, onMark, disabled }: {
  label: string; value: number; onChange: (time: number) => boolean; onMark: () => void; disabled: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <div className="time-field">
      <span>{label}</span>
      <div className="time-input">
        <input aria-label={label + ' time'} disabled={disabled} spellCheck={false}
          value={draft ?? stamp(value, true)}
          onChange={event => setDraft(event.target.value)}
          onBlur={() => {
            if (draft !== null) onChange(parseTime(draft))
            setDraft(null)
          }}
          onKeyDown={event => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') setDraft(null)
          }}
        />
        <button type="button" title={`Set ${label.toLowerCase()} at playhead`} aria-label={`Set ${label.toLowerCase()} at playhead`}
          className="mark-button" onClick={onMark} disabled={disabled}>{label === 'In' ? '[' : ']'}</button>
      </div>
    </div>
  )
}

export function App() {
  const capture = useCapture()
  const TABS = workspaceTabs(capture)
  const recordable = canRecord(capture)
  const updates = useAppUpdate()
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Clips cuts short videos out of long ones; Edits is the multi-track editor. Both stay mounted so neither loses its place.
  const [appTab, setAppTab] = useState<AppTab>('projects')
  // Record starts on its first visit, then keeps running behind the other tabs.
  const [recordOpened, setRecordOpened] = useState(false)
  const [recordingNow, setRecordingNow] = useState(false)
  const [recordRename, setRecordRename] = useState(0)
  useEffect(() => { if (appTab === 'record') setRecordOpened(true) }, [appTab])
  const showRecord = useCallback(() => { setAppTab('record'); setSettingsOpen(false) }, [])
  // The Edits tab keeps its own list and documents; the home screen asks it to start, open or delete one.
  const [edits, setEdits] = useState<EditMeta[]>([])
  const [editRequest, setEditRequest] = useState<EditRequest | null>(null)
  const editToken = useRef(0)
  const askEdits = useCallback((ask: EditAsk, show = true) => {
    editToken.current += 1
    setEditRequest({ ...ask, token: editToken.current })
    if (show) { setAppTab('edits'); setSettingsOpen(false) }
  }, [])
  // Where the Edits tab puts its title in the top bar, so the title sits in the same place on every tab.
  const [titleHost, setTitleHost] = useState<HTMLElement | null>(null)
  /** Where the Edits view hangs the edit's name, in the middle of the bar, and its Export, after the gear. */
  const [crumbHost, setCrumbHost] = useState<HTMLElement | null>(null)
  const [actionHost, setActionHost] = useState<HTMLElement | null>(null)
  const [settingsSection, setSettingsSection] = useState<Section | undefined>()
  /** The assistant whose sign-in stopped working during the last search. */
  const [agentIssue, setAgentIssue] = useState<AgentId | null>(null)
  const openAiSettings = () => { setSettingsSection('ai'); setSettingsOpen(true) }
  const [startup] = useState(startupWork)
  const [recovery, setRecovery] = useState(startup.draft)
  const [projects, setProjects] = useState(startup.projects)
  const [renameSignal, setRenameSignal] = useState(0)
  const [projectName, setProjectName] = useState('')
  const [folderTarget, setFolderTarget] = useState<FolderTarget | null>(null)
  const [folderCount, setFolderCount] = useState(0)
  const [folderResults, setFolderResults] = useState<HTMLDivElement | null>(null)
  const [wholeFolder, setWholeFolder] = useState(true)
  const [folderSearch, setFolderSearch] = useState<{ request: string; limit: number; total: number } | null>(null)
  const multipleVideos = Boolean(folderTarget) && folderCount > 1
  const searchFolder = multipleVideos && wholeFolder
  const [folderDock, setFolderDock] = useState<HTMLDivElement | null>(null)
  const [folders, setFolders] = useState(() => readLibraries(localStorage))
  useEffect(() => {
    if (!folderTarget) {
      setFolderCount(0)
      setWholeFolder(true)
      setFolderSearch(null)
    }
  }, [folderTarget])
  const activeProjectId = useRef<string | null>(null)
  const refreshProjects = useCallback(() => setProjects(readProjects(localStorage)), [])
  // The saved copy of last session's work may be older than the editor's own draft.
  useEffect(() => { if (startup.draft) void saveProjectFile(startup.draft) }, [startup])
  // Videos imported from links are kept only for the saved draft. Folders newer than an hour are left alone.
  useEffect(() => {
    if (isTauri()) {
      const keep = [...readProjects(localStorage).map(project => project.sourcePath), readDraft()?.source.path].filter(Boolean)
      void invoke('prune_link_videos', { keep }).catch(() => {})
    }
  }, [])
  const [cancelingExport, setCancelingExport] = useState(false)
  const [preparingExportArtwork, setPreparingExportArtwork] = useState(false)
  const cancelRequested = useRef(false)
  const exportReady = useRef<string | null>(null)
  /** For canceling single clips: which clip each exported file belongs to, and the clips' ids. */
  const exportOwners = useRef<number[]>([])
  const exportClipIds = useRef<number[]>([])
  /** Files to stop as soon as the export has started, when asked for before it was ready. */
  const pendingFileCancels = useRef<number[]>([])
  const [source, setSource] = useState<VideoInfo | null>(null)
  const [voiceSource, setVoiceSource] = useState<VoiceSource | null>(null)
  const [previewPath, setPreviewPath] = useState('')
  const [preview, setPreview] = useState<'direct' | 'preparing' | 'proxy' | 'unavailable'>('direct')
  const [frames, setFrames] = useState<Record<string, string>>({})
  const framesRef = useRef(frames)
  framesRef.current = frames
  const framesInFlight = useRef(new Set<string>())
  const timelineScroll = useRef<HTMLDivElement>(null)
  // The scrollLeft we last wrote ourselves, so the scroll event it causes isn't mistaken for the user dragging the bar.
  const scrollEcho = useRef<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [linkProgress, setLinkProgress] = useState<LinkProgress | null>(null)
  const [pendingLinkSource, setPendingLinkSource] = useState<{ path: string; first: string } | null>(null)
  const [swappingLinkSource, setSwappingLinkSource] = useState(false)
  const linkSource = useRef<{ first: string; current: string } | null>(null)
  const linkImportActive = useRef(false)
  const [cancelingLink, setCancelingLink] = useState(false)
  const [savingLinkedVideo, setSavingLinkedVideo] = useState(false)
  const resumeAfterSourceSwap = useRef(false)
  const [dragging, setDragging] = useState(false)
  const [range, setRange] = useState<Range>({ start: 0, end: 0 })
  const [clips, setClips] = useState<Clip[]>([])
  const [reviewClipId, setReviewClipId] = useState<number | null>(null)
  const [clipReviewOpen, setClipReviewOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [timelineZoom, setTimelineZoom] = useState(1)
  const [timelineStart, setTimelineStart] = useState(0)
  const timelinePanned = useRef(false)
  const timelineDrag = useRef<{ x: number; start: number; width: number; moved: boolean } | null>(null)
  const [grabbingTimeline, setGrabbingTimeline] = useState(false)
  const timelineBody = useRef<HTMLDivElement>(null)
  const wheelView = useRef({ duration: 0, zoom: 1, start: 0, span: 0 })
  const wheelZoomAccum = useRef(0)
  const [playing, setPlaying] = useState(false)
  const sequencePlaying = useEditor(state => state.sequencePlaying)
  const [muted, setMuted] = useState(false)
  const [previewVolume, setPreviewVolume] = useState(100)
  const [projectMusic, setProjectMusic] = useState<Music | null>(null)
  const [musicCacheRevision, setMusicCacheRevision] = useState(0)
  const [importedTracks, setImportedTracks] = useState<ImportedTrack[]>([])
  const [projectBookends, setProjectBookends] = useState<Bookends>({})
  const musicPlayer = useRef<HTMLAudioElement>(null)
  const setMusicPlayer = useCallback((audio: HTMLAudioElement | null) => {
    if (musicPlayer.current !== audio) musicPlayer.current?.pause()
    musicPlayer.current = audio
  }, [])
  const musicPaths = useRef(new Map<string, string>())
  const importMusicRef = useRef<(path: string, scope: 'project' | 'clip') => Promise<void>>(async () => {})
  const [previewMusic, setPreviewMusic] = useState<{ key: string; path: string } | null>(null)
  const [preferences, setPreferencesState] = useState(() => readPreferences(localStorage))
  const SHORTCUTS = useShortcuts(preferences.clipKeys)
  /** The keys an action answers to now, for menus and the palette. */
  const ck = (id: string) => clipKeyLabel(id, preferences.clipKeys) || undefined
  const [guidance, setGuidance] = useState(() => readEditorGuidance(localStorage))
  const seenHints = useRef(new Set(guidance.seenEditorHints))
  const [visibleHint, setVisibleHint] = useState<EditorStep | null>(null)
  useEffect(() => { writeEditorGuidance(localStorage, guidance) }, [guidance])
  const rememberCommand = (id: string) => setGuidance(current => ({
    ...current,
    recentCommandIds: [id, ...current.recentCommandIds.filter(recent => recent !== id)].slice(0, RECENT_COMMAND_LIMIT),
  }))
  const setPreferences = useCallback((next: Preferences) => {
    setPreferencesState(next)
    writePreferences(localStorage, next)
  }, [])
  const [draftFormat, setFormat] = useState<Format>(preferences.defaultFormat)
  const [draftQuality, setQuality] = useState<Quality>(preferences.defaultQuality)
  const [draftFraming, setFraming] = useState<Framing>('fill')
  const [positions, setPositions] = useState({ landscape: CENTER, portrait: CENTER })
  const [previewAspect, setPreviewAspect] = useState(0)
  const [speakerProgress, setSpeakerProgress] = useState<{ percent: number; canceling: boolean } | null>(null)
  const findingSpeaker = speakerProgress !== null
  const speakerJob = useRef<{ id: string; ready: boolean; canceled: boolean } | null>(null)
  const [panning, setPanning] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [exportChecked, setExportChecked] = useState<Set<number> | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [editStatus, setEditStatus] = useState('')
  const sendSpeakerCancellation = useCallback((jobId: string) => {
    void invoke('cancel_speaker_search', { jobId }).catch(error => setNotice(message(error)))
  }, [])
  const cancelSpeakerSearch = useCallback(() => {
    const job = speakerJob.current
    if (!job || job.canceled) return
    job.canceled = true
    setSpeakerProgress(current => current && { ...current, canceling: true })
    if (job.ready) sendSpeakerCancellation(job.id)
  }, [sendSpeakerCancellation])
  const [autoTitles, setAutoTitles] = useState(() => localStorage.getItem(AUTO_TITLES_KEY) === 'on')
  const [titleProgress, setTitleProgress] = useState('')
  const [titleError, setTitleError] = useState('')
  const [requestedTitle, setRequestedTitle] = useState<{ id: number; sourceRevision: number } | null>(null)
  const [maximized, setMaximized] = useState(false)
  const titleJob = useRef(false)
  const titledClips = useRef(new Set<string>())
  /** Clips whose description was already asked for, so an answer without one is not asked for again. */
  const describedClips = useRef(new Set<string>())
  const [exportBatch, setExportBatch] = useState<ExportBatch | null>(null)
  // Uploads exported clips to YouTube while later clips are still encoding.
  const publisher = usePublisher({ active: exportOpen, preferences, onPreferences: setPreferences })
  const interruptedUploads = publisher.interrupted?.count ?? 0
  useEffect(() => {
    if (interruptedUploads > 0) setNotice(`${interruptedUploads} upload${interruptedUploads === 1 ? '' : 's'} from last time didn’t finish. Open Export to resume ${interruptedUploads === 1 ? 'it' : 'them'}.`)
  }, [interruptedUploads])
  // Speech recognition follows the same "Use my graphics card" setting.
  useEffect(() => {
    void invoke('set_speech_gpu', { enabled: preferences.aiUseGpu }).catch(() => {})
  }, [preferences.aiUseGpu])
  const [exportFolder, setExportFolder] = useState(() => localStorage.getItem(EXPORT_FOLDER_KEY) ?? '')
  const [shortcuts, setShortcuts] = useState(false)
  const [splitMode, setSplitMode] = useState<'mark' | 'add'>('mark')
  const [sections, setSections] = useState<Range[]>([])
  const [keptRanges, setKeptRanges] = useState<Range[]>([])
  const [momentsOpen, setMomentsOpen] = useState(false)
  // The Captions panel has two tabs: the words themselves, and how they look.
  const [captionTab, setCaptionTab] = useState<'captions' | 'style'>('captions')
  // The tools column always shows one panel, chosen from the left rail.
  // The clips list lives in its own column on the right.
  const [panel, setPanelState] = useState<Exclude<Panel, null>>('captions')
  const setPanel = useCallback((next: Panel | ((current: Panel) => Panel)) =>
    setPanelState(current => (typeof next === 'function' ? next(current) : next) ?? 'captions'), [])
  const [momentPicks, setMomentPicks] = useState<Set<string>>(new Set())
  const [momentLength, setMomentLength] = useState(30)
  const [momentCount, setMomentCount] = useState(5)
  const [momentQuery, setMomentQuery] = useState('')
  const [contextMenu, setContextMenu] = useState<MenuState>(null)
  const closeContextMenu = useCallback(() => setContextMenu(null), [])
  const [transcriptRevision, setTranscriptRevision] = useState(0)
  const [listening, setListening] = useState<number | null>(null)
  const [listeningCanceling, setListeningCanceling] = useState(false)
  const [sourceHasNoAudio, setSourceHasNoAudio] = useState(false)
  const askInput = useRef<HTMLInputElement>(null)
  const [findTab, setFindTab] = useState<'find' | 'time'>('find')
  // Quick searches live in a menu opened from the search box (or by typing /).
  const [presetMenu, setPresetMenu] = useState(false)
  const [presetFilter, setPresetFilter] = useState('')
  const presetMatches = useMemo(() => MOMENT_PRESETS.filter(preset =>
    !presetFilter || `${preset.label} ${preset.request}`.toLowerCase().includes(presetFilter)), [presetFilter])
  const choosePreset = (preset: (typeof MOMENT_PRESETS)[number]) => {
    const input = askInput.current
    if (input) {
      input.value = preset.request
      input.focus()
      input.setSelectionRange(preset.request.length, preset.request.length)
    }
    setPresetMenu(false)
    setPresetFilter('')
  }
  useEffect(() => {
    if (!presetMenu) return
    const close = (event: PointerEvent) => {
      if (!(event.target as Element | null)?.closest?.('.find-ask-wrap')) setPresetMenu(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [presetMenu])
  useEffect(() => { if (momentsOpen) askInput.current?.focus() }, [momentsOpen])
  const [moments, setMoments] = useState<Moment[]>([])
  const [momentStatus, setMomentStatus] = useState<MomentSearchStatus>('')
  const [momentRunning, setMomentRunning] = useState(false)
  const [momentProgress, setMomentProgress] = useState<number | null>(null)
  const [momentStopping, setMomentStopping] = useState(false)
  const momentJob = useRef<{ canceled: boolean; transcribing: boolean; agent: boolean; stop: () => void } | null>(null)
  const momentCache = useRef<{
    revision: number
    batches: { range: Range; cues: CaptionCue[] }[]
    matches: Map<string, MomentPick>
  }>({ revision: 0, batches: [], matches: new Map() })
  const playingMoment = useRef<Moment | null>(null)
  const [reviewIndex, setReviewIndex] = useState<number | null>(null)
  const [renaming, setRenaming] = useState<number | null>(null)
  const [clipActions, setClipActions] = useState<number | null>(null)
  const closeClipActions = useCallback(() => setClipActions(null), [])
  const [toolbarMenu, setToolbarMenu] = useState<'clips' | 'timeline' | null>(null)
  const closeToolbarMenu = useCallback(() => setToolbarMenu(null), [])
  const [clipPreview, setClipPreview] = useState<{ id: number; remaining: number[] } | null>(null)
  const renameClick = useRef<number | null>(null)
  const [clipFrames, setClipFrames] = useState<Record<number, string>>({})
  useEffect(() => {
    if (folderCount === 1 && !loading) {
      setPanel(current => current === 'videos' ? 'captions' : current)
    }
  }, [folderCount, loading, setPanel])

  const captionsOpen = panel === 'captions'
  const setCaptionsOpen = (open: boolean) => setPanel(current => open ? 'captions' : current === 'captions' ? null : current)
  const [captionModel, setCaptionModel] = useState<CaptionModel | null>(null)
  const [captionProgress, setCaptionProgress] = useState<CaptionProgress | null>(null)
  const [captionStatus, setCaptionStatus] = useState<{ key: string; text: string } | null>(null)
  const [draftCaptions, setDraftCaptions] = useState<Record<string, CaptionTrack | undefined>>({})
  const [draftDesign, setDraftDesign] = useState<DesignLayer[]>([])
  const [sharedDesign, setSharedDesign] = useState<DesignLayer[]>([])
  const [marks, setMarks] = useState<Mark[]>([])
  // Picture guides on the preview (safe area, short-video app zones, thirds, centre). A view setting, never saved in a project.
  const [guide, setGuideState] = useState<Guide>(() => {
    try { const saved = localStorage.getItem('minividcut.clip-guide'); return GUIDES.find(item => item === saved) ?? 'off' } catch { return 'off' }
  })
  const setGuide = (next: Guide) => {
    setGuideState(next)
    try { localStorage.setItem('minividcut.clip-guide', next) } catch { /* the guide still shows for this session */ }
  }
  const [sharedAddTarget, setSharedAddTarget] = useState<string | null>(null)
  const [selectedDesignId, setSelectedDesignId] = useState<string | null>(null)
  const sharedCaptionStyle = useRef<CaptionStyle | null>(null)
  const captionJob = useRef<{ keys: Set<string>; cancelled: boolean } | null>(null)
  const listenJob = useRef<{ canceled: boolean } | null>(null)
  // The speech engine transcribes one range at a time. Captions, titles,
  // Find clips and the timeline transcript share it through this queue, one
  // short request each, so they take turns instead of refusing to start.
  const speechQueue = useRef<Promise<unknown>>(Promise.resolve())
  const speechOwner = useRef<string | null>(null)
  const withSpeech = useCallback(<T,>(owner: string, run: () => Promise<T>): Promise<T> => {
    const turn = speechQueue.current.then(async () => {
      speechOwner.current = owner
      try { return await run() } finally { speechOwner.current = null }
    })
    speechQueue.current = turn.catch(() => {})
    return turn
  }, [])
  const cancelSpeech = (owner: string) => {
    if (speechOwner.current === owner) void invoke('cancel_captions').catch(() => {})
  }
  const frameCache = useRef(new Map<number, string>())
  const video = useRef<HTMLVideoElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const trimDrag = useRef<{ range: Range; offset: number } | null>(null)
  const clipEdgeDrag = useRef<{ clip: Clip; side: 'start' | 'end'; axisPointer: number; value: number; recorded: boolean } | null>(null)
  const playheadOffset = useRef(0)
  const frameDrag = useRef<{ x: number; y: number; travel: FramePosition; position: FramePosition } | null>(null)
  const playUntil = useRef<number | null>(null)
  const ignoreTimeUpdateUntil = useRef(0)
  const sourceRequest = useRef(0)
  const importLock = useRef(false)
  const nextId = useRef(1)
  const fileDialog = useRef(false)
  const exportLock = useRef(false)
  const [handoff, setHandoff] = useState<{ name: string; jobId: string; percent?: number; stopping?: boolean } | null>(null)
  const exportRequest = useRef(0)
  const duration = source?.duration ?? 0
  const sourceSpan = source?.partial ? Math.max(duration, linkProgress?.duration ?? 0) : duration
  const hasSource = Boolean(source)
  const busy = exportBatch?.running ?? false
  const batchIndices = new Map(exportBatch?.ranges.map((clip, index) => [clip.id, index]))
  const clipLocked = (id: number) => busy && batchIndices.has(id)
  const selectedLocked = selectedId !== null && clipLocked(selectedId)
  const lockedOptions = selectedLocked ? exportBatch?.options : undefined
  const format = lockedOptions?.format ?? draftFormat
  const framing = lockedOptions?.framing ?? draftFraming
  const activeFormat = FORMATS[format]
  const position = lockedOptions?.position ?? positions[format]
  const objectPosition = `${position.x}% ${position.y}%`
  const travel = previewAspect ? frameTravel(activeFormat.aspect, 1, previewAspect, framing) : { x: 0, y: 0 }
  const positionAxis = Math.abs(travel.x) > 0.001 ? 'x' : Math.abs(travel.y) > 0.001 ? 'y' : null
  const canPosition = Boolean(positionAxis && hasSource && !loading && !selectedLocked && preview !== 'preparing' && preview !== 'unavailable')
  // Until the user chooses a view, close gaps automatically after the first cut.
  const [showGaps, setShowGaps] = useState<boolean | null>(null)
  const joined = useMemo(() => joinedRanges(clips, keptRanges, duration), [clips, keptRanges, duration])
  const canCloseGaps = !source?.partial && joined.length > 0 && keptDuration(joined) < duration - 0.000001
  const hasCuts = clips.some(clip => clipSegments(clip).length > 1 || clip.transcriptEdited)
    || (keptRanges.length > 0 && keptDuration(keptRanges) < duration - 0.000001)
  const compact = canCloseGaps && (showGaps === null ? hasCuts : !showGaps)
  // Freeze the scale during edge drags so trimming cannot move the target under the pointer.
  const [dragRanges, setDragRanges] = useState<Range[] | null>(null)
  const axis = useMemo(() => timelineAxis(compact ? dragRanges ?? joined : [], sourceSpan), [compact, dragRanges, joined, sourceSpan])
  const { toView, toSource, duration: timelineDuration } = axis
  const viewRange = { start: toView(range.start), end: toView(range.end) }
  const visibleTime = timelineWindow(timelineDuration, timelineZoom, timelineStart)
  wheelView.current = { duration: timelineDuration, zoom: timelineZoom, start: visibleTime.start, span: visibleTime.span }
  const pct = (value: number) => visibleTime.span
    ? Math.max(0, Math.min(100, 100 * (toView(value) - visibleTime.start) / visibleTime.span)) : 0
  // Markers on the source video. One that falls in footage cut out of the joined timeline stays saved and shows again if the footage returns.
  const markShown = (at: number) => !compact || joined.some(part => at >= part.start - 1e-6 && at <= part.end + 1e-6)
  const markOnScreen = (at: number) => {
    if (!markShown(at)) return false
    const view = toView(at)
    return view >= visibleTime.start - 1e-6 && view <= visibleTime.start + visibleTime.span + 1e-6
  }
  const [snapAt, setSnapAt] = useState<number | null>(null)
  useEffect(() => {
    if (snapAt === null) return
    const clear = () => setSnapAt(null)
    window.addEventListener('pointerup', clear)
    window.addEventListener('pointercancel', clear)
    return () => { window.removeEventListener('pointerup', clear); window.removeEventListener('pointercancel', clear) }
  }, [snapAt === null])
  /**
   * Pulls a dragged edge onto a nearby marker or the edge of another clip, in timeline seconds.
   * The playhead is left out: it follows the edge while dragging, so it would hold the edge in place.
   * Holding Alt switches snapping off.
   */
  const snapView = (wanted: number, skip: number | null, bypass: boolean) => {
    const width = track.current?.getBoundingClientRect().width
    if (bypass || !width) { setSnapAt(null); return wanted }
    const points = [...marks.filter(mark => markShown(mark.at)).map(mark => mark.at), ...clips.filter(clip => clip.id !== skip).flatMap(clip => [clip.start, clip.end])].map(toView)
    const snapped = snapTime(wanted, points, 7 / width * visibleTime.span)
    setSnapAt(snapped !== wanted ? snapped : null)
    return snapped
  }
  const [soundPeaks, setSoundPeaks] = useState<number[]>([])
  const sourcePath = source?.path
  useEffect(() => {
    setSoundPeaks([])
    if (!sourcePath || !duration) return
    let active = true
    const count = Math.min(4000, Math.max(1600, Math.ceil(duration * 4)))
    void invoke<number[]>('audio_peaks', { path: sourcePath, duration, count })
      .then(peaks => { if (active) setSoundPeaks(peaks) })
      .catch(() => {})
    return () => { active = false }
  }, [sourcePath, duration])
  const timelinePeaks = useMemo(() => compact && soundPeaks.length
    ? soundPeaks.map((_, i) => soundPeaks[Math.min(soundPeaks.length - 1,
      Math.floor(toSource((i + 0.5) * timelineDuration / soundPeaks.length) / duration * soundPeaks.length))])
    : soundPeaks, [compact, soundPeaks, duration, timelineDuration, toSource])
  const filmTiles = timelineFrames(timelineDuration, timelineZoom, visibleTime.start)
    .map(tile => ({ ...tile, time: toSource(tile.time) })).filter(tile => tile.time <= duration)
  const overviewTiles = timelineFrames(duration, 1, 0)
  const tileTimes = filmTiles.map(tile => tile.time).join(',')
  const overlaps = useMemo(() => timelineOverlaps(clips.flatMap(clipSegments)), [clips])
  // Overlapping clips get their own label row so a short clip inside a long one stays visible and clickable.
  const labelRowOf = useMemo(() => labelRows(clips), [clips])
  const labelRowCount = Math.max(1, ...Array.from(labelRowOf.values(), row => row + 1))
  useEffect(() => {
    // While zoomed playback pans the viewport, defer thumbnail work until the
    // user pauses instead of launching an FFmpeg batch on every time tick.
    if (!source || !tileTimes || (playing && timelineZoom > 1)) return
    const times = tileTimes.split(',').map(Number)
      .filter(time => !(String(time) in framesRef.current) && !framesInFlight.current.has(String(time)))
    if (!times.length) return
    const keys = times.map(String)
    keys.forEach(key => framesInFlight.current.add(key))
    let active = true
    const timer = window.setTimeout(() => {
      void invoke<string[]>('thumbnails', { path: source.path, duration: source.duration, times })
        .then(images => {
          if (!active) return
          const next = { ...framesRef.current }
          times.forEach((time, index) => { next[time] = images[index] ?? '' })
          const existing = Object.keys(next)
          for (const key of existing.slice(0, Math.max(0, existing.length - 240))) delete next[key]
          framesRef.current = next
          setFrames(next)
        }).catch(() => {}).finally(() => {
          keys.forEach(key => framesInFlight.current.delete(key))
        })
    }, 140)
    return () => {
      active = false
      window.clearTimeout(timer)
      keys.forEach(key => framesInFlight.current.delete(key))
    }
  }, [source, tileTimes, playing, timelineZoom])
  useEffect(() => {
    const bar = timelineScroll.current
    if (!bar || !visibleTime.maxStart) return
    const left = (bar.scrollWidth - bar.clientWidth) * visibleTime.start / visibleTime.maxStart
    if (Math.abs(bar.scrollLeft - left) > 1) {
      bar.scrollLeft = left
      scrollEcho.current = bar.scrollLeft
    }
  },[visibleTime.start, visibleTime.maxStart, timelineZoom])
  const inView = (value: number) => toView(value) >= visibleTime.start - 0.000001 && toView(value) <= visibleTime.end + 0.000001
  // Keeps the playhead on screen. While playing, the view re-centres on it just before it
  // reaches the right edge, so it never runs off the end of the visible timeline.
  const followPlayhead = useCallback((sourceTime: number, playingNow: boolean) => {
    const value = toView(sourceTime)
    if (timelinePanned.current || !Number.isFinite(value)) return
    setTimelineStart(start => {
      const visible = timelineWindow(timelineDuration, timelineZoom, start)
      const right = visible.end - (playingNow ? visible.span * 0.08 : 0)
      if (value >= visible.start - 0.000001 && value <= right + 0.000001) return start
      return zoomTimeline(timelineDuration, timelineZoom, value)
    })
  }, [timelineDuration, timelineZoom, toView])
  const setPlaybackTime = useCallback((value: number) => {
    playbackClock.set(value)
    followPlayhead(value, Boolean(video.current && !video.current.paused))
  }, [followPlayhead])
  // The full-clip preview plays through its own player, so follow its mapped source time too.
  useEffect(() => {
    if (!sequencePlaying) return
    timelinePanned.current = false
    return useEditor.subscribe((state, previous) => {
      if (state.previewSourceTime !== previous.previewSourceTime) followPlayhead(state.previewSourceTime, true)
    })
  }, [sequencePlaying, followPlayhead])
  // Pressing play resumes following, even after the timeline was panned by hand.
  useEffect(() => { if (playing) timelinePanned.current = false }, [playing])
  const zoomTimelineTo = (requested: number) => {
    const zoom = Math.max(1, Math.min(MAX_TIMELINE_ZOOM, requested))
    if (zoom === timelineZoom) return
    const now = playbackClock.get()
    const anchor = inView(now) ? toView(now) : (visibleTime.start + visibleTime.end) / 2
    setTimelineZoom(zoom)
    setTimelineStart(zoomTimeline(timelineDuration, zoom, anchor))
  }
  const revealTimelineTime = (point: number) => {
    timelinePanned.current = false
    if (!inView(point)) setTimelineStart(zoomTimeline(timelineDuration, timelineZoom, toView(point)))
  }

  /** Deleting an edit from the home screen asks first, like deleting a project. */
  const deleteEdit = useCallback(async (id: string) => {
    const edit = edits.find(item => item.id === id)
    if (!edit) return
    if (!await confirm(`Delete “${edit.name}”? Its timeline is removed. The files it uses are not touched.`, {
      title: 'Delete edit?', kind: 'warning', okLabel: 'Delete edit',
    })) return
    askEdits({ kind: 'delete', id }, false)
  }, [edits, askEdits])

  useEffect(() => {
    if (!isTauri()) return
    const timer = window.setTimeout(() => { void invoke('warm_encoders').catch(() => {}) }, 1500)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!isTauri()) return
    const window = getCurrentWindow()
    let active = true
    const refresh = () => void window.isMaximized().then(value => { if (active) setMaximized(value) }).catch(() => {})
    const listener = window.onResized(refresh)
    refresh()
    return () => {
      active = false
      void listener.then(unlisten => unlisten()).catch(() => {})
    }
  }, [])

  useEffect(() => {
    const body = timelineBody.current
    if (!body) return
    const scrollTimeline = (event: WheelEvent) => {
      if (event.target instanceof Element && event.target.closest('input')) return
      const view = wheelView.current
      if (!body.clientWidth) return
      const zooming = event.ctrlKey || event.metaKey
      // Plain vertical wheel is inert (it used to make the filmstrip dance).
      // Shift + wheel and horizontal trackpad swipes pan the viewport.
      const horizontal = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)
      if (!zooming && !horizontal) return
      const delta = zooming ? (event.deltaY || event.deltaX)
        : event.shiftKey ? (event.deltaY || event.deltaX) : event.deltaX
      if (!delta) return
      event.preventDefault()
      timelinePanned.current = true
      const pixels = event.deltaMode === 1 ? delta * 16 : event.deltaMode === 2 ? delta * body.clientWidth : delta
      if (!zooming) {
        if (view.zoom === 1) return
        setTimelineStart(start => panTimeline(view.duration, view.zoom, start, pixels / body.clientWidth))
        return
      }
      wheelZoomAccum.current += -pixels
      if (Math.abs(wheelZoomAccum.current) < 45) return
      const direction = Math.sign(wheelZoomAccum.current)
      wheelZoomAccum.current = 0
      const level = ZOOM_STEPS.findIndex(step => step >= view.zoom - 0.0001)
      const nextLevel = Math.max(0, Math.min(ZOOM_STEPS.length - 1, level + direction))
      const zoom = ZOOM_STEPS[nextLevel]
      if (zoom === view.zoom) return
      const rect = body.getBoundingClientRect()
      const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
      const anchor = timelineTime(view.start, view.span, fraction)
      const start = zoomAround(view.duration, zoom, anchor, fraction)
      // Keep the ref in sync so rapid wheel ticks accumulate instead of
      // each one restarting from the last rendered zoom.
      wheelView.current = { ...view, zoom, start, span: view.duration / zoom }
      setTimelineZoom(zoom)
      setTimelineStart(start)
    }
    body.addEventListener('wheel', scrollTimeline, { passive: false })
    return () => body.removeEventListener('wheel', scrollTimeline)
  }, [])
  const selectedClip = clips.find(clip => clip.id === selectedId)
  // The selected clip's speed. The preview plays at it while the playhead is inside that clip, and the export is made at it.
  const previewRate = clipRate(selectedClip)
  const selectedClipRef = useRef(selectedClip)
  selectedClipRef.current = selectedClip

  // Editing history is a snapshot of the timeline state, not of playback.
  // record() is called before a mutation so undo restores the previous state.
  type EditSnapshot = {
    range: Range; clips: Clip[]; sections: Range[]; keptRanges: Range[]
    draftCaptions: Record<string, CaptionTrack | undefined>
    draftDesign: DesignLayer[]
    sharedDesign: DesignLayer[]
    marks: Mark[]
    selectedDesignId: string | null
    selectedId: number | null; reviewIndex: number | null; reviewClipId: number | null
    frame?: { framing: Framing; positions: Record<Format, FramePosition> }
  }
  const past = useRef<EditSnapshot[]>([])
  const future = useRef<EditSnapshot[]>([])
  const captionEditAt = useRef(0)
  const designTextEdit = useRef<{ id: string; at: number } | null>(null)
  const [, setHistoryRevision] = useState(0)
  // Read through a ref so memoized callbacks always snapshot the latest state.
  const editorState = useRef({ range, clips, sections, keptRanges, draftCaptions, draftDesign, sharedDesign, marks, selectedDesignId, selectedId, reviewIndex, reviewClipId })
  editorState.current = { range, clips, sections, keptRanges, draftCaptions, draftDesign, sharedDesign, marks, selectedDesignId, selectedId, reviewIndex, reviewClipId }
  const editorFrame = useRef({ framing: draftFraming, positions })
  editorFrame.current = { framing: draftFraming, positions }
  const takeSnapshot = (includeFrame: boolean): EditSnapshot => ({
    ...editorState.current,
    frame: includeFrame ? editorFrame.current : undefined,
  })
  const recordEdit = (includeFrame = false) => {
    designTextEdit.current = null
    past.current.push(takeSnapshot(includeFrame))
    if (past.current.length > 100) past.current.shift()
    future.current = []
    setEditStatus('Edit applied.')
    setHistoryRevision(revision => revision + 1)
  }
  const recordRapidEdit = () => {
    const now = performance.now()
    if (now - captionEditAt.current > 800) recordEdit()
    captionEditAt.current = now
  }
  const recordDesignTyping = (id: string) => {
    const now = performance.now()
    const prior = designTextEdit.current
    if (prior?.id !== id || now - prior.at > 800) recordEdit()
    designTextEdit.current = { id, at: now }
  }
  const applySnapshot = (state: EditSnapshot) => {
    designTextEdit.current = null
    setRange(state.range)
    setClips(state.clips)
    setSections(state.sections)
    setKeptRanges(state.keptRanges)
    setDraftCaptions(state.draftCaptions)
    setDraftDesign(state.draftDesign)
    setSharedDesign(state.sharedDesign)
    setMarks(state.marks)
    setSelectedDesignId(state.selectedDesignId)
    setSelectedId(state.selectedId)
    setReviewIndex(state.reviewIndex)
    setReviewClipId(state.reviewClipId)
    if (state.frame) {
      setFraming(state.frame.framing)
      setPositions(state.frame.positions)
    }
  }
  const undoEdit = () => {
    const previous = past.current.pop()
    if (!previous) return
    future.current.push(takeSnapshot(Boolean(previous.frame)))
    applySnapshot(previous)
    setNotice('')
    setEditStatus('Undone.')
    setHistoryRevision(revision => revision + 1)
  }
  const redoEdit = () => {
    const next = future.current.pop()
    if (!next) return
    past.current.push(takeSnapshot(Boolean(next.frame)))
    applySnapshot(next)
    setNotice('')
    setEditStatus('Redone.')
    setHistoryRevision(revision => revision + 1)
  }
  const canUndo = past.current.length > 0
  const canRedo = future.current.length > 0

  const activeMusic = effectiveMusic(projectMusic, selectedClip?.music)
  const musicTrack = activeMusic?.track
  const musicKey = musicTrack ? musicTrackKey(musicTrack) : ''
  const musicPath = previewMusic?.key === musicKey ? previewMusic.path : ''
  const canMixPreview = preview !== 'preparing' && preview !== 'unavailable'

  useEffect(() => {
    if (!musicKey || !musicTrack) return
    const cached = musicPaths.current.get(musicKey)
    if (cached) {
      setPreviewMusic({ key: musicKey, path: cached })
      return
    }
    let active = true
    void invoke<string>('open_music', { track: musicTrack }).then(path => {
      if (active) setPreviewMusic({ key: musicKey, path })
    }).catch(error => {
      if (active) setNotice(message(error))
    })
    return () => { active = false }
  }, [musicKey, musicTrack, musicCacheRevision])

  useEffect(() => {
    void invoke<ImportedTrack[]>('local_imported_tracks')
      .then(setImportedTracks)
      .catch(() => {})
  }, [])

  const refreshKainoTrack = (id: string, removed: boolean, collection: KainoCollection = 'music') => {
    const key = kainoKey(id, collection)
    if (removed) {
      musicPaths.current.delete(key)
      setPreviewMusic(current => current?.key === key ? null : current)
    }
    if (musicKey === key) {
      if (!removed) setNotice('')
      setMusicCacheRevision(revision => revision + 1)
    }
  }

  const syncMusic = useCallback((force = false) => {
    const audio = musicPlayer.current
    const player = video.current
    if (!audio || !player) return
    // The music runs in the exported file's time, which is the footage's time divided by the clip's speed.
    const fileTime = range.start + Math.max(0, player.currentTime - range.start) / previewRate
    const fileEnd = range.start + (range.end - range.start) / previewRate
    const gain = musicGain(fileTime, range.start, fileEnd, activeMusic?.fade)
    audio.volume = (activeMusic?.volume ?? 0) * previewVolume / 10_000 * gain
    audio.muted = muted
    if (audio.readyState === 0) return
    const target = musicPosition(fileTime, range.start, audio.duration, activeMusic?.start)
    const drift = Math.abs(audio.currentTime - target)
    if (force || Math.min(drift, Math.max(0, audio.duration - drift)) > 0.25) audio.currentTime = target
    if (player.paused || player.ended || player.seeking || player.readyState < 3 ||
        player.currentTime < range.start || player.currentTime >= range.end) {
      audio.pause()
    } else if (audio.paused) {
      void audio.play().catch(error => {
        if (error?.name !== 'AbortError') setNotice('Could not play the music preview.')
      })
    }
  }, [activeMusic?.volume, activeMusic?.start, activeMusic?.fade, muted, previewVolume, range.start, range.end, previewRate])

  useEffect(() => {
    syncMusic()
  }, [syncMusic, musicPath])

  // Plays the footage at the selected clip's speed only while the playhead is inside it; outside the clip it is normal.
  // The joined preview (intro, outro or cuts) is drawn by its own clock and plays at normal speed.
  useEffect(() => {
    const player = video.current
    if (!player) return
    player.preservesPitch = true
    const apply = () => {
      const inside = player.currentTime >= range.start - 0.05 && player.currentTime < range.end
      const wanted = inside ? previewRate : 1
      if (player.playbackRate !== wanted) player.playbackRate = wanted
      syncMusic()
    }
    apply()
    for (const name of ['timeupdate', 'play', 'seeked', 'loadedmetadata']) player.addEventListener(name, apply)
    return () => {
      for (const name of ['timeupdate', 'play', 'seeked', 'loadedmetadata']) player.removeEventListener(name, apply)
      player.playbackRate = 1
    }
  }, [previewRate, range.start, range.end, previewPath, syncMusic])

  const musicSourceRevision = sourceRequest.current
  // `mix` marks slider/toggle tweaks: they update the running preview live and
  // do not spam undo history or rebuild the composition.
  const changeMusic = (scope: 'project' | 'clip', music: Music | null | undefined, path?: string, mix = false) => {
    if (musicSourceRevision !== sourceRequest.current || exportLock.current || importLock.current) return
    if (!mix) recordRapidEdit()
    if (path && music) musicPaths.current.set(musicTrackKey(music.track), path)
    let resolved = music
    if (music && mix) {
      try {
        localStorage.setItem(mixStorageKey(music.track), JSON.stringify({ volume: music.volume, fade: music.fade }))
      } catch { /* storage may be unavailable */ }
    } else if (music) {
      try {
        const saved = localStorage.getItem(mixStorageKey(music.track))
        if (saved) {
          const persisted = JSON.parse(saved) as Partial<Music>
          resolved = {
            ...music,
            volume: typeof persisted.volume === 'number' ? persisted.volume : music.volume,
            fade: typeof persisted.fade === 'boolean' ? persisted.fade : music.fade,
          }
        }
      } catch { /* ignore malformed saved mix */ }
    }
    if (scope === 'project') setProjectMusic(resolved ?? null)
    else if (selectedClip) {
      setClips(items => items.map(clip => clip.id === selectedClip.id ? { ...clip, music: resolved } : clip))
    }
  }
  const changeMusicMix = (scope: 'project' | 'clip', music: Music | null | undefined) => {
    changeMusic(scope, music, undefined, true)
  }
  const importMusic = async (path: string, scope: 'project' | 'clip') => {
    const imported = await invoke<ImportedTrack>('import_music', { path })
    setImportedTracks(current => [imported, ...current.filter(track => track.id !== imported.id)])
    changeMusic(scope, {
      track: { kind: 'file', path: imported.path, name: imported.name },
      volume: DEFAULT_MUSIC_VOLUME,
    }, imported.path)
  }
  importMusicRef.current = importMusic
  const removeImportedMusic = (id: string) => {
    const imported = importedTracks.find(track => track.id === id)
    if (!imported) return
    if (activeMusic?.track.kind === 'file' && activeMusic.track.path === imported.path) {
      setNotice('Remove this music from the project before deleting the imported file.')
      return
    }
    void invoke('remove_imported_music', { id })
      .then(() => setImportedTracks(current => current.filter(track => track.id !== id)))
      .catch(error => setNotice(message(error)))
  }
  const changeBookend = (scope: 'project' | 'clip', end: keyof Bookends, value: Bookend | null | undefined) => {
    if (musicSourceRevision !== sourceRequest.current || exportLock.current || importLock.current) return
    recordEdit()
    if (scope === 'project') setProjectBookends(previous => ({ ...previous, [end]: value }))
    else if (selectedClip) {
      setClips(items => items.map(clip => clip.id === selectedClip.id
        ? { ...clip, bookends: { ...clip.bookends, [end]: value } } : clip))
    }
  }
  const reviewed = reviewIndex === null ? undefined : sections[reviewIndex]
  const captionKey = selectedClip ? `clip-${selectedClip.id}` : reviewed ? `section-${reviewed.start}-${reviewed.end}` : 'range'
  const currentCaptions = selectedClip ? selectedClip.captions : draftCaptions[captionKey]
  const activeCaptions = useMemo(() => captionSlice(currentCaptions, range), [currentCaptions, range])
  const localDesign = selectedClip ? selectedClip.design : draftDesign
  const activeDesign = useMemo(() => designLayersFor(sharedDesign, localDesign ?? []), [sharedDesign, localDesign])
  const designImages = useDesignImages(activeDesign)
  const selectedLayerId = activeDesign.some(layer => layer.id === selectedDesignId) ? selectedDesignId : null
  const addDesignKey = `${musicSourceRevision}:${captionKey}`
  const addSharedDesign = sharedAddTarget === addDesignKey
  const designEntries = useMemo<DesignEntry[]>(() => [
    ...(localDesign ?? []).map(layer => ({ layer, scope: 'local' as const })).reverse(),
    ...sharedDesign.map(layer => ({ layer, scope: 'shared' as const })).reverse(),
  ], [localDesign, sharedDesign])
  const projectDesignEntries = useMemo<ProjectLayerEntry[]>(() => [
    ...sharedDesign.map(layer => ({ key: `shared:${layer.id}`, layer, scope: 'shared' as const, clipId: null, label: 'All clips' })),
    ...clips.flatMap((clip, index) => (clip.design ?? []).map(layer => ({
      key: `${clip.id}:${layer.id}`, layer, scope: 'local' as const,
      clipId: clip.id, label: clip.title || `Clip ${index + 1}`,
    }))),
    ...draftDesign.map(layer => ({ key: `range:${layer.id}`, layer, scope: 'local' as const, clipId: null, label: 'Current range' })),
  ], [clips, draftDesign, sharedDesign])
  useEffect(() => {
    if (selectedDesignId && !selectedLayerId) setSelectedDesignId(null)
  }, [selectedDesignId, selectedLayerId])
  useEffect(() => { setSharedAddTarget(null) }, [addDesignKey])
  const bookends = useMemo(() => effectiveBookends(projectBookends, selectedClip?.bookends), [projectBookends, selectedClip?.bookends])
  const hasKeptEdit = keptRanges.length > 0 && (keptRanges.length > 1
    || keptRanges[0].start > 0.000001 || keptRanges[keptRanges.length - 1].end < duration - 0.000001)
  const deletedRanges = useMemo(() => {
    const gaps: Range[] = []
    let previous = 0
    for (const kept of keptRanges) {
      if (kept.start > previous + 0.000001) gaps.push({ start: previous, end: kept.start })
      previous = Math.max(previous, kept.end)
    }
    if (previous < duration - 0.000001) gaps.push({ start: previous, end: duration })
    return gaps
  }, [keptRanges, duration])
  const playingSavedClip = clipPreview !== null && clipPreview.id === selectedId
  const previewEditedClip = Boolean(selectedClip && (compact || selectedClip.transcriptEdited || clipSegments(selectedClip).length > 1))
  const joinedPreview = compact && !selectedClip && !reviewed && !momentsOpen
  const previewSegments = useMemo(() => {
    if (joinedPreview) return joined
    if ((playingSavedClip || previewEditedClip) && selectedClip && hasKeptEdit) return keptParts(selectedClip, keptRanges, duration)
    if (playingSavedClip && selectedId === 0) return keptRanges
    if (hasKeptEdit) return keptRanges
    return selectedClip ? clipSegments(selectedClip) : [{ start: range.start, end: range.end }]
  }, [joinedPreview, joined, playingSavedClip, previewEditedClip, selectedId, hasKeptEdit, keptRanges, selectedClip, range, duration])
  const musicStructure = activeMusic ? musicTrackKey(activeMusic.track) : ''
  const sequenceKey = useMemo(() => source && (joinedPreview || playingSavedClip || previewEditedClip || hasKeptEdit || bookends.intro || bookends.outro)
    ? JSON.stringify([musicSourceRevision, selectedId, previewSegments, format, framing, position, activeCaptions, musicStructure, bookends, musicCacheRevision])
    : '', [source, joinedPreview, playingSavedClip, previewEditedClip, hasKeptEdit, musicSourceRevision, selectedId, previewSegments, format, framing, position, activeCaptions, musicStructure, bookends, musicCacheRevision])
  const sequence = useSequenceCompositor(sequenceKey, setNotice, activeDesign.length > 0
    ? <DesignPreview layers={activeDesign} images={designImages.images} format={format} /> : null)
  const stopSequence = sequence.stop
  const closeClipPreview = () => {
    setClipPreview(null)
    stopSequence()
  }
  const sequenceActive = Boolean(sequence.path || sequence.preparing)
  useEffect(() => { useEditor.getState().setSequenceActive(sequenceActive) }, [sequenceActive])
  const playerPlaying = sequence.path ? sequencePlaying : playing
  useEffect(() => {
    if (loading || settingsOpen) {
      setClipPreview(null)
      stopSequence()
    }
  }, [loading, settingsOpen, stopSequence])
  useEffect(() => {
    if (video.current) video.current.volume = previewVolume / 100
    if (sequence.player.current) sequence.player.current.volume = previewVolume / 100
  }, [previewVolume, previewPath, sequence.path, sequence.player])
  // Volume, fade and start offset apply to the running composite immediately.
  // They are deliberately absent from sequenceKey so the timeline keeps playing.
  useEffect(() => {
    if (!sequence.path) return
    sequence.player.current.updateMusic(activeMusic)
  }, [sequence.path, activeMusic?.volume, activeMusic?.start, activeMusic?.fade, musicPath])
  const captionsRunning = captionProgress !== null
  const hasDraftCaptions = Object.values(draftCaptions).some(track => track?.cues.length)

  // Drafts can contain hundreds of thousands of caption characters. Serialize
  // them at most once per burst of edits instead of on every pointer move.
  const draftTimer = useRef<number | null>(null)
  const draftRef = useRef<Draft | null>(null)
  const diskTimer = useRef<number | null>(null)
  useEffect(() => {
    if (!source || !activeProjectId.current) return
    draftRef.current = {
      version: 2, projectId: activeProjectId.current, source, range, clips, sections, keptRanges, playhead: playbackClock.get(), format: draftFormat, quality: draftQuality,
      reviewClipId,
      framing: draftFraming, positions, captions: draftCaptions, captionStyle: sharedCaptionStyle.current,
      design: draftDesign,
      sharedDesign,
      ...(marks.length ? { marks } : {}),
      transcript: momentCache.current.revision === sourceRequest.current && momentCache.current.batches.length ? momentCache.current.batches : undefined,
      music: projectMusic,
      bookends: projectBookends,
    }
    if (draftTimer.current !== null) window.clearTimeout(draftTimer.current)
    draftTimer.current = window.setTimeout(() => {
      draftTimer.current = null
      try {
        const draft = draftRef.current
        if (draft) {
          const playhead = playbackClock.get()
          localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, playhead }))
          draft.playhead = playhead
          touchProject(draftProject(draft, draft.projectId!))
          // The project's own file is written a little less often than the working draft.
          if (diskTimer.current !== null) window.clearTimeout(diskTimer.current)
          diskTimer.current = window.setTimeout(() => {
            diskTimer.current = null
            if (draftRef.current) void saveProjectFile({ ...draftRef.current, playhead: playbackClock.get() })
          }, 3000)
        }
      } catch {
        setNotice('Draft recovery could not save your latest edits.')
      }
    }, 400)
  }, [source, range, clips, sections, keptRanges, draftFormat, draftQuality, draftFraming, positions, draftCaptions, draftDesign, sharedDesign, marks, projectMusic, projectBookends, transcriptRevision, reviewClipId])
  useEffect(() => {
    const flush = () => {
      const draft = draftRef.current
      const playhead = playbackClock.get()
      if (!draft || (draftTimer.current === null && draft.playhead === playhead)) return
      if (draftTimer.current !== null) window.clearTimeout(draftTimer.current)
      draftTimer.current = null
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, playhead }))
        draft.playhead = playhead
      } catch {
        // The user is leaving; there is no UI left to report this to.
      }
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', onVisibility)
    const checkpoint = window.setInterval(flush, 5000)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearInterval(checkpoint)
      flush()
    }
  }, [])

  /** Writes the project being edited to its file, so switching away never loses the latest edits. */
  const saveActiveProject = useCallback(async () => {
    const draft = draftRef.current
    if (!draft) return
    if (diskTimer.current !== null) { window.clearTimeout(diskTimer.current); diskTimer.current = null }
    if (isTauri() && !await saveProjectFile({ ...draft, playhead: playbackClock.get() })) {
      throw new Error('Could not save the current project. Free some space before switching videos.')
    }
  }, [])

  // Opening a video without a saved draft starts a new project; the project being left is already saved.
  const loadVideo = useCallback(async (path: string, draft?: Draft, replacementConfirmed = false, importedUrl?: string, seed?: { projectId: string; clips: Clip[] }, folderPlayback?: boolean) => {
    if (exportLock.current || importLock.current || (linkImportActive.current && !replacementConfirmed)) return false
    importLock.current = true
    try {
      setLoading(true)
      setNotice('')
      setEditStatus('')
      await saveActiveProject()
      const info = await invoke<VideoInfo>('open_video', { path, expected: draft?.source })
      const projectId = draft && isProjectId(draft.projectId) ? draft.projectId : seed?.projectId ?? newProjectId()
      const startClips = draft?.clips ?? seed?.clips ?? []
      const project = touchProject({ id: projectId, sourceName: info.name, sourcePath: info.path, duration: info.duration, clips: startClips.length })
      resumeAfterSourceSwap.current = folderPlayback ?? false
      if (folderPlayback === undefined) {
        setFolderTarget(null)
        setPanel(current => current === 'videos' ? 'captions' : current)
      }
      activeProjectId.current = projectId
      setProjectName(project.name)
      refreshProjects()
      ++sourceRequest.current
      cancelSpeakerSearch()
      past.current = []
      future.current = []
      captionEditAt.current = 0
      designTextEdit.current = null
      stopMomentSearch()
      momentCache.current = { revision: sourceRequest.current,
        batches: Array.isArray(draft?.transcript) ? draft.transcript.filter(batch => batch && batch.range && validRange(batch.range, info.duration) && Array.isArray(batch.cues)) : [],
        matches: new Map() }
      setMoments([])
      setMomentStatus('')
      setMomentsOpen(false)
      setMomentPicks(new Set())
      setPanel(current => folderPlayback !== undefined ? 'videos' : draft ? null : current)
      setExportOpen(false)
      setExportChecked(null)
      playingMoment.current = null
      setRecovery(null)
      if (captionJob.current && !captionJob.current.cancelled) captionJob.current.cancelled = true
      if (listenJob.current) listenJob.current.canceled = true
      if (speechOwner.current && speechOwner.current !== 'folder') void invoke('cancel_captions').catch(() => {})
      if (video.current) {
        video.current.pause()
        if (video.current.readyState > 0) video.current.currentTime = 0
      }
      const episodeUrl = episodeLink(importedUrl ?? draft?.source.episodeUrl)
      setSource(episodeUrl ? { ...info, episodeUrl, episodeProjectId: draft?.source.episodeProjectId ?? crypto.randomUUID() } : info)
      // A project opened from Home opens in Clips; one opened from anywhere else stays where it is.
      setAppTab(tab => tab === 'projects' && folderPlayback === undefined ? 'clips' : tab)
      setSourceHasNoAudio(false)
      setPreviewPath(info.path)
      setPreview('direct')
      setPreviewAspect(0)
      setPositions(draft?.positions ?? { landscape: CENTER, portrait: CENTER })
      if (draft) {
        setFormat(draft.format)
        setQuality(draft.quality)
        setFraming(draft.framing)
      } else {
        setFormat(preferences.defaultFormat)
        setQuality(preferences.defaultQuality)
      }
      setRange(draft?.range ?? { start: 0, end: info.duration })
      const savedPlayhead = draft?.playhead ?? 0
      setPlaybackTime(Number.isFinite(savedPlayhead) ? Math.min(info.duration, Math.max(0, savedPlayhead)) : 0)
      timelinePanned.current = false
      setShowGaps(null)
      setTimelineZoom(1)
      setTimelineStart(0)
      setPlaying(false)
      setClips(startClips)
      setReviewClipId(draft?.reviewClipId ?? null)
      setClipReviewOpen(Boolean(draft?.reviewClipId && draft.clips.length))
      setDraftDesign(normalizeDesignLayers(draft?.design, draft?.texts ?? draft?.text))
      setSharedDesign(normalizeDesignLayers(draft?.sharedDesign))
      setMarks(draft?.marks ?? [])
      setSharedAddTarget(null)
      setSelectedDesignId(null)
      setProjectMusic(draft?.music ?? null)
      setProjectBookends(draft?.bookends ?? {})
      setClipActions(null)
      nextId.current = Math.max(0, ...startClips.map(clip => clip.id)) + 1
      setSections(draft?.sections ?? [])
      setKeptRanges(draft?.keptRanges ?? [{ start: 0, end: info.duration }])
      setReviewIndex(null)
      setRenaming(null)
      setRequestedTitle(null)
      setTitleError('')
      titledClips.current.clear()
      frameCache.current.clear()
      setClipFrames({})
      setSelectedId(null)
      setCaptionsOpen(false)
      setCaptionStatus(null)
      setDraftCaptions(draft?.captions ?? {})
      sharedCaptionStyle.current = draft?.captionStyle ?? null
      setFrames({})
      framesRef.current = {}
      framesInFlight.current.clear()
      setExportBatch(null)
      if (draft && info.partial) {
        linkSource.current = { first: info.path, current: info.path }
        void invoke<string | null>('completed_linked_video', { previousPath: info.path })
          .then(path => { if (path && linkSource.current?.first === info.path) setPendingLinkSource({ path, first: info.path }) })
          .catch(() => {})
      }
      return true
    } catch (error) {
      setNotice(message(error))
      return false
    } finally {
      importLock.current = false
      setLoading(false)
    }
  }, [saveActiveProject, refreshProjects, setPlaybackTime, preferences.defaultFormat, preferences.defaultQuality, cancelSpeakerSearch])

  const importVideoLink = async (url: string) => {
    if (exportLock.current || importLock.current || fileDialog.current || linkImportActive.current) return
    if (!isTauri()) {
      setNotice('Open the MiniVidCut desktop app to import a link.')
      return
    }
    linkImportActive.current = true
    const previousDraft = draftRef.current
    let path: string | undefined
    let previewPath: string | undefined
    let openingPreview: Promise<boolean> | undefined
    let receivingProgress = true
    try {
      setNotice('')
      setLinkProgress({ received: 0, total: null })
      const progress = new Channel<LinkProgress>()
      progress.onmessage = progress => {
        if (!receivingProgress) return
        setLinkProgress(current => ({ ...progress, duration: progress.duration ?? current?.duration }))
        if (!progress.preview) return
        const ready = progress.preview
        if (openingPreview && previewPath) {
          const first = previewPath
          void openingPreview.then(opened => {
            if (opened && receivingProgress) setPendingLinkSource({ path: ready, first })
          })
        } else if (!exportLock.current && draftRef.current === previousDraft) {
          previewPath = ready
          openingPreview = loadVideo(ready, undefined, true, url).then(opened => {
            if (opened) linkSource.current = { first: ready, current: ready }
            return opened
          })
        }
      }
      path = await invoke<string>('download_link_video', { url, progress })
      if (await openingPreview && previewPath) {
        setPendingLinkSource({ path, first: previewPath })
        return
      }
      if (draftRef.current !== previousDraft && !await confirm('Replace the video and the edits made during the download?', {
        title: 'Replace video?', kind: 'warning', okLabel: 'Replace video',
      })) return
    } catch (error) {
      await openingPreview
      setNotice(message(error))
    } finally {
      receivingProgress = false
      setLinkProgress(null)
      setCancelingLink(false)
      linkImportActive.current = false
    }
    if (path) await loadVideo(path, undefined, true, url)
  }

  useEffect(() => {
    if (!pendingLinkSource || swappingLinkSource || busy || loading || preview === 'preparing' ||
      exportLock.current || importLock.current) return
    setPendingLinkSource(null)
    const active = linkSource.current
    if (!source || !active || active.first !== pendingLinkSource.first || source.path !== active.current ||
      source.path === pendingLinkSource.path) return
    importLock.current = true
    setSwappingLinkSource(true)
    const previous = source
    const confirmSource = async () => {
      try {
        const next = await invoke<VideoInfo>('advance_linked_video', { path: pendingLinkSource.path, previousPath: previous.path })
        linkSource.current = next.partial ? { ...active, current: next.path } : null
        if (momentCache.current.revision === sourceRequest.current) momentCache.current.revision++
        ++sourceRequest.current
        resumeAfterSourceSwap.current = video.current?.paused === false
        setPreviewPath(next.path)
        setPreview('direct')
        setSource({ ...next, episodeUrl: previous.episodeUrl, episodeProjectId: previous.episodeProjectId })
        const extend = (range: Range, keptRanges: Range[]) => extendReadyFootage(range, keptRanges, previous.duration, next.duration)
        setRange(current => extend(current, []).range)
        setKeptRanges(current => extend({ start: 0, end: 0 }, current).keptRanges)
        const extendHistory = (state: EditSnapshot) => ({ ...state, ...extend(state.range, state.keptRanges) })
        past.current = past.current.map(extendHistory)
        future.current = future.current.map(extendHistory)
      } catch (error) {
        setNotice(message(error))
      } finally {
        importLock.current = false
        setSwappingLinkSource(false)
      }
    }
    void confirmSource()
  }, [pendingLinkSource, swappingLinkSource, busy, loading, preview, source])

  const saveLinkedVideo = async () => {
    if (!source?.linked || source.partial || exportLock.current || importLock.current || fileDialog.current || preview === 'preparing') return
    importLock.current = true
    setSavingLinkedVideo(true)
    try {
      const destination = await save({
        title: 'Download video', defaultPath: source.name,
        filters: [{ name: 'Video file', extensions: [source.path.split('.').at(-1) ?? 'mp4'] }],
      })
      if (!destination) return
      const next = await invoke<VideoInfo>('save_linked_video', { path: source.path, destination })
      if (preview === 'direct') {
        resumeAfterSourceSwap.current = video.current?.paused === false
        setPreviewPath(next.path)
      }
      setSource({ ...next, episodeUrl: source.episodeUrl, episodeProjectId: source.episodeProjectId })
      setNotice('Video saved. The current edit now uses the saved copy.')
    } catch (error) {
      setNotice(message(error))
    } finally {
      setSavingLinkedVideo(false)
      importLock.current = false
    }
  }

  // The whole video and the current range are exported too, so they need a picture as well.
  const wholeStart = hasKeptEdit ? keptRanges[0]?.start ?? 0 : range.start
  const clipStarts = [...new Set([...clips.flatMap(clip => clipSegments(clip).map(segment => segment.start)),
    ...moments.map(moment => moment.start), ...(source ? [wholeStart] : [])])].join(',')
  useEffect(() => {
    if (!source || !clipStarts) return
    let cancelled = false
    const starts = clipStarts.split(',').map(Number)
    const cache = frameCache.current
    for (const start of cache.keys()) if (!starts.includes(start)) cache.delete(start)
    const pending = starts.filter(start => !cache.has(start))
    if (!pending.length) return
    void invoke<string[]>('clip_thumbnails', { path: source.path, starts: pending })
      .then(images => {
        if (cancelled) return
        pending.forEach((start, index) => cache.set(start, images[index] ?? ''))
        setClipFrames(Object.fromEntries(cache))
      }).catch(() => {})
    return () => { cancelled = true }
  }, [source, clipStarts])

  const chooseExportFolder = useCallback(async () => {
    if (fileDialog.current || exportLock.current) return
    if (!isTauri()) {
      setNotice('Open MiniVidCut as a desktop app to choose a folder.')
      return
    }
    fileDialog.current = true
    try {
      const folder = await open({ directory: true, title: 'Choose where to save exports',
        defaultPath: exportFolder || undefined })
      if (typeof folder === 'string' && folder) {
        setExportFolder(folder)
        localStorage.setItem(EXPORT_FOLDER_KEY, folder)
        setNotice('')
      }
    } catch (error) {
      setNotice(message(error))
    } finally {
      fileDialog.current = false
    }
  }, [exportFolder])

  const clearExportFolder = useCallback(() => {
    setExportFolder('')
    localStorage.removeItem(EXPORT_FOLDER_KEY)
  }, [])

  const chooseVideo = useCallback(async (draft?: Draft) => {
    if (fileDialog.current || exportLock.current || importLock.current || linkImportActive.current) return
    if (!isTauri()) {
      setNotice('Open MiniVidCut as a desktop app to choose a local video.')
      return
    }
    fileDialog.current = true
    try {
      const path = await open({ title: draft ? 'Locate the draft video' : 'Open video', filters: [{ name: 'Video files', extensions: EXTENSIONS }] })
      if (path) await loadVideo(path, draft)
    } catch (error) {
      setNotice(message(error))
    } finally {
      fileDialog.current = false
    }
  }, [loadVideo])

  const projectBusy = busy || loading || Boolean(linkProgress)

  const openProject = useCallback(async (id: string) => {
    if (exportLock.current || importLock.current || fileDialog.current || linkImportActive.current) return
    if (id === activeProjectId.current) return
    let draft: Draft | null = null
    if (recovery?.projectId === id) draft = recovery
    else if (isTauri()) {
      try { draft = parseDraft(await invoke<string | null>('project_load', { id })) } catch { /* reported below */ }
    }
    if (!draft) {
      setNotice('This project’s saved edits could not be found.')
      return
    }
    const resumed = { ...draft, projectId: id }
    if (await loadVideo(resumed.source.path, resumed)) return
    if (importLock.current || exportLock.current) return
    const name = readProjects(localStorage).find(project => project.id === id)?.name ?? 'This project'
    if (await confirm(`${name}’s video could not be opened. It may have been moved or deleted. Locate it now?`, {
      title: 'Video not found', kind: 'warning', okLabel: 'Locate video',
    })) await chooseVideo(resumed)
  }, [recovery, loadVideo, chooseVideo])

  /**
   * Opens a video from a folder project. The project's id is the video's own ID, so
   * it comes back with its edits each time, and shots the AI picked arrive as clips.
   */
  const openFolderVideo = useCallback(async (path: string, video: LibraryVideo, play: boolean) => {
    let saved: Draft | null = null
    if (isTauri()) {
      const raw = await invoke<string | null>('project_load', { id: video.uuid })
      if (raw !== null) {
        saved = parseDraft(raw)
        if (!saved || (saved.projectId && saved.projectId !== video.uuid)) {
          throw new Error('The saved edits could not be read. Opening this video would risk overwriting them.')
        }
      }
    }
    setVisibleHint(null)
    if (saved) {
      const firstId = Math.max(0, ...saved.clips.map(clip => clip.id)) + 1
      // A shot that lands on footage already clipped is a repeat, not a new idea.
      const fresh = (video.shots ?? []).filter(shot => !saved.clips.some(clip => shot.start < clip.end && shot.end > clip.start))
      const added = shotsToClips(fresh, firstId, saved.source.duration)
      if (saved.clips.length + added.length > MAX_CLIPS) throw new Error('This video has too many pending clips. Free space in its saved clips first.')
      return loadVideo(path, { ...saved, projectId: video.uuid, source: { ...saved.source, path }, clips: [...saved.clips, ...added] }, false, undefined, undefined, play)
    }
    return loadVideo(path, undefined, false, undefined, { projectId: video.uuid, clips: shotsToClips(video.shots ?? [], 1, video.duration) }, play)
  }, [loadVideo])

  const showFolderTranscript = useCallback((id: string, cues: CaptionCue[]) => {
    if (activeProjectId.current !== id || !source || !cues.length) return
    momentCache.current.batches = [{ range: { start: 0, end: source.duration }, cues }]
    setTranscriptRevision(value => value + 1)
  }, [source])

  /** Saves the project and goes back to Home. The open video stays loaded in Clips, so coming back to it is instant. */
  const goHome = useCallback(async () => {
    if (exportLock.current || importLock.current || linkImportActive.current) return
    importLock.current = true
    try {
      await saveActiveProject()
      refreshProjects()
      video.current?.pause()
      setSettingsOpen(false)
      setAppTab('projects')
    } catch (error) {
      setNotice(message(error))
    } finally {
      importLock.current = false
    }
  }, [saveActiveProject, refreshProjects])

  const renameProject = useCallback((id: string, name: string) => {
    const list = readProjects(localStorage)
    const project = list.find(item => item.id === id)
    const next = cleanProjectName(name)
    if (!project || !next || next === project.name) return
    const unique = uniqueName(next, list.map(item => item.name), project.name)
    writeProjects(localStorage, upsertProject(list, { ...project, name: unique, updatedAt: project.updatedAt }))
    if (id === activeProjectId.current) setProjectName(unique)
    refreshProjects()
  }, [refreshProjects])

  const duplicateProject = useCallback(async (id: string) => {
    if (!isTauri()) return
    const list = readProjects(localStorage)
    const project = list.find(item => item.id === id)
    if (!project) return
    if (id === activeProjectId.current) {
      try { await saveActiveProject() } catch (error) { setNotice(message(error)); return }
    }
    let raw: string | null = null
    try { raw = await invoke<string | null>('project_load', { id }) } catch { /* reported below */ }
    const original = parseDraft(raw)
    if (!original) {
      setNotice('This project could not be duplicated because its saved edits could not be found.')
      return
    }
    const copyId = newProjectId()
    const copy = { ...original, projectId: copyId }
    if (!await saveProjectFile(copy)) {
      setNotice('The project could not be duplicated.')
      return
    }
    const now = Date.now()
    writeProjects(localStorage, upsertProject(list, {
      ...project, id: copyId, name: uniqueName(cleanProjectName(`${project.name} copy`), list.map(item => item.name)),
      createdAt: now, updatedAt: now,
    }))
    refreshProjects()
    setNotice(`Duplicated ${project.name}.`)
  }, [saveActiveProject, refreshProjects])

  const deleteProject = useCallback(async (id: string) => {
    const project = readProjects(localStorage).find(item => item.id === id)
    if (!project || exportLock.current || importLock.current) return
    if (id === activeProjectId.current) return
    if (!await confirm(`Delete “${project.name}”? Its clips, captions and edits are removed. Your video file and exported clips are not touched.`, {
      title: 'Delete project?', kind: 'warning', okLabel: 'Delete project',
    })) return
    if (isTauri()) {
      try { await invoke('project_delete', { id }) } catch (error) { setNotice(message(error)); return }
    }
    writeProjects(localStorage, removeProject(readProjects(localStorage), id))
    if (recovery?.projectId === id) {
      // The editor's own copy would bring the project back at the next launch.
      localStorage.removeItem(DRAFT_KEY)
      setRecovery(null)
    }
    refreshProjects()
  }, [recovery, refreshProjects])

  useEffect(() => {
    if (!isTauri()) return
    let disposed = false
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (disposed || exportLock.current) return
      setDragging(payload.type === 'enter' || payload.type === 'over')
      if (payload.type === 'drop') {
        if (panel === 'music') {
          if (payload.paths.length !== 1) setNotice('Drop one audio file at a time.')
          else void importMusicRef.current(payload.paths[0], selectedClipRef.current ? 'clip' : 'project')
          return
        }
        if (payload.paths.length !== 1) setNotice('Drop one video at a time.')
        else void loadVideo(payload.paths[0])
      }
    })
    return () => {
      disposed = true
      void listener.then(unlisten => unlisten())
    }
  }, [loadVideo, panel])

  const useProxy = async () => {
    if (!source || preview === 'preparing' || preview === 'unavailable') return
    if (preview === 'proxy') {
      setPreview('unavailable')
      return
    }
    const request = sourceRequest.current
    setPreview('preparing')
    try {
      const path = await invoke<string>('prepare_preview', { path: source.path })
      if (request !== sourceRequest.current) return
      setPreviewPath(path)
      setPreview('proxy')
    } catch (error) {
      if (request !== sourceRequest.current) return
      setNotice(message(error))
      setPreview('unavailable')
    }
  }

  const seek = useCallback((position: number, keepSequence = true) => {
    if (!source) return
    const next = Math.min(duration, Math.max(0, position))
    const player = video.current
    // A timeupdate queued before this seek can arrive afterwards with the old
    // time and pull the playhead back, making it oscillate left and right.
    ignoreTimeUpdateUntil.current = performance.now() + 120
    if (player && player.readyState > 0) player.currentTime = Math.min(next, player.duration)
    if (keepSequence && sequence.path) {
      // Keep the composite alive and move it to the clicked source position.
      // Tearing it down here made the next Play start again from zero.
      sequence.player.current.pause()
      sequence.player.current.seekSource(next)
    } else {
      stopSequence()
    }
    setPlaybackTime(next)
  }, [source, duration, sequence.path, stopSequence, setPlaybackTime])

  const refreshCaptionModel = useCallback(async () => {
    const info = await invoke<CaptionModel>('caption_model')
    setCaptionModel(info)
    return info
  }, [])

  // The assistant chosen in Settings → AI also writes titles, so one choice covers all AI work.
  const titleAgent = preferences.aiProvider !== 'local' && preferences.aiConsent[preferences.aiProvider] ? preferences.aiProvider : null

  const confirmTitleDownload = async (automatic: boolean, hasTranscript = false, searching = false) => {
    // With an assistant there is no language model to download, only the speech model.
    if (titleAgent && !searching) return confirmSpeechDownload(hasTranscript)
    const model = await refreshCaptionModel()
    const allowed = localStorage.getItem(TITLE_DOWNLOAD_KEY) === 'yes' || autoTitles
    if (allowed && (model.installed || hasTranscript)) return true
    const accepted = await confirm(
      `${searching ? 'Search this transcript on this device?' : 'Generate editable titles on this device?'}${allowed ? '' : ' First use downloads the 229 MB language model and 25 MB runtime.'}${
        model.installed || hasTranscript ? '' : ` Clips without captions also need the ${Math.round(model.bytes / 1_000_000)} MB speech model.`
      }`,
      { title: searching ? 'Find moments with AI' : automatic ? 'Enable automatic clip titles?' : 'Generate a clip title?', okLabel: searching ? 'Search' : automatic ? 'Enable' : 'Generate' },
    )
    if (accepted) localStorage.setItem(TITLE_DOWNLOAD_KEY, 'yes')
    return accepted
  }

  // An installed assistant picks the clips, so only the speech model is needed.
  const confirmSpeechDownload = async (hasTranscript: boolean) => {
    const model = await refreshCaptionModel()
    if (model.installed || hasTranscript) return true
    return confirm(
      `Searching needs the ${Math.round(model.bytes / 1_000_000)} MB speech model to listen to your video. It downloads once and runs on this PC.`,
      { title: 'Download the speech model?', okLabel: 'Download' },
    )
  }

  const toggleAutoTitles = async () => {
    if (autoTitles) {
      setAutoTitles(false)
      localStorage.removeItem(AUTO_TITLES_KEY)
      return
    }
    try {
      if (!await confirmTitleDownload(true)) return
      titledClips.current.clear()
      setTitleError('')
      localStorage.setItem(AUTO_TITLES_KEY, 'on')
      setAutoTitles(true)
    } catch (error) {
      setTitleError(message(error))
    }
  }

  const titleClip = async (clip: Clip) => {
    const sourceRevision = sourceRequest.current
    try {
      if (!await confirmTitleDownload(false, Boolean(clip.captions?.cues.some(cue => cue.text.trim())))) return
      if (sourceRevision !== sourceRequest.current) return
      setTitleError('')
      setRequestedTitle({ id: clip.id, sourceRevision })
    } catch (error) {
      setTitleError(message(error))
    }
  }

  useEffect(() => {
    // Descriptions are written with the titles, and when the export window opens for clips that have none.
    const describing = Boolean(titleAgent) && (autoTitles || exportOpen)
    if (settingsOpen || !source || (!autoTitles && !requestedTitle && !describing) || !isTauri() || loading ||
      titleJob.current || importLock.current || titleError) return
    const revision = sourceRequest.current
    const keyOf = (clip: Clip) => `${revision}:${clip.id}:${clip.start}:${clip.end}`
    const needsTitle = (clip: Clip) => autoTitles && !clip.title && !clip.titleManuallyEdited && clip.id !== renaming &&
      !titledClips.current.has(keyOf(clip))
    const needsDescription = (clip: Clip) => describing && !clip.description && !describedClips.current.has(keyOf(clip))
    const clip = requestedTitle
      ? clips.find(clip => requestedTitle.sourceRevision === revision && clip.id === requestedTitle.id)
      : clips.find(clip => !clipLocked(clip.id) && (needsTitle(clip) || needsDescription(clip)))
    if (requestedTitle) setRequestedTitle(null)
    if (!clip) return
    const key = keyOf(clip)
    const wasRequested = Boolean(requestedTitle)
    const titleWanted = wasRequested || needsTitle(clip)
    titledClips.current.add(key)
    describedClips.current.add(key)
    titleJob.current = true
    const stale = () => revision !== sourceRequest.current ||
      (!wasRequested && !describing && localStorage.getItem(AUTO_TITLES_KEY) !== 'on')
    const generate = async () => {
      setTitleProgress('Preparing clip title…')
      let transcript = clip.captions?.cues.map(cue => cue.text).join(' ').trim()
      if (!transcript) {
        setTitleProgress('Transcribing clip for its title…')
        const progress = new Channel<CaptionProgress>()
        progress.onmessage = update => {
          if (!stale() && update.stage === 'downloading') {
            setTitleProgress(`Downloading speech model… ${Math.round(update.fraction * 100)}%`)
          }
        }
        const cues = await withSpeech('title', () => invoke<CaptionCue[]>('generate_captions', {
          request: { path: source.path, range: { start: clip.start, end: clip.end }, duration: source.duration, allowDownload: true },
          progress,
        }))
        transcript = cues.map(cue => cue.text).join(' ').trim()
      }
      if (stale()) return
      if (!transcript) {
        if (requestedTitle) setNotice('No speech detected in this clip.')
        return
      }
      let title: string | undefined
      let description = ''
      if (titleAgent) {
        setTitleProgress('Writing a title…')
        // An answer in the wrong shape gets one more try.
        for (let attempt = 0; attempt < 2 && !title; attempt++) {
          const raw = await invoke<string>('run_agent_search', {
            provider: titleAgent, quality: preferences.aiQuality, task: 'titles', prompt: buildTitlePrompt(transcript),
            model: titleAgent === 'opencode' ? preferences.aiModel || null : null,
          })
          if (stale()) return
          try {
            title = parseAgentTitle(raw)
            description = parseAgentDescription(raw)
          } catch (error) {
            if (!(error instanceof AgentFormatError) || attempt) throw error
          }
        }
      } else {
        const progress = new Channel<string>()
        progress.onmessage = status => { if (!stale()) setTitleProgress(status) }
        title = await invoke<string>('generate_title', { transcript, gpu: preferences.aiUseGpu, progress })
      }
      if (stale() || !title) return
      const finalTitle = title
      const finalDescription = description
      // A clip that already has a title only gets its description.
      setClips(items => items.map(item =>
        item.id === clip.id && item.start === clip.start && item.end === clip.end &&
        item.title === clip.title && item.titleManuallyEdited === clip.titleManuallyEdited
        ? {
          ...item,
          ...(titleWanted ? { title: finalTitle, titleManuallyEdited: undefined } : {}),
          ...(finalDescription && !item.description ? { description: finalDescription } : {}),
        } : item))
    }
    void generate().catch(error => {
      const text = titleAgent ? agentMessage(error, agentMeta(titleAgent).name) : message(error)
      if (stale()) return
      if (requestedTitle) {
        setNotice(text)
      } else if (text !== 'This video has no audio track to caption.') {
        setTitleError(`Automatic titles paused. ${text}`)
      }
    }).finally(() => {
      titleJob.current = false
      setTitleProgress('')
      if (!stale()) void refreshCaptionModel().catch(() => {})
    })
  }, [autoTitles, exportOpen, busy, captionsRunning, clips, loading, momentRunning, renaming, requestedTitle, settingsOpen, source, titleError, titleProgress, refreshCaptionModel, titleAgent, preferences.aiQuality, preferences.aiModel])

  const openCaptions = (key = captionKey) => {
    setRenaming(null)
    setCaptionsOpen(true)
    void refreshCaptionModel().catch(error => setCaptionStatus({ key, text: message(error) }))
  }

  const closeCaptions = useCallback(() => {
    setCaptionsOpen(false)
    requestAnimationFrame(() => document.getElementById('rail-captions')?.focus())
  }, [])

  const saveCaptions = useCallback((track: CaptionTrack) => {
    recordRapidEdit()
    if (selectedId === null) setDraftCaptions(current => ({ ...current, [captionKey]: track }))
    else setClips(items => items.map(clip => clip.id === selectedId ? { ...clip, captions: track } : clip))
    setCaptionStatus(current => current?.key === captionKey ? null : current)
  }, [selectedId, captionKey])

  const saveCaptionStyle = useCallback((style: CaptionStyle) => {
    if (currentCaptions) saveCaptions({ ...currentCaptions, style })
  }, [currentCaptions, saveCaptions])

  const updateDesign = (scope: DesignEntry['scope'], clipId: number | null,
    change: (items: DesignLayer[]) => DesignLayer[], typing?: string) => {
    if (musicSourceRevision !== sourceRequest.current || exportLock.current || importLock.current) return false
    const state = editorState.current
    const clip = state.clips.find(item => item.id === clipId)
    if (scope === 'local' && clipId !== null && !clip) return false
    const layers = scope === 'shared' ? state.sharedDesign : clipId === null ? state.draftDesign : clip?.design ?? []
    const next = change(layers)
    if (next === layers) return false
    if (typing) recordDesignTyping(typing)
    else recordEdit()
    if (scope === 'shared') setSharedDesign(next)
    else if (clipId === null) setDraftDesign(next)
    else setClips(items => items.map(item => item.id === clipId ? { ...item, design: next } : item))
    return true
  }
  const setClipSpeed = (rate: number) => {
    if (selectedId === null || exportLock.current || importLock.current || clipLocked(selectedId)) return
    const clip = clips.find(item => item.id === selectedId)
    if (!clip || clipRate(clip) === rate) return
    recordEdit()
    setClips(items => items.map(item => item.id === selectedId ? withRate(item, rate) : item))
  }
  const targetDesignScope = addSharedDesign ? 'shared' : 'local'
  const appendDesign = (layers: DesignLayer[], layer: DesignLayer) => (
    layers.length < DESIGN_MAX_LAYERS ? [...layers, layer] : layers
  )
  const addDesign = (kind: 'text' | 'shape') => {
    const layer = kind === 'text' ? createDesignLayer('text') : createDesignLayer('shape')
    if (!updateDesign(targetDesignScope, selectedId, layers => {
      if (layers.length >= DESIGN_MAX_LAYERS) return layers
      const selected = layers.findIndex(item => item.id === selectedLayerId && item.kind === 'text')
      if (kind !== 'shape' || selected < 0) return appendDesign(layers, layer)
      const { x, y, anchor } = layers[selected]
      return [...layers.slice(0, selected), { ...layer, x, y, anchor }, ...layers.slice(selected)]
    })) return undefined
    setSelectedDesignId(layer.id)
    return layer.id
  }
  const changeDesign = (entry: DesignEntry, next: DesignLayer) => {
    const typing = entry.layer.kind === 'text' && next.kind === 'text' && entry.layer.text !== next.text
    updateDesign(entry.scope, selectedId, layers => layers.map(layer => layer.id === next.id ? next : layer),
      typing ? `${entry.scope}:${selectedId}:${next.id}` : undefined)
  }
  const importImageDesign = async (file: File, replacing?: DesignImage) => {
    if (musicSourceRevision !== sourceRequest.current || exportLock.current || importLock.current) return
    const scope = replacing ? designEntries.find(entry => entry.layer.id === replacing.id)?.scope : targetDesignScope
    if (!scope) return
    const asset = await importDesignImage(file)
    const layer = createDesignLayer('image', asset)
    const updated = updateDesign(scope, selectedId, layers => {
      if (!replacing) return appendDesign(layers, layer)
      if (!layers.some(item => item.id === replacing.id && item.kind === 'image')) return layers
      return layers.map(item => item.id === replacing.id ? { ...item, ...asset } : item)
    })
    if (!updated) throw new Error('The original design target is unavailable. Choose an image again.')
    if (editorState.current.selectedId === selectedId) setSelectedDesignId(replacing?.id ?? layer.id)
  }
  /** Moves a layer made for one clip to "All clips", so it shows on every clip and edits to it update them all. */
  const shareDesign = (entry: DesignEntry) => {
    if (entry.scope !== 'local') return
    if (sharedDesign.length >= DESIGN_MAX_LAYERS) { setEditStatus('All clips already have the most design layers allowed.'); return }
    const moved = updateDesign('local', selectedId, layers => layers.filter(layer => layer.id !== entry.layer.id))
    if (!moved) return
    setSharedDesign(layers => layers.some(layer => layer.id === entry.layer.id) ? layers : [...layers, entry.layer])
    setEditStatus('Applied to all clips.')
  }
  const copyTextDesign = (entry: DesignEntry) => {
    const layer = entry.layer
    if (layer.kind !== 'text' || exportLock.current || importLock.current) return
    const updatedClips = clips.map(clip => {
      const current = clip.design ?? []
      const next = copyDesignText(current, layer)
      return next !== current ? { ...clip, design: next } : clip
    })
    const updatedRange = copyDesignText(draftDesign, layer)
    const count = updatedClips.filter((clip, index) => clip !== clips[index]).length
    if (!count && updatedRange === draftDesign) { setEditStatus('No new text copies were needed or could fit.'); return }
    recordEdit()
    setClips(updatedClips)
    setDraftDesign(updatedRange)
    const target = count ? `${count} clip${count === 1 ? '' : 's'}` : ''
    const rangeLabel = updatedRange !== draftDesign ? 'the current range' : ''
    setEditStatus(`Copied text to ${[target, rangeLabel].filter(Boolean).join(' and ')}.`)
  }

  const applyCaptionStyle = useCallback((style: CaptionStyle) => {
    if (exportLock.current || importLock.current) return false
    recordEdit()
    sharedCaptionStyle.current = style
    setClips(items => items.map(clip => restyleCaptionedClip(clip, style)))
    setDraftCaptions(items => Object.fromEntries(Object.entries(items).map(([key, track]) =>
      [key, track && { ...track, style }])))
    return true
  }, [])

  const runCaptionJob = async (targets: { key: string; range: Range; clip?: Clip; track?: CaptionTrack }[], action: 'editor' | 'clip' | 'stack') => {
    if (!source || !targets.length || importLock.current) return
    if (!targets.every(target => validRange(target.range, duration))) return
    // A second caption request waits for the first instead of being ignored.
    const waitRevision = sourceRequest.current
    while (captionJob.current) {
      await new Promise(resolve => setTimeout(resolve, 200))
      if (waitRevision !== sourceRequest.current) return
    }
    const job = { keys: new Set(targets.map(target => target.key)), cancelled: false }
    captionJob.current = job
    const request = sourceRequest.current
    const batch = action === 'stack'
    const statusKey = batch ? 'batch' : targets[0].key
    const stale = () => job.cancelled || request !== sourceRequest.current
    let saved = 0
    let empty = 0
    let noAudio = false
    const failures: string[] = []
    try {
      const model = captionModel ?? await refreshCaptionModel()
      if (stale()) return
      if (action !== 'editor' && !model.installed && !await confirm(
        `Download the ${Math.round(model.bytes / 1_000_000)} MB speech model to generate captions on this device?`,
        { title: 'Download caption model?', okLabel: 'Download & generate' },
      )) return
      if (action === 'editor' && targets[0].track?.cues.some(cue => cue.text.trim()) &&
        !await confirm('Generate a new transcript and replace the captions for this shot?', {
          title: 'Regenerate captions?', okLabel: 'Regenerate',
        })) return
      if (stale()) return
      setCaptionStatus(null)
      for (const [index, target] of targets.entries()) {
        if (stale()) break
        const position = { index, total: targets.length }
        setCaptionProgress({ stage: 'starting', ...position })
        const progress = new Channel<CaptionProgress>()
        progress.onmessage = update => {
          if (captionJob.current === job && !stale()) setCaptionProgress({ ...update, ...position })
        }
        try {
          const { start, end } = target.range
          const cues = await withSpeech('captions', () => stale() ? Promise.resolve([] as CaptionCue[])
            : invoke<CaptionCue[]>('generate_captions', {
              request: { path: source.path, range: { start, end }, duration: source.duration, allowDownload: !model.installed },
              progress,
            }))
          if (stale()) break
          if (!cues.length) { empty++; continue }
          const track: CaptionTrack = {
            style: target.track?.style ?? sharedCaptionStyle.current ?? { ...DEFAULT_CAPTION_STYLE, mode: 'highlight', font: 'Segoe UI' },
            cues: cues.map(cue => offsetCaption(cue, start)),
          }
          if (target.clip) {
            setClips(items => items.map(clip => clip.id === target.clip?.id ? { ...clip, captions: track } : clip))
          } else {
            setDraftCaptions(items => ({ ...items, [target.key]: track }))
          }
          saved++
        } catch (error) {
          if (stale()) break
          if (message(error) === 'This video has no audio track to caption.') {
            noAudio = true
            empty += targets.length - index
            break
          }
          failures.push(message(error))
          if (!model.installed && !await refreshCaptionModel().then(info => info.installed).catch(() => false)) break
        }
      }
      if (request !== sourceRequest.current) return
      if (batch) {
        const details = [`${saved} captioned`, empty ? `${empty} with no speech` : '', failures.length ? `${failures.length} failed` : '',
          job.cancelled ? 'Canceled' : saved + empty + failures.length < targets.length ? 'Batch stopped' : ''].filter(Boolean)
        setCaptionStatus({ key: statusKey, text: details.join(' · ') + (failures.length ? `. ${failures[0]}` : '') })
      } else if (failures.length || empty) {
        setCaptionStatus({ key: statusKey, text: failures[0] ?? (noAudio ? 'This video has no audio track to caption.' : 'No speech detected in this clip.') })
      }
    } catch (error) {
      if (!stale()) setCaptionStatus({ key: statusKey, text: message(error) })
    } finally {
      captionJob.current = null
      setCaptionProgress(null)
      if (request === sourceRequest.current) void refreshCaptionModel().catch(() => {})
    }
  }

  const generateCaptions = () => void runCaptionJob([{ key: captionKey, range, clip: selectedClip, track: activeCaptions }], 'editor')

  const cancelCaptions = useCallback(() => {
    const job = captionJob.current
    if (!job) return
    job.cancelled = true
    setCaptionProgress(current => current && { stage: 'canceling', index: current.index, total: current.total })
    if (speechOwner.current === 'captions') void invoke('cancel_captions').catch(() => {})
  }, [])

  const captionSeek = useCallback((position: number) => {
    video.current?.pause()
    seek(position)
  }, [seek])

  const captionPlayhead = useCallback(() => video.current?.currentTime ?? range.start, [range.start])

  const playSequence = () => {
    if (!source || !validRange(range, duration) || !sequenceKey) return
    video.current?.pause()
    musicPlayer.current?.pause()
    setNotice('')
    void sequence.play({
      path: source.path, range, segments: previewSegments, captions: currentCaptions, music: activeMusic,
      musicPath, muted, bookends, options: { format, framing, position },
      startAtSource: activeTime(),
    })
  }

  const toggleSequence = () => {
    if (sequence.preparing) {
      closeClipPreview()
      return
    }
    const player = sequence.player.current
    if (!player) return
    if (player.paused) void player.play().catch(error => setNotice(message(error)))
    else player.pause()
  }

  const togglePlay = () => {
    if (sequenceActive) {
      toggleSequence()
      return
    }
    if (sequenceKey && validRange(range, duration) && !loading) {
      playSequence()
      return
    }
    const player = video.current
    if (!player || !source || loading) return
    if (!player.paused) {
      player.pause()
      return
    }
    const from = player.currentTime
    const saved = selectedId === 0 ? exportBatch?.ranges.find(clip => clip.id === 0) : clips.find(clip => clip.id === selectedId)
    const reviewed = reviewIndex === null ? undefined : sections[reviewIndex]
    const previewed = saved ?? reviewed ?? playingMoment.current
    const playingSection = previewed?.start === range.start && previewed.end === range.end

    if (player.ended || (playingSection && from >= range.end - 0.005) || (!playingSection && from >= duration - 0.005)) {
      seek(playingSection ? range.start : 0)
    } else if (playingSection && from < range.start) {
      seek(range.start)
    }

    playUntil.current = playingSection ? range.end : null
    void player.play().catch(error => {
      if (error?.name !== 'AbortError') setNotice(message(error))
    })
  }

  const playMusicMix = () => {
    if (sequenceActive || sequenceKey) {
      togglePlay()
      return
    }
    const player = video.current
    if (!player) return
    if (!player.paused) {
      player.pause()
      return
    }
    if (player.currentTime < range.start || player.currentTime >= range.end - 0.005) seek(range.start)
    playUntil.current = range.end
    void player.play().catch(error => {
      if (error?.name !== 'AbortError') setNotice(message(error))
    })
  }

  const seekPlayback = (offset: number) => {
    const player = sequence.player.current
    if (player && player.readyState > 0) {
      player.seek(player.currentTime + offset)
    } else if (!sequence.preparing) seek(toSource(toView(playbackClock.get()) + offset))
  }

  function stopMomentSearch() {
    const job = momentJob.current
    if (!job || job.canceled) return
    job.canceled = true
    setMomentStopping(true)
    setMomentStatus('Stopping clip search…')
    if (job.transcribing) cancelSpeech('moments')
    if (job.agent) void invoke('cancel_agent_job').catch(() => {})
    // Wake any step still waiting in line for the speech engine.
    job.stop()
  }

  const clearMoments = () => {
    if (momentRunning) return
    setMoments([])
    setMomentPicks(new Set())
    setMomentStatus('')
    setMomentProgress(null)
    playingMoment.current = null
    // Forget earlier AI choices so the next Find is a fresh pass. Transcripts
    // stay cached because listening to the video again is slow and unnecessary.
    if (momentCache.current.revision === sourceRequest.current) momentCache.current.matches.clear()
  }

  const searchMoments = async (request: string, maximum: number, maxResults: number) => {
    if (!source || momentJob.current || importLock.current) return
    const limit = momentLimit(request, maximum)
    // "from 5 hours", "between 20 and 40 minutes": only that part of the video is searched.
    const timeWindow = momentWindow(request, source.duration)
    const topic = momentRequest(timeWindow?.rest ?? request)
    const searchRange: Range = timeWindow && 'range' in timeWindow ? timeWindow.range : { start: 0, end: source.duration }
    const searchSpan = searchRange.end - searchRange.start
    const fraction = (time: number) => Math.min(1, Math.max(0, (time - searchRange.start) / searchSpan))
    // An assistant is used only after the user agreed to send it transcript text.
    const agentId = preferences.aiProvider !== 'local' && preferences.aiConsent[preferences.aiProvider] ? preferences.aiProvider : null
    const agentName = agentId ? agentMeta(agentId).name : ''
    setAgentIssue(null)
    setMomentQuery(request)
    if (timeWindow && 'error' in timeWindow) {
      setMomentStatus(timeWindow.error)
      return
    }
    if (!Number.isFinite(limit) || limit < 0.05 || limit > 120 ||
      !Number.isInteger(maxResults) || maxResults < 1 || maxResults > MAX_CLIPS) {
      setMomentStatus('Choose a valid clip length and number of suggestions.')
      return
    }
    const revision = sourceRequest.current
    let stopNow = () => {}
    const stopped = new Promise<void>(resolve => { stopNow = resolve })
    const job = { canceled: false, transcribing: false, agent: false, stop: stopNow }
    momentJob.current = job
    setMomentRunning(true)
    setMomentProgress(null)
    setMomentStatus(timeWindow ? `Getting ready to search ${stamp(searchRange.start)}–${stamp(searchRange.end)}…` : 'Getting ready to find clips…')
    // Load the on-device model while the video is being transcribed, so the first picks don't wait for it.
    if (!agentId) void invoke('prepare_language_model', { gpu: preferences.aiUseGpu, progress: new Channel<string>() }).catch(() => {})
    const current = () => sourceRequest.current === revision
    const active = () => current() && !job.canceled
    const videoRange = searchRange
    if (momentCache.current.revision !== revision) {
      momentCache.current = { revision, batches: [], matches: new Map() }
    }
    const { batches: cache, matches } = momentCache.current
    const known: typeof cache = []
    const addKnown = (range: Range, track?: CaptionTrack) => {
      if (!track?.cues.some(cue => cue.text.trim())) return
      // Edited captions can cover only part of a clip. Scan the rest for speech.
      for (const cue of track.cues) {
        if (cue.text.trim() && cue.start >= range.start && cue.end <= range.end) {
          known.push({ range: cue, cues: [cue] })
        }
      }
    }
    for (const clip of clips) addKnown(clip, clip.captions)
    addKnown(videoRange, draftCaptions.range)
    for (const section of sections) addKnown(section, draftCaptions[`section-${section.start}-${section.end}`])
    // The whole range is searched before the list is final, so the best picks
    // can come from anywhere in it, not just from the first minutes. Confident
    // picks (the model chose the same excerpt both ways) rank above likely ones,
    // and a stronger pick above a weaker one, so a search never comes back
    // empty-handed just because the small model hesitated.
    const found: Moment[] = []
    const pool: { moment: Moment; confident: boolean; strength: number }[] = []
    const better = (a: { confident: boolean; strength: number }, b: { confident: boolean; strength: number }) =>
      a.confident !== b.confident ? a.confident : a.strength > b.strength
    const leftovers: Moment[] = []
    const askGroup = async (group: Moment[]) => {
      const excerpts = group.map(item => item.text)
      const key = JSON.stringify([topic, excerpts])
      let match = matches.get(key)
      if (match === undefined) {
        const progress = new Channel<string>()
        progress.onmessage = () => { if (active()) setMomentStatus('Preparing Find Clips for first use…') }
        match = await invoke<MomentPick>('select_moment', { request: topic, excerpts, gpu: preferences.aiUseGpu, progress })
        if (matches.size >= 500) matches.clear()
        matches.set(key, match)
      }
      const picked = match.index === null ? undefined : group[match.index]
      leftovers.push(...group.filter(item => item !== picked))
      if (active() && picked) {
        // Stretched candidates can span a batch boundary, so a pick that repeats
        // footage already suggested replaces it only if it is the stronger one.
        const entry = { moment: picked, confident: match.confident, strength: match.strength ?? 0 }
        const clash = pool.filter(item => rangesOverlap(item.moment, picked))
        if (!clash.length || clash.every(item => better(entry, item))) {
          for (const item of clash) pool.splice(pool.indexOf(item), 1)
          pool.push(entry)
          publish()
        }
      }
    }
    // With an installed assistant, the video is transcribed in chunks and each
    // finished chunk is handed to the assistant in the background while the next
    // one is still being transcribed. Picks merge into the list as they arrive.
    let agentError: unknown = null
    let thinking = false
    let pending: CaptionCue[] = []
    let chunkStart = 0
    let fresh = false
    let chain: Promise<void> = Promise.resolve()
    const picked: Moment[] = []
    const agentStatus = (phase: string) => ({ phase, target: maxResults, detail: thinking ? 'picking the best' : undefined })
    const askChunk = async (id: AgentId, cues: CaptionCue[]) => {
      if (!active() || agentError !== null) return
      thinking = true
      job.agent = true
      try {
        for (const part of windowCues(cues)) {
          if (!active()) return
          const prompt = buildAgentPrompt({ cues: part, request: topic, limit, count: maxResults })
          let clips: Moment[] | undefined
          // An assistant that answers in the wrong shape gets one more try.
          for (let attempt = 0; attempt < 2 && !clips; attempt++) {
            const raw = await invoke<string>('run_agent_search', {
              provider: id, quality: preferences.aiQuality, model: id === 'opencode' ? preferences.aiModel || null : null, prompt, task: 'clips',
            })
            if (!active()) return
            try {
              clips = parseAgentClips(raw, part, limit, maxResults)
            } catch (error) {
              if (!(error instanceof AgentFormatError) || attempt) throw error
            }
          }
          picked.push(...(clips ?? []))
        }
        if (!active()) return
        found.length = 0
        found.push(...pickBest(picked, maxResults))
        publish()
      } catch (error) {
        agentError ??= error
      } finally {
        thinking = false
        job.agent = false
      }
    }
    // Calls take turns, so the assistant works on one chunk at a time.
    const dispatchChunk = (id: AgentId, until: number) => {
      const cues = pending
      // Keep the last minute so a thought on the boundary is seen whole next time.
      pending = pending.filter(cue => cue.start >= until - 60)
      chunkStart = until
      fresh = false
      chain = chain.then(() => askChunk(id, cues))
    }
    const reportAgentError = (error: unknown) => {
      const text = typeof error === 'string' ? error : ''
      if (text === AGENT_CANCELED) return
      if (text === AGENT_SIGNED_OUT && agentId) {
        setAgentIssue(agentId)
        setMomentStatus(`${agentName} needs you to sign in again.`)
      } else {
        // The sign-in may be what broke, so offer to reconnect right here.
        if (agentId) setAgentIssue(agentId)
        setMomentStatus(`${agentName} couldn’t finish. ${agentMessage(error, agentName)} Try again, reconnect it below, or switch to This device in Settings.`)
      }
    }
    const publish = () => {
      const shown = agentId ? found.slice(0, maxResults)
        : [...pool].sort((a, b) => better(a, b) ? -1 : better(b, a) ? 1 : a.moment.start - b.moment.start).slice(0, maxResults).map(item => item.moment)
      setMoments(shown)
      setMomentPicks(new Set(shown.map(item => `${item.start}:${item.end}`)))
    }
    try {
      if (!active()) return
      const missing = missingTranscriptRanges(videoRange, [...known, ...cache].map(batch => batch.range))
      if (agentId ? !await confirmSpeechDownload(!missing.length) : !await confirmTitleDownload(false, !missing.length, true)) return
      if (!active()) return
      setMoments([])
      setMomentPicks(new Set())
      // Each stretch of speech costs an audio extraction and a speech-model run, so
      // it is heard in blocks of several batches instead of one batch at a time.
      const LISTEN_SECONDS = MOMENT_BATCH_SECONDS * 6
      const blockOf = (time: number) => searchRange.start + Math.floor((time - searchRange.start) / LISTEN_SECONDS) * LISTEN_SECONDS
      const heard = new Map<number, Promise<void>>()
      let focus = searchRange.start
      let listening = 0
      const listenTo = (blockStart: number) => {
        const done = heard.get(blockStart)
        if (done) return done
        const block = { start: blockStart, end: Math.min(blockStart + LISTEN_SECONDS, searchRange.end) }
        const gaps = missing.filter(gap => rangesOverlap(gap, block)).map(gap => ({
          start: Math.max(gap.start, block.start), end: Math.min(gap.end, block.end),
        })).filter(gap => gap.end - gap.start >= 0.05)
        const turn = (async () => {
          for (const gap of gaps) {
            if (!active()) return
            listening++
            job.transcribing = true
            const listeningStatus = () => agentId ? agentStatus(`Listening ${stamp(gap.start)}–${stamp(gap.end)}`) : 'Listening for moments in this part of the video…'
            if (blockStart === focus) setMomentStatus(listeningStatus())
            try {
              const progress = new Channel<CaptionProgress>()
              progress.onmessage = update => {
                if (!active() || blockStart !== focus) return
                if (update.stage === 'downloading') setMomentStatus(`Downloading speech tools · ${Math.round(update.fraction * 100)}%`)
                else if (update.stage === 'transcribing') {
                  setMomentStatus(listeningStatus())
                  setMomentProgress(previous => Math.max(previous ?? 0, fraction(gap.start + (gap.end - gap.start) * update.fraction * (agentId ? 1 : 0.8))))
                }
              }
              const result = await Promise.race([
                withSpeech('moments', () => active()
                  ? invoke<CaptionCue[]>('generate_captions', {
                    request: { path: source.path, range: gap, duration: source.duration, allowDownload: true }, progress,
                  })
                  : Promise.resolve([] as CaptionCue[])),
                stopped.then(() => [] as CaptionCue[]),
              ])
              if (!active()) return
              cache.push({ range: gap, cues: result.map(cue => offsetCaption(cue, gap.start)) })
              setTranscriptRevision(revision => revision + 1)
            } finally {
              job.transcribing = --listening > 0
            }
          }
        })()
        heard.set(blockStart, turn)
        return turn
      }
      chunkStart = searchRange.start
      for (let start = searchRange.start; start < searchRange.end && active() && agentError === null; start += MOMENT_BATCH_SECONDS) {
        const batch = { start, end: Math.min(start + MOMENT_BATCH_SECONDS, searchRange.end) }
        const status = () => agentId
          ? agentStatus(`Reading ${stamp(batch.start)}–${stamp(batch.end)} of ${stamp(searchRange.end)}`)
          : { phase: `Searching ${stamp(batch.start)}–${stamp(batch.end)} of ${stamp(searchRange.end)}`, target: maxResults }
        setMomentStatus(status())
        setMomentProgress(fraction(start))
        const cues = known.filter(item => item.range.start >= batch.start && item.range.start < batch.end).flatMap(item => item.cues)
        const includeGenerated = (generated: CaptionCue[]) => {
          const existing = cues.slice()
          cues.push(...generated.filter(cue => !existing.some(saved => rangesOverlap(saved, cue))))
        }
        // Speech is heard a block at a time, and the next block is heard while the
        // model is still choosing from this one, so neither waits for the other.
        focus = blockOf(start)
        await listenTo(focus)
        if (!active()) break
        if (!agentId && blockOf(start) + LISTEN_SECONDS < searchRange.end) void listenTo(blockOf(start) + LISTEN_SECONDS).catch(() => {})
        for (const cached of cache) {
          if (rangesOverlap(cached.range, batch)) includeGenerated(cached.cues.filter(cue => cue.start >= batch.start && cue.start < batch.end))
        }
        if (!active()) break
        setMomentStatus(status())
        const unique = [...new Map(cues.map(cue => [`${cue.start}:${cue.end}`, cue])).values()].sort((a, b) => a.start - b.start)
        if (agentId) {
          if (unique.length) { pending.push(...unique); fresh = true }
          if (fresh && (batch.end - chunkStart >= AGENT_CHUNK_SECONDS || batch.end >= searchRange.end)) dispatchChunk(agentId, batch.end)
          continue
        }
        const candidates = momentCandidates(unique, { ...batch, end: Math.min(searchRange.end, batch.end + limit) }, limit)
          .filter(candidate => momentWorthy(candidate.text))
        for (let index = 0; index < candidates.length && active(); index += 4) {
          const group = candidates.slice(index, index + 4)
          await askGroup(group)
          if (active()) {
            setMomentStatus(status())
            setMomentProgress(fraction(batch.start + (batch.end - batch.start) * (0.8 + 0.2 * Math.min(1, (index + 4) / candidates.length))))
          }
        }
      }
      if (agentId) {
        if (fresh && active() && agentError === null) dispatchChunk(agentId, searchRange.end)
        setMomentProgress(1)
        setMomentStatus(agentStatus('Finishing'))
        await chain
      }
      // The model picks one excerpt per group of four, so a short video can
      // run out of groups before reaching the requested count. Ask again about
      // the candidates it passed over until the count is met or none are left.
      for (let pass = 0; pass < 3 && !agentId && active() && pool.length < maxResults; pass++) {
        const remaining = leftovers.filter(item => !pool.some(chosen => rangesOverlap(chosen.moment, item)))
        leftovers.length = 0
        if (remaining.length < 2) break
        setMomentStatus({ phase: 'Looking for more', target: maxResults })
        for (let index = 0; index < remaining.length && active() && pool.length < maxResults; index += 4) {
          await askGroup(remaining.slice(index, index + 4))
        }
      }
      const total = Math.min(maxResults, agentId ? found.length : pool.length)
      if (agentError !== null) { if (active()) reportAgentError(agentError) }
      else if (active()) setMomentStatus(total ? `Review ${total} suggested ${total === 1 ? 'moment' : 'moments'}.` : 'No matching moments found. Try another quick search or a shorter description.')
    } catch (error) {
      if (active()) setMomentStatus(message(error) === 'This video has no audio track to caption.'
        ? 'This video has no audio to search.' : 'Find Clips couldn’t finish. You can retry or review the suggestions already found.')
    } finally {
      if (current() && job.canceled) setMomentStatus('Search stopped. Suggestions found so far are kept.')
      momentJob.current = null
      setMomentRunning(false)
      setMomentStopping(false)
      setMomentProgress(null)
      if (current()) void refreshCaptionModel().catch(() => {})
    }
  }

  // Find clips no longer waits for captions or titles: the speech engine
  // queue lets them all run side by side.
  const requestSearch = (request: string) => {
    if (searchFolder) {
      if (!folderSearch && !momentRunning) {
        setMomentQuery(request)
        setFolderSearch({ request, limit: momentLength, total: momentCount })
      }
      return
    }
    void searchMoments(request, momentLength, momentCount)
  }

  const previewMoment = (moment: Moment) => {
    const player = video.current
    playingMoment.current = moment
    setSelectedId(null)
    setReviewIndex(null)
    setRange(moment)
    revealTimelineTime(moment.start)
    seek(moment.start)
    playUntil.current = moment.end
    if (player) void player.play().catch(error => {
      if (error?.name !== 'AbortError') setNotice(message(error))
    })
  }

  const addMoment = (moment: Moment) => {
    if (exportLock.current || importLock.current || clips.length >= MAX_CLIPS) return
    const id = nextId.current++
    const style = sharedCaptionStyle.current ?? DEFAULT_CAPTION_STYLE
    recordEdit()
    setClips(items => items.length >= MAX_CLIPS || items.some(clip => clip.start === moment.start && clip.end === moment.end)
      ? items : [...items, { id, start: moment.start, end: moment.end, segments: [{ start: moment.start, end: moment.end }], captions: { style, cues: moment.cues } }])
  }

  const editBoundary = (side: keyof Range, value: number, original = range) => {
    if (selectedLocked) return false
    const next = moveBoundary(original, side, value, duration)
    if (!next) {
      setNotice('Enter a time inside the video.')
      return false
    }
    setRange(next)
    // The handle stops short of the other one instead of pushing it, so say where it went.
    setNotice(Math.abs(next[side] - value) > 0.0005
      ? `${side === 'start' ? 'In' : 'Out'} can’t be closer than ${MIN_RANGE} s to ${side === 'start' ? 'Out' : 'In'}, so it was set to ${stamp(next[side], true)}.`
      : '')
    return true
  }

  const setFramePosition = (next: FramePosition) => {
    setPositions(current => ({ ...current, [format]: next }))
  }

  // Moves the picture so the speaker's face is in the middle of the frame. The position is
  // shared by every clip, so it looks at the selected clip, or the video's range if none is selected.
  const centerOnSpeaker = async () => {
    if (!source || !canPosition || speakerJob.current) return
    const span = selectedClip ? { start: selectedClip.start, end: selectedClip.end }
      : validRange(range, duration) ? { ...range } : { start: 0, end: duration }
    const revision = sourceRequest.current
    const job = { id: crypto.randomUUID(), ready: false, canceled: false }
    speakerJob.current = job
    setSpeakerProgress({ percent: 0, canceling: false })
    setNotice('')
    const progress = new Channel<number>()
    progress.onmessage = percent => {
      if (speakerJob.current !== job) return
      if (!job.ready) {
        job.ready = true
        if (job.canceled) sendSpeakerCancellation(job.id)
      }
      if (!job.canceled) setSpeakerProgress({ percent, canceling: false })
    }
    try {
      const face = await invoke<{ x: number; y: number } | null>('find_speaker', { path: source.path, span, jobId: job.id, progress })
      if (job.canceled || revision !== sourceRequest.current) return
      if (!face) {
        setNotice('No face was found to center on. Drag the picture to place it yourself.')
        return
      }
      recordEdit(true)
      // Following a face only means something when the picture is cropped, so Fit becomes Fill.
      setFraming('fill')
      setPositions(current => ({
        ...current,
        [format]: positionOnFace(face, activeFormat.aspect, previewAspect, 'fill', current[format]),
      }))
      setEditStatus('Centered the frame on the speaker for every clip.')
    } catch (error) {
      if (!job.canceled && revision === sourceRequest.current) setNotice(message(error))
    } finally {
      speakerJob.current = null
      setSpeakerProgress(null)
    }
  }

  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!canPosition || event.button !== 0) return
    const { width, height } = event.currentTarget.getBoundingClientRect()
    frameDrag.current = {
      x: event.clientX, y: event.clientY, travel: frameTravel(width, height, previewAspect, framing), position,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setPanning(true)
  }

  const movePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = frameDrag.current
    if (!canPosition || !start || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    setFramePosition(panPosition(start.position, start.travel, event.clientX - start.x, event.clientY - start.y))
  }

  const endPan = () => {
    frameDrag.current = null
    setPanning(false)
  }

  const resetRange = () => {
    setSelectedId(null)
    setReviewIndex(null)
    setRange({ start: 0, end: duration })
    setNotice('')
  }

  const resetTimeline = () => {
    if (!source || loading) return
    if (selectedId !== null || reviewIndex !== null || range.start !== 0 || range.end !== duration) recordEdit()
    video.current?.pause()
    musicPlayer.current?.pause()
    playUntil.current = null
    playingMoment.current = null
    setPlaying(false)
    setClipPreview(null)
    setClipActions(null)
    setCaptionsOpen(false)
    setSelectedDesignId(null)
    resetRange()
    seek(0, false)
    timelinePanned.current = false
    wheelZoomAccum.current = 0
    setTimelineZoom(1)
    setTimelineStart(0)
    setEditStatus('Timeline reset.')
  }

  // A new selection on the joined ruler must not restore footage hidden between its endpoints.
  const selectedParts = () => compact ? keptParts({ id: 0, ...range }, joined, duration) : [{ ...range }]
  const addMarkAt = (at: number) => {
    if (!source || loading) return
    const next = addMark(marks, Math.max(0, Math.min(duration, at)))
    if (next === marks) { setEditStatus('There is already a marker here.'); return }
    recordEdit()
    setMarks([...next])
    setEditStatus('Marker added.')
  }
  const removeMarkId = (id: string) => {
    const next = removeMark(marks, id)
    if (next === marks) return
    recordEdit()
    setMarks([...next])
    setEditStatus('Marker removed.')
  }
  const renameMark = (id: string, label: string) => {
    const next = updateMark(marks, id, { label })
    if (next === marks) return
    recordEdit()
    setMarks([...next])
  }
  const clearAllMarks = () => {
    if (!marks.length) return
    recordEdit()
    setMarks([])
    setEditStatus('Markers cleared.')
  }
  const stepMarkFrom = (back: boolean) => {
    const found = stepMark(marks.filter(mark => markShown(mark.at)), activeTime(), back)
    if (found) seek(found.at)
    else setEditStatus(back ? 'No marker before the playhead.' : 'No marker after the playhead.')
  }
  const addClip = () => {
    if (selectedLocked) return
    if (!validRange(range, duration)) return
    if (captionJob.current?.keys.has(captionKey)) return
    if (clips.length >= MAX_CLIPS) {
      setNotice(`A batch can contain up to ${MAX_CLIPS} clips.`)
      return
    }
    const segments = selectedParts()
    if (!segments.length) return
    recordEdit()
    const clip = { start: segments[0].start, end: segments[segments.length - 1].end, segments, id: nextId.current++,
      captions: activeCaptions, design: localDesign }
    setClips(items => [...items, clip])
    // The range's text now belongs to the saved clip; do not leak it onto the
    // next clip edited from an unrelated range.
    if (selectedId === null) setDraftDesign([])
    setSelectedDesignId(null)
    setSelectedId(null)
    setReviewIndex(null)
    setNotice('')
    setEditStatus('Added clip.')
  }

  // Explicit update lives in the clip's actions menu, so the main commit
  // button always adds a new clip and never silently overwrites one.
  const updateClip = (clip: Clip) => {
    if (clipLocked(clip.id) || !validRange(range, duration)) return
    const segments = selectedParts()
    if (!segments.length) return
    recordEdit()
    setClips(items => items.map(item => item.id === clip.id ? {
      ...item, start: segments[0].start, end: segments[segments.length - 1].end, segments, captions: captionSlice(item.captions, range),
    } : item))
    setSelectedId(null)
    setNotice('')
  }

  // Cuts the dead air and filler words out of clips, using the words already heard.
  // The clip stays one object: what remains becomes its segments, so it exports joined.
  const tightenClips = (targets: Clip[]) => {
    const planned = targets.filter(clip => !clipLocked(clip.id)).map(clip => {
      const cuts = clipSegments(clip).flatMap(segment => findCuts(transcript, segment))
      return { clip, cuts, next: cuts.length ? withSegments(clip, removeCuts(clipSegments(clip), cuts), duration) : null }
    })
    const changed = planned.filter((plan): plan is typeof plan & { next: Clip } => plan.next !== null)
    if (!changed.length) {
      setNotice(planned.some(plan => wordsIn(transcript, plan.clip).length)
        ? 'No long pauses or filler words to remove.'
        : 'MiniVidCut needs to hear the words first. Show what is said on the timeline, or let captions finish, then try again.')
      return
    }
    recordEdit()
    video.current?.pause()
    stopSequence()
    setClipPreview(null)
    const byId = new Map(changed.map(plan => [plan.clip.id, { ...plan.next, transcriptEdited: true }]))
    setClips(items => items.map(item => byId.get(item.id) ?? item))
    setSelectedId(null)
    setNotice('')
    const removed = changed.reduce((total, plan) => total + cutTotal(plan.cuts), 0)
    setEditStatus(`Removed ${removed.toFixed(1)}s of pauses and fillers from ${changed.length} ${changed.length === 1 ? 'clip' : 'clips'}. Undo brings them back.`)
  }

  const reviewSection = (parts: Range[], index: number) => {
    const section = parts[index]
    if (!section) return
    video.current?.pause()
    setRange(section)
    setSelectedId(null)
    setReviewIndex(index)
    revealTimelineTime(section.start)
    seek(section.start)
  }

  const splitParts = (parts: Range[] | null, selectLast = false) => {
    if (selectedLocked) return
    setMomentsOpen(false)
    if (captionJob.current?.keys.has(captionKey)) return
    if (!parts || parts.length < 2) {
      setNotice(parts ? 'Choose an interval shorter than the trim range.' : 'Choose a longer interval to create at most 100 sections.')
      return
    }
    recordEdit()
    if (splitMode === 'mark') {
      if (activeCaptions) setDraftCaptions(current => ({
        ...current,
        ...Object.fromEntries(parts.map(part => [`section-${part.start}-${part.end}`, captionSlice(activeCaptions, part)])),
      }))
      setSections(parts)
      reviewSection(parts, 0)
      setNotice('')
      return
    }
    const replaced = clips.findIndex(clip => clip.id === selectedId)
    if (parts.length + clips.length - (replaced < 0 ? 0 : 1) > MAX_CLIPS) {
      setNotice(`This would exceed ${MAX_CLIPS} clips. Choose a longer interval or a smaller range.`)
      return
    }
    const added = parts.map((part, index) => {
      const original = clips[replaced]
      const title = original?.title
      return { ...part, segments: [{ ...part }], id: nextId.current++, title: title ? `${title} - Part ${index + 1}` : undefined,
        captions: captionSlice(activeCaptions, part), design: localDesign, music: original?.music, bookends: original?.bookends }
    })
    setClips(replaced < 0 ? [...clips, ...added] : [...clips.slice(0, replaced), ...added, ...clips.slice(replaced + 1)])
    if (replaced < 0) setDraftDesign([])
    setSections([])
    setReviewIndex(null)
    setNotice('')
    if (selectLast) selectClip(added[added.length - 1])
    else setSelectedId(null)
  }

  const splitAtPlayhead = () => {
    setMomentsOpen(false)
    const at = activeTime()
    const first = { start: range.start, end: at }
    const second = { start: at, end: range.end }
    if (!validRange(first, duration) || !validRange(second, duration)) {
      setNotice('Move the playhead inside the trim range before splitting.')
      return
    }
    splitParts([first, second], true)
  }

  const selectClip = (clip: Clip) => {
    setClipPreview(null)
    playingMoment.current = null
    setClipActions(null)
    video.current?.pause()
    setRange({ start: clip.start, end: clip.end })
    setSelectedId(clip.id)
    setReviewIndex(null)
    revealTimelineTime(clip.start)
    seek(clip.start)
  }

  const jumpToDesign = ({ scope, clipId, layer }: ProjectLayerEntry) => {
    if (scope === 'shared') {
      setSelectedDesignId(layer.id)
      return
    }
    if (clipId !== null) {
      const clip = clips.find(item => item.id === clipId)
      if (!clip) return
      selectClip(clip)
    } else {
      video.current?.pause()
      setSelectedId(null)
      setReviewIndex(null)
    }
    setSelectedDesignId(layer.id)
  }

  // Captions are written automatically; this only opens them for editing, where the one
  // Regenerate action lives.
  const captionClip = (clip: Clip) => {
    selectClip(clip)
    openCaptions(`clip-${clip.id}`)
  }

  const trimSection = () => {
    if (!canTrim) return
    recordEdit()
    // Joined selections may straddle hidden source footage. Only cut the visible pieces.
    const cuts = compact ? selectedParts() : [range]
    const next = cuts.reduce<Range[]>((remaining, cut) => deleteFromRanges(remaining, cut), keptRanges)
    const total = keptDuration(next)
    const removed = keptDuration(keptRanges) - total
    setKeptRanges(next)
    setSelectedId(null)
    setReviewIndex(null)
    setRange({ start: next[0]?.start ?? 0, end: next.at(-1)?.end ?? 0 })
    setDraftCaptions(current => {
      const updated = { ...current }
      for (const key of Object.keys(updated)) if (key.startsWith('section-')) delete updated[key]
      return updated
    })
    setNotice('')
    video.current?.pause()
    seek(next[0]?.start ?? 0, false)
    setEditStatus(next.length
      ? `Removed ${stamp(removed)}. ${stamp(total)} of video kept.`
      : 'Removed the selection. Nothing left to keep.')
  }

  const renameClip = (id: number, title: string) => {
    if (clipLocked(id)) return
    const cleaned = title.trim()
    recordEdit()
    setClips(items => items.map(clip => clip.id === id
      ? { ...clip, title: cleaned || undefined, titleManuallyEdited: true } : clip))
    setRenaming(null)
  }

  const startClipEdgeDrag = (event: ReactPointerEvent, clip: Clip, side: 'start' | 'end') => {
    if (!source || loading || selectedLocked || busy || event.button !== 0 || !track.current) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    video.current?.pause()
    const rect = track.current.getBoundingClientRect()
    const pointer = timelineTime(visibleTime.start, visibleTime.span, (event.clientX - rect.left) / rect.width)
    if (compact) setDragRanges(joined)
    clipEdgeDrag.current = { clip, side, axisPointer: pointer, value: toView(clip[side]), recorded: false }
    seek(clip[side])
  }

  const moveClipEdgeDrag = (event: ReactPointerEvent) => {
    const drag = clipEdgeDrag.current
    if (!drag || busy || !track.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    const rect = track.current.getBoundingClientRect()
    const pointer = timelineTime(visibleTime.start, visibleTime.span, (event.clientX - rect.left) / rect.width)
    const raw = toSource(snapView(drag.value + pointer - drag.axisPointer, drag.clip.id, event.altKey))
    const value = Math.max(0, Math.min(duration, raw))
    const next = resizeClipEdge(drag.clip, drag.side, value, duration)
    if (!next) return
    if (!drag.recorded) {
      recordEdit()
      drag.recorded = true
    }
    const updated = { ...next, captions: captionSlice(next.captions, next) }
    setClips(items => items.map(clip => clip.id === next.id ? updated : clip))
    setRange({ start: next.start, end: next.end })
    seek(value)
  }

  const exportVideos = async (includeWhole: boolean, picked: Clip[]) => {
    if (!source || exportLock.current || importLock.current || fileDialog.current) return
    if (!clips.length && sections.length) return
    // A ripple-deleted video is one edited timeline, not a set of separate
    // clips. Export it as a single file containing every kept range.
    const editedClip: Clip = {
      id: 0,
      start: 0,
      end: keptDuration(keptRanges),
      segments: keptRanges.map(part => ({ ...part })),
      title: 'Edited video',
      captions: captionsForKept(draftCaptions.range, keptRanges),
      design: draftDesign,
    }
    // Footage deleted from the video is left out of the clips too. A clip with a deletion in the
    // middle closes up into one file, with its captions moved along, like the edited video does.
    const closedUp = new Set<number>()
    const skipped: string[] = []
    const fromClips: Clip[] = picked.flatMap(clip => {
      const prepared = prepareClipExport(clip, keptRanges, duration, hasKeptEdit)
      if (!prepared) { skipped.push(clip.title || 'A clip'); return [] }
      if (prepared.joined) closedUp.add(clip.id)
      return [prepared.clip]
    })
    const batch: Clip[] = clips.length ? fromClips
      : includeWhole ? [hasKeptEdit ? editedClip : { ...range, id: 0, captions: activeCaptions, design: draftDesign }] : []
    if (!batch.length) return
    /** One file made of several ranges joined together, rather than one file per range. */
    const isJoined = (clip: Clip) => (hasKeptEdit && !clips.length && clip.id === 0) || closedUp.has(clip.id)
    const options = { format: draftFormat, framing: draftFraming, position: positions[draftFormat], quality: draftQuality, levelAudio: preferences.levelAudio }
    if (!batch.every(clip => validRange(clip, duration))) return
    exportLock.current = true
    setNotice(skipped.length ? `${skipped.join(', ')} ${skipped.length === 1 ? 'is' : 'are'} entirely inside deleted video, so ${skipped.length === 1 ? 'it was' : 'they were'} left out.` : '')
    setEditStatus('')
    cancelRequested.current = false
    exportReady.current = null
    pendingFileCancels.current = []
    const request = ++exportRequest.current
    let started = false
    // True when this export's files are also being uploaded to YouTube.
    let publishing = false
    // The files exist only to be uploaded (and deleted afterwards), not to be kept.
    const stagedOnly = publisher.publishOnly
    const streamed = publisher.streams
    const overlays: string[] = []
    try {
      // Clips made only to be uploaded go to a temporary folder, so nobody is asked where to save them.
      const folder = publisher.publishOnly ? await invoke<string>('youtube_stage_folder')
        : exportFolder || await open({ directory: true, title: 'Choose where to save your clips' })
      if (!folder) return
      started = true
      // Each source segment becomes one FFmpeg file, but the UI keeps one
      // status and one lock per clip (see groupExportStates).
      // Each selected clip owns one file and one upload per destination.
      const owners = batch.map((_, index) => index)
      // summarizeExport pairs one weight with one displayed clip status.
      const weights: Range[] = batch.map(clip => ({ start: 0,
        end: clipSegments(clip).reduce((total, segment) => total + segment.end - segment.start, 0) }))
      let unitStates: ExportState[] = owners.map(() => ({ status: 'queued' }))
      const syncStates = () => setExportBatch(current => current && {
        ...current, states: groupExportStates(unitStates, owners, batch.length),
      })
      exportOwners.current = owners
      exportClipIds.current = batch.map(clip => clip.id)
      setExportBatch({ ranges: batch, states: batch.map(() => ({ status: 'queued' })), weights, running: true, options })
      publishing = publisher.begin({
        owners, clipIds: batch.map(clip => clip.id),
        clipFootage: batch.map(clip => footageOf(source, clipSegments(clip))),
        episodeUrl: options.format === 'portrait' ? source.episodeUrl : undefined,
        episodeProjectId: source.episodeProjectId,
        // The same default titles the export window shows. Anything edited there wins.
        clipTitles: batch.map(clip => defaultPublishTitle(
          { title: clip.title, whole: clip.id === 0 }, baseName, Math.max(0, clips.findIndex(item => item.id === clip.id)) + 1)),
        clipSuggestions: batch.map(clip => clip.description ?? ''),
      })
      if (!publishing) {
        publisher.reset()
        // Nothing would upload them and they are not kept, so stop before encoding anything.
        if (stagedOnly) throw new Error('Could not start publishing, so nothing was exported.')
      }
      const hasArtwork = batch.some(clip => clip.captions?.cues.some(cue => cue.text.trim())
        || clip.design?.some(designVisible)) || sharedDesign.some(designVisible)
      if (hasArtwork) setPreparingExportArtwork(true)
      const jobId = crypto.randomUUID()
      const channel = new Channel<ExportProgress | null>()
      channel.onmessage = event => {
        if (request !== exportRequest.current || !exportLock.current) return
        if (event === null) {
          exportReady.current = jobId
          if (cancelRequested.current) void sendExportCancellation(jobId)
          else if (pendingFileCancels.current.length) void sendExportCancellation(jobId, pendingFileCancels.current)
          return
        }
        const { index, ...state } = event
        if (index < 0 || index >= unitStates.length) return
        // This clip can be uploaded while it is still being made. It is not a progress update.
        if (state.status === 'streaming') {
          if (publishing) publisher.streamReady(index, state.id)
          return
        }
        const previous = unitStates[index]
        if (previous.status === 'saved' || previous.status === 'failed' || previous.status === 'canceled') return
        if (state.status === 'encoding' && previous.status === 'encoding' && previous.fraction >= state.fraction) return
        unitStates[index] = state
        syncStates()
        // The file exists now, so its upload can start while the other clips encode.
        if (publishing && state.status === 'saved' && state.path) publisher.saved(index, state.path)
      }
      const prepared: {
        start: number; end: number; title?: string; captionOverlay?: string; designOverlay?: string
        music: (Music & { start?: number }) | null; bookends: Bookends
        segments?: Range[]; rate?: number
      }[] = []
      const designs = new Map<string, Promise<string | undefined>>()
      const canceled = () => cancelRequested.current
      const trackOverlay = (id: string | undefined) => {
        if (id) overlays.push(id)
        return id
      }
      const OVERLAY_CONCURRENCY = 3
      for (let index = 0; index < batch.length; index += OVERLAY_CONCURRENCY) {
        if (cancelRequested.current) break
        const chunk = batch.slice(index, index + OVERLAY_CONCURRENCY)
        const rendered = await Promise.allSettled(chunk.map(async clip => {
          const rate = clipRate(clip)
          const captions = scaleCaptions(captionSlice(clip.captions, clip, true), rate)
          const captionOverlay = captions ? trackOverlay(await prepareCaptionOverlay(captions, options.format,
            outputSeconds(clip, clip), canceled)) : undefined
          const local = clip.design?.filter(designVisible) ?? []
          const key = JSON.stringify(local)
          let design = designs.get(key)
          if (!design) {
            design = prepareDesignOverlay(designLayersFor(sharedDesign, local), options.format, canceled).then(trackOverlay)
            designs.set(key, design)
          }
          return { captionOverlay, designOverlay: await design }
        }))
        rendered.forEach((result, offset) => {
          if (result.status === 'rejected') throw result.reason
          const clip = chunk[offset]
          const ends = effectiveBookends(projectBookends, clip.bookends)
          const music = effectiveMusic(projectMusic, clip.music)
          prepared.push({
            start: clip.start, end: clip.end,
            title: exportFileName(preferences.fileNameParts, {
              title: clip.title, video: baseName,
              number: Math.max(0, clips.findIndex(item => item.id === clip.id)) + 1,
            }),
            ...result.value,
            music: music ?? null,
            bookends: ends,
            segments: isJoined(clip) ? clipSegments(clip).map(part => ({ ...part })) : undefined,
            ...(clipRate(clip) !== 1 ? { rate: clipRate(clip) } : {}),
          })
        })
      }
      if (hasArtwork) setPreparingExportArtwork(false)
      const rawStates = cancelRequested.current
        ? batch.map(() => ({ status: 'canceled' as const }))
        : await invoke<ExportState[]>('export_clips', {
          path: source.path, folder, clips: prepared,
          options, progress: channel, jobId, duration: source.duration,
          // Clips made only to be uploaded are sent while they are still being encoded (not for TikTok, which needs the whole file).
          stream: stagedOnly && publishing && streamed,
        })
      unitStates = rawStates
      // Progress messages can be missed, so the final answer also hands over every saved file.
      if (publishing) rawStates.forEach((state, index) => { if (state.status === 'saved' && state.path) publisher.saved(index, state.path) })
      const states = groupExportStates(rawStates, owners, batch.length)
      setExportBatch({ ranges: batch, states, weights, running: false, options })
      const failure = states.find(state => state.status === 'failed')
      if (failure) setNotice(failure.error)
      if (!stagedOnly && preferences.openFolderAfterExport && states.some(state => state.status === 'saved')) {
        void invoke('open_export_folder').catch(() => {})
      }
    } catch (error) {
      const details = message(error)
      setNotice(details)
      if (started) setExportBatch(current => current && ({
        ...current,
        running: false,
        states: current.states.map(state => state.status === 'saved' || state.status === 'failed'
          ? state : { status: 'failed', error: details }),
      }))
    } finally {
      // Clips that never got a file (failed or canceled) have nothing to upload.
      if (publishing) publisher.exportEnded()
      if (overlays.length) void invoke('discard_caption_overlays', { ids: overlays }).catch(() => {})
      if (started) setSelectedId(current => current === 0 ? null : current)
      exportReady.current = null
      setCancelingExport(false)
      setPreparingExportArtwork(false)
      exportLock.current = false
    }
  }

  /** Stops the whole export, or only the given files (positions in the exported list). */
  const sendExportCancellation = async (jobId: string, files?: number[]) => {
    try {
      await invoke('cancel_export', { jobId, indices: files })
    } catch (error) {
      setNotice(message(error))
      if (!files) setCancelingExport(false)
    }
  }

  /** Stops one clip's export while the others carry on. */
  const cancelClipExport = (clipId: number) => {
    const clip = exportClipIds.current.indexOf(clipId)
    const files = exportOwners.current.flatMap((owner, index) => owner === clip ? [index] : [])
    if (clip < 0 || !files.length) return
    if (exportReady.current) void sendExportCancellation(exportReady.current, files)
    else pendingFileCancels.current = [...pendingFileCancels.current, ...files]
  }

  const cancelExport = () => {
    cancelRequested.current = true
    setCancelingExport(true)
    if (exportReady.current) void sendExportCancellation(exportReady.current)
    // One Cancel stops everything, including clips already on their way to YouTube.
    publisher.cancel()
  }

  // Links inside the window open in the person's own browser. The window itself cannot show other sites.
  useEffect(() => {
    const open = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a[href]')
      const address = link?.getAttribute('href') ?? ''
      if (!link || !address.startsWith('https://')) return
      event.preventDefault()
      void invoke('open_external', { url: address }).catch(() => {})
    }
    document.addEventListener('click', open)
    return () => document.removeEventListener('click', open)
  }, [])

  // What each key action in CLIP_ACTIONS does. The key handler has already checked the key, the tab and that a video is ready.
  const runClipAction = (id: string, event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null
    switch (id) {
      case 'open': void chooseVideo(); break
      case 'export':
        if (!exportLock.current) setExportChecked(null)
        setExportOpen(true)
        break
      case 'find':
        event.preventDefault()
        setMomentsOpen(true)
        askInput.current?.focus()
        break
      case 'mark-in': editBoundary('start', activeTime()); break
      case 'mark-out': editBoundary('end', activeTime()); break
      case 'add-clip':
        if (!event.repeat && !target?.closest('button, a, input, select, textarea')) addClip()
        break
      case 'add-marker':
        if (event.repeat) break
        event.preventDefault()
        addMarkAt(activeTime())
        break
      case 'seek-back': case 'seek-forward': case 'seek-back-5': case 'seek-forward-5':
        if (target?.closest('input[type="range"]')) break
        event.preventDefault()
        seekPlayback((id.includes('back') ? -1 : 1) * (id.endsWith('5') ? 5 : 1))
        break
      case 'zoom-in': zoomTimelineTo(timelineZoom * 2); break
      case 'zoom-out': zoomTimelineTo(timelineZoom / 2); break
      case 'zoom-fit': zoomTimelineTo(1); break
    }
  }

  // State used by the global shortcuts is read through a ref so the listeners
  // are attached once instead of being replaced on every render.
  const shortcutState = useRef({
    captionsOpen, settingsOpen, shortcuts, source, loading, timelineZoom,
    closeCaptions, chooseVideo, zoomTimelineTo, editBoundary, seekPlayback, addClip, togglePlay,
    undoEdit, redoEdit, paletteOpen, exportOpen, runClipAction, keymap: preferences.clipKeys,
  })
  shortcutState.current = {
    captionsOpen, settingsOpen, shortcuts, source, loading, timelineZoom,
    closeCaptions, chooseVideo, zoomTimelineTo, editBoundary, seekPlayback, addClip, togglePlay,
    undoEdit, redoEdit, paletteOpen, exportOpen, runClipAction, keymap: preferences.clipKeys,
  }
  useEffect(() => {
    const shortcutsHandler = (event: KeyboardEvent) => {
      const state = shortcutState.current
      const key = event.key.toLowerCase()
      const target = event.target instanceof Element ? event.target : null
      if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 'k') {
        event.preventDefault()
        setPaletteOpen(open => !open)
        return
      }
      if (document.querySelector('.settings-page:not([hidden]), .edits-view:not([hidden]), .rec-view:not([hidden])') || state.paletteOpen || state.exportOpen) return

      if (event.key === 'Escape') {
        if (document.querySelector('.activity-panel:popover-open')) return
        if (state.captionsOpen && target?.closest('#caption-editor') && !target.closest('input, select, textarea')) state.closeCaptions()
        setShortcuts(false)
        setMomentsOpen(false)
        if (!target?.closest('input, select, textarea')) setPanel(current => current === 'videos' ? 'videos' : null)
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
        if (isTextEditing(target)) return
        event.preventDefault()
        if (key === 'y' || event.shiftKey) state.redoEdit()
        else state.undoEdit()
        return
      }
      // Everything else is an action from the Clips list, with the person's own keys over the defaults.
      const pressed = clipKeyOf(event)
      const bound = actionForKey(CLIP_ACTIONS, pressed, state.keymap)
      if (!bound) return
      const plain = needsFreeTyping(pressed)
      // A plain key is left alone while typing, while the shortcut list is open and while another tab is showing.
      if (plain && (isTextEditing(target) || (state.shortcuts && bound.id !== 'find') || !document.querySelector('main.workspace:not([hidden])'))) return
      if (!plain) event.preventDefault()
      if (bound.needs !== 'none' && !(state.source && (bound.needs === 'source' || !state.loading))) return
      state.runClipAction(bound.id, event)
    }
    const playbackShortcut = (event: KeyboardEvent) => {
      const state = shortcutState.current
      if (!isPlaybackShortcut(event,
        { hasSource: Boolean(state.source) && !document.querySelector('.edits-view:not([hidden]), .rec-view:not([hidden])'), settingsOpen: state.settingsOpen, shortcutsOpen: state.shortcuts || state.paletteOpen || state.exportOpen },
        event.target instanceof Element ? event.target : null,
        selector => document.querySelector(selector))) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) state.togglePlay()
    }
    window.addEventListener('keydown', playbackShortcut, true)
    window.addEventListener('keydown', shortcutsHandler)
    return () => {
      window.removeEventListener('keydown', playbackShortcut, true)
      window.removeEventListener('keydown', shortcutsHandler)
    }
  }, [])

  const scrub = (event: ReactPointerEvent, edge?: keyof Range, offset = 0) => {
    if (!track.current || !source || loading || (edge && selectedLocked)) return
    const rect = track.current.getBoundingClientRect()
    const pointer = timelineTime(visibleTime.start, visibleTime.span, (event.clientX - rect.left - offset) / rect.width)
    const drag = edge ? trimDrag.current : null
    const wanted = pointer - (drag?.offset ?? 0)
    const raw = toSource(edge && drag ? snapView(wanted, null, event.altKey) : wanted)
    const time = Math.max(0, Math.min(duration, raw))
    if (edge && drag) editBoundary(edge, time, drag.range)
    seek(time)
  }

  const startScrub = (event: ReactPointerEvent, edge?: keyof Range) => {
    if (!source || !track.current || loading || (edge && selectedLocked) || event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    video.current?.pause()
    timelinePanned.current = true
    if (edge) {
      const rect = track.current.getBoundingClientRect()
      const pointer = timelineTime(visibleTime.start, visibleTime.span, (event.clientX - rect.left) / rect.width)
      trimDrag.current = { range, offset: pointer - toView(range[edge]) }
      seek(range[edge])
    } else scrub(event)
  }

  const startPlayheadDrag = (event: ReactPointerEvent) => {
    if (!track.current || loading || event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    video.current?.pause()
    if (sequence.path) sequence.player.current.pause()
    timelinePanned.current = true
    const rect = track.current.getBoundingClientRect()
    playheadOffset.current = event.clientX - rect.left - pct(playbackClock.get()) * rect.width / 100
  }

  const startTrackDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (timelineZoom === 1) {
      startScrub(event)
      return
    }
    if (!source || loading || event.button !== 0) return
    timelineDrag.current = { x: event.clientX, start: visibleTime.start, width: event.currentTarget.clientWidth, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const moveTrackDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const drag = timelineDrag.current
    if (!drag) {
      scrub(event)
      return
    }
    const delta = drag.x - event.clientX
    if (!drag.moved && Math.abs(delta) < (event.pointerType === 'mouse' ? 5 : 10)) return
    drag.moved = true
    setGrabbingTimeline(true)
    timelinePanned.current = true
    setTimelineStart(panTimeline(timelineDuration, timelineZoom, drag.start, delta / drag.width))
  }

  const finishTrackDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = timelineDrag.current
    if (drag && !drag.moved && event.currentTarget.hasPointerCapture(event.pointerId)) {
      video.current?.pause()
      const rect = event.currentTarget.getBoundingClientRect()
      seek(toSource(timelineTime(drag.start, visibleTime.span, (drag.x - rect.left) / rect.width)))
    }
  }

  const seekFromRuler = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!source || loading || event.button !== 0) return
    video.current?.pause()
    scrub(event)
  }

  const disabled = !hasSource || loading
  const trimDisabled = disabled || selectedLocked
  const canSaveRange = validRange(range, duration) && (!compact || viewRange.end > viewRange.start)
  const editingCaptionJob = captionsRunning && Boolean(captionJob.current?.keys.has(captionKey))
  const canTrim = !trimDisabled && canSaveRange && !captionsRunning && !captionJob.current
    && (range.start > 0 || range.end < duration)
  const batchCount = clips.length || (hasSource && !sections.length ? 1 : 0)
  const summary = exportBatch && summarizeExport(exportBatch.weights, exportBatch.states)
  const singleExport = busy ? exportBatch?.ranges.find(clip => clip.id === 0) : undefined
  const displayedClips = singleExport ? [singleExport, ...clips] : clips
  const captionLabel = selectedClip ? selectedClip.title || `Clip ${String(clips.indexOf(selectedClip) + 1).padStart(2, '0')}`
    : reviewed ? `Section ${(reviewIndex ?? 0) + 1}` : 'Current range'
  const showCaptionEditor = captionsOpen && !trimDisabled && canSaveRange
  // Caption files: read one onto the clip, or write the clip's captions as the export shows them.
  const importCaptionFile = async (mode: 'clip' | 'video') => {
    if (!isTauri() || !source || busy || editingCaptionJob) return
    try {
      const path = await open({ title: 'Choose a subtitle file', multiple: false, filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa'] }] })
      if (typeof path !== 'string') return
      const cues = parseSubtitles(path, await invoke<string>('edit_read_subtitles', { path }))
      if (!cues.length) { setEditStatus('No subtitles were found in that file.'); return }
      const placed = placeCues(cues, selectedClip ?? range, mode)
      if (!placed.cues.length) { setEditStatus('None of those captions fall inside this clip.'); return }
      if (activeCaptions?.cues.length && !await confirm(`Replace the captions on ${captionLabel} with the ${placed.cues.length} from this file?`, { title: 'Import captions', kind: 'warning' })) return
      saveCaptions({ cues: placed.cues, style: currentCaptions?.style ?? sharedCaptionStyle.current ?? DEFAULT_CAPTION_STYLE })
      setEditStatus(`Loaded ${placed.cues.length} caption lines` + (placed.dropped ? `; ${placed.dropped} outside the clip were left out.` : '.'))
    } catch (error) { setEditStatus(error instanceof Error ? error.message : String(error)) }
  }
  const saveCaptionFile = async (format: 'srt' | 'vtt' | 'ass') => {
    if (!isTauri() || !source) return
    try {
      const cues = selectedClip ? exportedCues(selectedClip, keptRanges, duration, hasKeptEdit) : captionSlice(activeCaptions, range, true)?.cues.filter(cue => cue.text.trim()) ?? []
      if (!cues.length) { setEditStatus('There are no captions to save.'); return }
      const names = { srt: 'SubRip', vtt: 'WebVTT', ass: 'Advanced SubStation' }
      const path = await save({ title: 'Save captions', defaultPath: captionFileName(captionLabel, format), filters: [{ name: names[format], extensions: [format] }] })
      if (!path) return
      await invoke('edit_subtitles', { path, text: format === 'srt' ? toSrt(cues) : format === 'vtt' ? toVtt(cues) : toAss(cues, draftFormat) })
      setEditStatus(`Saved ${cues.length} caption lines.`)
    } catch (error) { setEditStatus(error instanceof Error ? error.message : String(error)) }
  }
  const togglePanel = (next: Exclude<Panel, null>) => {
    setMomentsOpen(false)
    if (next === 'captions' && panel !== 'captions') {
      openCaptions()
      return
    }
    setPanel(next)
  }
  // Panels stay put; closing one just returns focus to its rail button.
  const closePanel = (closed: Exclude<Panel, null>) => {
    requestAnimationFrame(() => document.getElementById(`rail-${closed}`)?.focus())
  }
  const momentMessage = momentStatusText(momentStatus, moments.length)
  const runWindowAction = (action: 'minimize' | 'toggleMaximize' | 'close') => {
    void getCurrentWindow()[action]().catch(error => setNotice(message(error)))
  }

  // Every clip is captioned in the background once the speech model is on this device
  // (the Captions panel offers the one-time download). Each clip is attempted once per source.
  const autoCaptioned = useRef(new Set<string>())
  useEffect(() => {
    if (!source || settingsOpen || loading || captionsRunning || recordingNow || !captionModel?.installed ||
      captionJob.current || importLock.current) return
    const revision = sourceRequest.current
    const clip = clipsNeedingCaptions(clips).find(item => !clipLocked(item.id) && !autoCaptioned.current.has(`${revision}:${item.id}:${item.start}:${item.end}`))
    if (!clip) return
    autoCaptioned.current.add(`${revision}:${clip.id}:${clip.start}:${clip.end}`)
    void runCaptionJob([{ key: `clip-${clip.id}`, range: clip, clip, track: clip.captions }], 'clip')
  })

  // Settings → Updates: start downloading a new version in the background.
  // Installing still waits for the restart prompt.
  const autoDownloaded = useRef('')
  useEffect(() => {
    if (!preferences.backgroundUpdates || updates.status.phase !== 'available') return
    const version = updates.status.info.version
    if (autoDownloaded.current === version) return
    autoDownloaded.current = version
    void updates.download(true)
  }, [preferences.backgroundUpdates, updates])

  // Every transcribed word we know about, for the timeline's Words lane.
  // The speech engine's own transcript can run to tens of thousands of cues, and
  // it only changes when more of the video has been heard. Keep it sorted once so
  // editing a clip (which changes `clips` on every pointer move while dragging an
  // edge) only has to fold the small, user-edited part into it.
  const heardCues = useMemo(() => {
    void transcriptRevision
    void source
    if (momentCache.current.revision !== sourceRequest.current) return []
    const heard = new Map<string, CaptionCue>()
    for (const batch of momentCache.current.batches) {
      for (const cue of batch.cues) if (cue.text.trim()) heard.set(`${cue.start}:${cue.end}`, cue)
    }
    return [...heard.values()].sort((a, b) => a.start - b.start)
  }, [transcriptRevision, source])
  const transcript = useMemo(() => {
    const edited = new Map<string, CaptionCue>()
    const add = (items?: CaptionCue[]) => items?.forEach(cue => {
      if (cue.text.trim()) edited.set(`${cue.start}:${cue.end}`, cue)
    })
    Object.values(draftCaptions).forEach(track => add(track?.cues))
    clips.forEach(clip => add(clip.captions?.cues))
    if (!edited.size) return heardCues
    // Edited captions win over the same words heard by the engine.
    const merged = heardCues.filter(cue => !edited.has(`${cue.start}:${cue.end}`))
    merged.push(...edited.values())
    return merged.sort((a, b) => a.start - b.start)
  }, [clips, draftCaptions, heardCues])
  const timelineCues = useMemo(() => compact
    ? captionsForKept({ cues: transcript, style: DEFAULT_CAPTION_STYLE }, joined)?.cues ?? []
    : transcript, [compact, transcript, joined])
  const seekTimeline = useCallback((time: number) => seek(toSource(time)), [seek, toSource])
  const canTighten = useMemo(() => Boolean(transcript.length && clips.some(clip =>
    clipSegments(clip).some(segment => findCuts(transcript, segment).length))), [clips, transcript])

  const transcriptSegments = useMemo(() => selectedClip ? keptParts(selectedClip, keptRanges, duration) : keptRanges,
    [selectedClip, keptRanges, duration])
  const transcriptLocked = disabled || busy || captionsRunning
  const unheard = useMemo(() => panel === 'transcript' && source ? missingTranscriptRanges({ start: 0, end: source.duration }, [
    ...transcript, ...(momentCache.current.revision === sourceRequest.current ? momentCache.current.batches.map(batch => batch.range) : []),
  ]).length > 0 : false, [panel, source, transcript, transcriptRevision])
  const previewTranscriptCut = (segments: Range[]) => {
    if (!source || transcriptLocked || !canMixPreview || !segments.length) return
    video.current?.pause()
    musicPlayer.current?.pause()
    setClipPreview(null)
    setNotice('')
    void sequence.play({ path: previewPath, range: { start: segments[0].start, end: segments[segments.length - 1].end },
      segments, captions: currentCaptions, music: null, musicPath: '', muted, bookends: {}, options: { format, framing, position },
      onEnded: () => stopSequence() })
  }
  const applyTranscriptEdit = (segments: Range[]) => {
    if (transcriptLocked || exportLock.current || importLock.current || captionJob.current || !segments.length) return
    const nextClip = selectedClip && withSegments(selectedClip, segments, duration)
    if (selectedClip && !nextClip) return
    recordEdit()
    closeClipPreview()
    video.current?.pause()
    const bounds = { start: segments[0].start, end: segments[segments.length - 1].end }
    if (nextClip) {
      setClips(items => items.map(clip => clip.id === nextClip.id ? {
        ...nextClip, transcriptEdited: true, captions: captionSlice(nextClip.captions, bounds),
      } : clip))
    } else {
      setKeptRanges(segments)
      setReviewIndex(null)
    }
    setRange(bounds)
    seek(bounds.start, false)
    setNotice('')
    setEditStatus('Transcript edit applied. Undo brings back the removed footage.')
  }

  // Listen to the parts of the video without a transcript so the Words lane
  // can show what is said everywhere. Reuses the clip search transcript cache.
  // `auto` is the background run that starts when a video opens: it never shows a download
  // prompt more than once per session and never interrupts with a dialog for a model that is ready.
  const autoListenAsked = useRef(false)
  const listenToVideo = async (auto = false) => {
    if (!source || listenJob.current || importLock.current) return
    const revision = sourceRequest.current
    if (momentCache.current.revision !== revision) momentCache.current = { revision, batches: [], matches: new Map() }
    const known = transcript.map(cue => ({ start: cue.start, end: cue.end }))
    const missing = missingTranscriptRanges({ start: 0, end: source.duration },
      [...known, ...momentCache.current.batches.map(batch => batch.range)])
    if (!missing.length) return
    try {
      const model = await refreshCaptionModel()
      if (sourceRequest.current !== revision) return
      if (!model.installed) {
        if (auto) {
          if (autoListenAsked.current) return
          autoListenAsked.current = true
        }
        if (!await confirm(
          auto
            ? `Download the ${Math.round(model.bytes / 1_000_000)} MB speech model? MiniVidCut will then transcribe your videos automatically, on this PC. You can turn this off in Settings.`
            : `Download the ${Math.round(model.bytes / 1_000_000)} MB speech model to show the words on the timeline?`,
          { title: auto ? 'Transcribe videos automatically?' : 'Show words on the timeline?', okLabel: 'Download & listen', cancelLabel: 'Not now' })) return
      }
    } catch (error) {
      if (sourceRequest.current === revision) setNotice(message(error))
      return
    }
    if (listenJob.current || sourceRequest.current !== revision) return
    const job = { canceled: false }
    listenJob.current = job
    const total = missing.reduce((sum, gap) => sum + gap.end - gap.start, 0)
    let done = 0
    setListening(0)
    try {
      for (const gap of missing) {
        if (job.canceled || sourceRequest.current !== revision) break
        const progress = new Channel<CaptionProgress>()
        progress.onmessage = update => {
          if (!job.canceled && sourceRequest.current === revision && update.stage === 'transcribing') {
            setListening((done + (gap.end - gap.start) * update.fraction) / total)
          }
        }
        const result = await withSpeech('listen', () => job.canceled || sourceRequest.current !== revision
          ? Promise.resolve([] as CaptionCue[])
          : invoke<CaptionCue[]>('generate_captions', {
            request: { path: source.path, range: gap, duration: source.duration, allowDownload: true }, progress,
          }))
        if (job.canceled || sourceRequest.current !== revision) break
        momentCache.current.batches.push({ range: gap, cues: result.map(cue => offsetCaption(cue, gap.start)) })
        setTranscriptRevision(value => value + 1)
        done += gap.end - gap.start
      }
    } catch (error) {
      if (sourceRequest.current === revision && !job.canceled) {
        const detail = message(error)
        if (detail === 'This video has no audio track to caption.') setSourceHasNoAudio(true)
        setNotice(detail)
      }
    } finally {
      if (listenJob.current === job) listenJob.current = null
      setListening(null)
      setListeningCanceling(false)
      void refreshCaptionModel().catch(() => {})
    }
  }

  const cancelListening = () => {
    const job = listenJob.current
    if (!job || job.canceled) return
    job.canceled = true
    setListeningCanceling(true)
    cancelSpeech('listen')
  }

  // A stable handle on the latest listenToVideo, so the memoized Words lane is
  // not re-rendered just because this component rebuilt its closure.
  const listenToVideoRef = useRef(listenToVideo)
  listenToVideoRef.current = listenToVideo
  const listenToVideoStable = useCallback(() => void listenToVideoRef.current(), [])

  // The Edits tab transcribes any file it holds, one at a time with the other speech work.
  const transcribeMedia = useCallback(async (file: { path: string; duration: number }, onProgress: (fraction: number) => void, job: { canceled: boolean }) => {
    const model = await refreshCaptionModel()
    if (!model.installed && !await confirm(
      `Download the ${Math.round(model.bytes / 1_000_000)} MB speech model to transcribe this file? It downloads once and runs on this PC.`,
      { title: 'Download the speech model?', okLabel: 'Download & transcribe', cancelLabel: 'Not now' })) return null
    const progress = new Channel<CaptionProgress>()
    progress.onmessage = update => { if (!job.canceled && update.stage === 'transcribing') onProgress(update.fraction) }
    const cues = await withSpeech('edits', () => job.canceled ? Promise.resolve([] as CaptionCue[])
      : invoke<CaptionCue[]>('generate_captions', { request: { path: file.path, range: { start: 0, end: file.duration }, duration: file.duration, allowDownload: true }, progress }))
    void refreshCaptionModel().catch(() => {})
    return cues
  }, [refreshCaptionModel, withSpeech])

  // Leaving Clips stops its video, so it never plays on in the background.
  useEffect(() => { if (appTab !== 'clips') video.current?.pause() }, [appTab])

  // Transcribe each video once, in the background, as soon as it opens. A video still
  // downloading waits for its complete footage; canceling stops it for that video.
  const autoListened = useRef(new Set<number>())
  useEffect(() => {
    if (folderTarget || !preferences.autoTranscribe || !source || source.partial || settingsOpen || loading || busy || recordingNow ||
      sourceHasNoAudio || listenJob.current || importLock.current || exportLock.current) return
    const revision = sourceRequest.current
    if (autoListened.current.has(revision)) return
    autoListened.current.add(revision)
    void listenToVideoRef.current(true)
  })

  const momentKey = (moment: Range) => `${moment.start}:${moment.end}`
  const addPickedMoments = () => {
    const picked = moments.filter(moment => momentPicks.has(momentKey(moment))
      && !clips.some(clip => clip.start === moment.start && clip.end === moment.end))
    for (const moment of picked) addMoment(moment)
    setMomentPicks(new Set())
    if (picked.length) {
      setEditStatus(`Added ${picked.length} ${picked.length === 1 ? 'clip' : 'clips'}.`)
      setMomentsOpen(false)
    }
  }

  // Previous and next saved clips around the selection (or the playhead), shown
  // faded beside the preview so the stack of shorts stays in view.
  const ordered = useMemo(() => [...clips].sort((a, b) => a.start - b.start || a.id - b.id), [clips])
  // Opening Captions with nothing selected shows the first clip's captions. This runs when
  // the panel opens or clips first appear, not on every change, so you can still deselect.
  useEffect(() => {
    if (panel === 'captions' && selectedId === null && !reviewed && ordered.length && !disabled) selectClip(ordered[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, ordered.length > 0])
  const neighborAt = selectedClip ? ordered.indexOf(selectedClip) : ordered.findIndex(clip => clip.start > range.start)
  const previousClip = selectedClip ? ordered[neighborAt - 1] : neighborAt < 0 ? ordered[ordered.length - 1] : ordered[neighborAt - 1]
  const nextClip = selectedClip ? ordered[neighborAt + 1] : neighborAt < 0 ? undefined : ordered[neighborAt]
  const clipNumber = (clip: Clip) => clips.indexOf(clip) + 1
  const clipName = (clip: Clip) => clip.title || `Clip ${String(clipNumber(clip)).padStart(2, '0')}`

  // Export window contents: one row per clip, or one for the edited video.
  const titleBase = source ? source.name.replace(/\.[^.]+$/, '') : ''
  /** What the upload of a clip will hold: its footage, and its length when that can be told now. */
  const uploadShape = (clip: Clip) => {
    const parts = clipSegments(prepareClipExport(clip, keptRanges, duration, hasKeptEdit && clip.id !== 0)?.clip ?? clip)
    const ends = effectiveBookends(projectBookends, clip.bookends)
    return {
      footage: source ? footageOf(source, parts) : null,
      // An intro or outro adds a length that is only known once the file is made.
      uploadSeconds: ends.intro || ends.outro ? null : parts.reduce((sum, part) => sum + outputSeconds(part, clip), 0),
    }
  }
  const exportItems: ExportItem[] = (() => {
    const states = new Map(exportBatch?.ranges.map((clip, index) => [clip.id, exportBatch.states[index]]))
    const clipRows = clips.map((clip, index) => ({
      id: clip.id, title: clipName(clip), number: index + 1,
      duration: clipSegments(clip).reduce((sum, part) => sum + part.end - part.start, 0),
      thumbnail: clipFrames[clip.start], needsCaptions: clipsNeedingCaptions([clip]).length > 0,
      state: states.get(clip.id), publish: publisher.byClip.get(clip.id),
      publishTitle: defaultPublishTitle({ title: clip.title, whole: false }, titleBase, index + 1),
      publishDescription: clip.description ?? '',
      ...uploadShape(clip),
    }))
    // Clips are what gets exported. With no clips at all there is one row for the whole thing: the
    // edited video (what is left after deleting parts) or the current range.
    if (!clips.length) {
      const length = hasKeptEdit ? keptDuration(keptRanges) : Math.max(0, range.end - range.start)
      const whole: ExportItem[] = hasSource ? [{ id: 0, title: hasKeptEdit ? 'Edited video' : selectedClip ? clipName(selectedClip) : 'Current range', number: 1,
        duration: length, thumbnail: clipFrames[hasKeptEdit ? keptRanges[0]?.start ?? 0 : range.start],
        needsCaptions: !activeCaptions?.cues.length, state: states.get(0), publish: publisher.byClip.get(0),
        publishTitle: defaultPublishTitle({ whole: true }, titleBase, 1),
        ...uploadShape(hasKeptEdit ? { id: 0, start: 0, end: length, segments: keptRanges } : { ...range, id: 0 }) }] : []
      return whole
    }
    return clipRows
  })()
  const checkedExports = exportChecked ?? new Set(exportItems.map(item => item.id))
  // The last result only describes the selection it was made for.
  const fingerprint = (clip: Clip) => `${clip.start}-${clip.end}:${JSON.stringify(clipSegments(clip))}`
  const exportedRanges = new Map((exportBatch?.ranges ?? []).map(clip => [clip.id, fingerprint(clip)]))
  // The whole-video row (id 0) has no clip to compare with, so it counts as unchanged.
  const currentRanges = new Map([...clips.map(clip => [clip.id, fingerprint(clip)] as const), ...[...exportedRanges].filter(([id]) => id === 0)])
  const exportIsCurrent = exportBatch !== null && resultIsCurrent(exportedRanges, currentRanges, checkedExports)
  const openExport = () => {
    if (!busy) setExportChecked(null)
    setPanel(null)
    setMomentsOpen(false)
    setExportOpen(true)
  }
  const startExport = () => {
    const chosen = exportItems.filter(item => checkedExports.has(item.id))
    if (!chosen.length) return
    if (publisher.enabled && publisher.accounts.length === 0) {
      setNotice('Connect an account first, or turn off publishing.')
      return
    }
    const scheduleIssue = publisher.enabled ? publisher.scheduleIssue(chosen.length) : null
    if (scheduleIssue) {
      setNotice(scheduleIssue)
      return
    }
    if (publisher.ready && publisher.interrupted) {
      setNotice('Resume or discard the uploads from last time first. Open Export to choose.')
      return
    }
    if (publisher.ready && publisher.busy) {
      setNotice('Wait for the current uploads to finish, or cancel them first.')
      return
    }
    // Exactly what is ticked is exported: each ticked clip, or the whole thing when there are no clips.
    const choice = exportChoice({ clipIds: clips.map(clip => clip.id), checked: checkedExports })
    void exportVideos(choice.includeWhole, clips.filter(clip => choice.clipIds.includes(clip.id)))
  }

  const baseName = source ? source.name.replace(/\.[^.]+$/, '') : ''
  const totalClipSeconds = clips.reduce((sum, clip) => sum + clipSegments(clip).reduce((part, segment) => part + segment.end - segment.start, 0), 0)
  const captionStyle = activeCaptions?.style
  const currentLook = captionStyle ? activeLook(captionStyle) : undefined
  const captionScale = Math.round((captionStyle?.scale ?? (captionStyle?.size === 'small' ? 0.81 : captionStyle?.size === 'large' ? 1.25 : 1)) * 100)
  const zoomLevel = Math.max(0, ZOOM_STEPS.findIndex(step => step >= timelineZoom - 0.0001))
  // Music lane: one mark under every clip that has music, in the clip's
  // colour, so it is clear which clip each track belongs to.
  const musicMarks = clips.flatMap(clip => {
    const music = effectiveMusic(projectMusic, clip.music)
    if (!music) return []
    return visiblePieces(clip, toView).map((segment, index) => ({
      key: `${clip.id}-${index}`, clip, start: segment.start, end: segment.end, first: index === 0,
      own: clip.music !== undefined, name: musicTrackName(music.track),
    }))
  })
  const hint = hasSource ? 'Drag edges to trim · I / O mark in and out · Space plays · Ctrl K for every action' : 'Open a video to start'
  const activityJobs: ActivityJob[] = []
  if (busy) activityJobs.push({
    id: 'export', label: 'Export',
    detail: cancelingExport ? 'Canceling export…' : preparingExportArtwork ? 'Preparing artwork…' : 'Exporting clips…',
    percent: preparingExportArtwork ? undefined : summary?.percent,
    cancel: cancelExport, canceling: cancelingExport,
  })
  if (publisher.busy) {
    const { published, total, uploading } = publisher.counts
    const sent = publisher.batch?.units.reduce((amount, unit) =>
      amount + (unit.state.status === 'uploading' ? unit.state.fraction : 0), 0) ?? 0
    activityJobs.push({ id: 'uploads', label: 'Uploads',
      detail: uploading ? `${published} of ${total} uploaded` : 'Waiting for clips…',
      percent: total ? Math.round((published + sent) * 100 / total) : undefined, cancel: publisher.cancel })
  }
  if (loading) activityJobs.push({ id: 'import', label: 'Import video', detail: 'Opening video…' })
  const linkPercent = linkProgress?.total
    ? Math.min(99, Math.floor(linkProgress.received / linkProgress.total * 100)) : undefined
  if (linkProgress) activityJobs.push({
    id: 'import-link', label: 'Import video link', detail: 'Preparing video…',
    percent: linkPercent, canceling: cancelingLink, cancel: () => {
      setCancelingLink(true)
      void invoke('cancel_link_video').catch(error => { setCancelingLink(false); setNotice(message(error)) })
    },
  })
  if (preview === 'preparing') activityJobs.push({ id: 'preview', label: 'Video preview', detail: 'Preparing video preview…' })
  if (captionProgress) {
    const { index, total } = captionProgress
    const clip = index !== undefined && total && total > 1 ? ` Clip ${index + 1} of ${total}.` : ''
    activityJobs.push({ id: 'captions', label: 'Caption transcription', detail: progressLabel(captionProgress) + clip,
      percent: 'fraction' in captionProgress ? Math.round(captionProgress.fraction * 100) : undefined,
      cancel: cancelCaptions, canceling: captionProgress.stage === 'canceling' })
  }
  if (listening !== null) activityJobs.push({
    id: 'words', label: 'Timeline transcription', detail: listeningCanceling ? 'Canceling…' : 'Listening to the video…',
    percent: Math.round(listening * 100), cancel: cancelListening, canceling: listeningCanceling,
  })
  if (titleProgress) activityJobs.push({ id: 'titles', label: 'Clip titles', detail: titleProgress })
  if (speakerProgress) activityJobs.push({
    id: 'speaker', label: 'Speaker search',
    detail: speakerProgress.canceling ? 'Canceling…' : speakerProgress.percent ? 'Checking faces…' : 'Reading video frames…',
    percent: speakerProgress.percent || undefined, cancel: cancelSpeakerSearch, canceling: speakerProgress.canceling,
  })
  if (momentRunning) activityJobs.push({ id: 'split', label: 'Find Clips', detail: momentMessage || 'Preparing Find Clips…',
    percent: momentProgress === null ? undefined : Math.round(momentProgress * 100), cancel: stopMomentSearch, canceling: momentStopping })
  const activeJob = activityJobs[0]
  const exportResult = summary && (summary.canceled === summary.total ? 'Export canceled.'
    : [`Saved ${summary.saved} of ${summary.total} clips`, summary.failed && `${summary.failed} failed`,
      summary.canceled && `${summary.canceled} canceled`].filter(Boolean).join(' · '))
  const jobStatus = activeJob && `${activeJob.detail}${activeJob.percent === undefined || activeJob.canceling ? '' : ` ${activeJob.percent}%`}`
  const status = editStatus || jobStatus || exportResult || hint
  const footerRedo = editStatus === 'Undone.' && canRedo
  const footerUndo = Boolean(editStatus) && !footerRedo && canUndo
  const canOpenPanels = hasSource && !loading
  const pickedCount = [...momentPicks].filter(key => !clips.some(clip => momentKey(clip) === key)).length

  const reorderClip = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= clips.length || to >= clips.length || busy) return
    recordEdit()
    setClips(items => {
      const next = items.slice()
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }
  const dragFrom = useRef<number | null>(null)
  const previewClip = (clip: Clip, remaining: number[] = []) => {
    if (disabled || !canMixPreview) return
    selectClip(clip)
    setClipPreview({ id: clip.id, remaining })
  }
  const advanceClipPreview = useEffectEvent((remaining: number[]) => {
    for (const [index, id] of remaining.entries()) {
      const next = clips.find(clip => clip.id === id)
      if (!next) continue
      previewClip(next, remaining.slice(index + 1))
      break
    }
  })
  const startClipPreview = useEffectEvent((request: NonNullable<typeof clipPreview>) => {
    if (!source || loading || selectedId !== request.id || !canMixPreview) return
    if (!previewSegments.length) {
      setNotice('This clip has no footage left on the timeline.')
      advanceClipPreview(request.remaining)
      return
    }
    video.current?.pause()
    musicPlayer.current?.pause()
    setNotice('')
    void sequence.play({
      path: previewPath, range, segments: previewSegments, captions: currentCaptions,
      music: activeMusic, musicPath, muted, bookends, options: { format, framing, position },
      onEnded: request.remaining.length ? () => advanceClipPreview(request.remaining) : undefined,
    })
  })
  useEffect(() => {
    if (clipPreview) startClipPreview(clipPreview)
  }, [clipPreview])
  const playAllClips = () => {
    const [first, ...rest] = clips
    if (first) previewClip(first, rest.map(clip => clip.id))
  }
  const clearClipsDisabled = disabled || !clips.length || busy || captionsRunning || momentRunning
  const clearAllClips = async () => {
    closeToolbarMenu()
    if (clearClipsDisabled) return
    const count = clips.length === 1 ? '1 clip' : `${clips.length} clips`
    if (!await confirm(`Remove ${count} from this project? Your source video and exported files will stay unchanged. You can undo this action.`, {
      title: 'Clear all clips?', okLabel: 'Clear all clips', cancelLabel: 'Cancel',
    })) return
    if (editorState.current.clips !== clips || exportLock.current || captionJob.current) {
      setNotice('The clip list changed or is in use. Please try again.')
      return
    }
    recordEdit()
    stopSequence()
    setClipPreview(null)
    setClipActions(null)
    setClipReviewOpen(false)
    setReviewClipId(null)
    if (selectedId !== null) {
      video.current?.pause()
      musicPlayer.current?.pause()
      playUntil.current = null
      setCaptionsOpen(false)
      setSelectedDesignId(null)
      resetRange()
    }
    setClips([])
    setEditStatus(`Cleared ${count}. Undo restores them.`)
  }
  const clipReviewIndex = reviewPosition(clips, reviewClipId)
  const reviewClip = clips[clipReviewIndex]
  const keptIds = keptClipIds(clips)
  const reviewAt = (index: number) => {
    const clip = clips[index]
    if (!clip) return
    setReviewClipId(clip.id)
    selectClip(clip)
  }
  const markReviewed = (status: ClipReviewStatus) => {
    if (!reviewClip || disabled || busy) return
    if (reviewClip.reviewStatus !== status) {
      recordEdit()
      setClips(items => items.map(clip => clip.id === reviewClip.id ? { ...clip, reviewStatus: status } : clip))
    }
    reviewAt(clips[clipReviewIndex + 1] ? clipReviewIndex + 1 : clipReviewIndex)
  }
  const exportKept = () => {
    if (busy || !keptIds.size) return
    setExportChecked(keptIds)
    setPanel(null)
    setMomentsOpen(false)
    setExportOpen(true)
  }
  const openInEdits = async (clip: Clip) => {
    if (!source || disabled || exportLock.current || busy) return
    if (captionJob.current?.keys.has(`clip-${clip.id}`)) {
      setNotice('Wait for captions to finish before opening this clip in Edits.')
      return
    }
    const selection = prepareHandoff(clip, hasKeptEdit ? keptRanges : null, duration, heardCues)
    if (!selection) {
      setNotice('This clip has no footage left on the timeline.')
      return
    }
    const jobId = crypto.randomUUID()
    const name = clipName(clip)
    const revision = sourceRequest.current
    exportLock.current = true
    video.current?.pause()
    stopSequence()
    setNotice('')
    setHandoff({ name, jobId })
    try {
      const progress = new Channel<number>()
      progress.onmessage = fraction => setHandoff(current => current?.jobId === jobId
        ? { ...current, percent: Math.round(fraction * 100) } : current)
      const extras = await resolveExtras(source.path, designLayersFor(sharedDesign, clip.design ?? []),
        effectiveBookends(projectBookends, clip.bookends), effectiveMusic(projectMusic, clip.music),
        path => invoke<HandoffFile>('probe_media', { path }), mix => invoke<string>('open_music', { track: mix.track }))
      const short = await invoke<VideoInfo>('clip_to_edit', {
        path: source.path, duration: source.duration, parts: selection.parts, progress, jobId,
        options: { format: draftFormat, framing: draftFraming, position: positions[draftFormat], quality: 'compatible' },
      })
      if (revision !== sourceRequest.current) return
      const draft = editFromShort({ id: crypto.randomUUID(), name, now: Date.now() }, draftFormat, short, selection, extras)
      askEdits({ kind: 'clip', draft })
      if (clipRate(clip) !== 1) setNotice(`${name} opened at normal speed. Edits does not take over the ${rateLabel(clipRate(clip))} speed, so set it again there.`)
    } catch (error) {
      if (revision === sourceRequest.current && message(error) !== 'Export canceled.') setNotice(message(error))
    } finally {
      exportLock.current = false
      setHandoff(null)
    }
  }
  const cancelHandoff = () => {
    if (!handoff || handoff.stopping || handoff.percent === undefined) return
    setHandoff({ ...handoff, stopping: true })
    void invoke('cancel_export', { jobId: handoff.jobId }).catch(error => {
      setHandoff(current => current?.jobId === handoff.jobId ? { ...current, stopping: false } : current)
      setNotice(message(error))
    })
  }
  const exportOnly = (clip: Clip) => {
    setExportChecked(new Set([clip.id]))
    setPanel(null)
    setExportOpen(true)
  }
  const duplicateClip = (clip: Clip) => {
    if (busy || clips.length >= MAX_CLIPS) return
    recordEdit()
    const copy = { ...clip, id: nextId.current++, reviewStatus: undefined, title: clip.title ? `${clip.title.slice(0, 73)} (copy)` : undefined }
    setClips(items => items.flatMap(item => item.id === clip.id ? [item, copy] : [item]))
    setClipActions(null)
    selectClip(copy)
  }
  const removeClip = (clip: Clip) => {
    if (captionJob.current?.keys.has(`clip-${clip.id}`)) return
    recordEdit()
    setClipActions(null)
    setClips(items => items.filter(item => item.id !== clip.id))
    if (selectedId === clip.id) setSelectedId(null)
  }
  const addCaptionsFor = (id: number) => {
    const clip = clips.find(item => item.id === id)
    if (!clip) return
    setExportOpen(false)
    captionClip(clip)
  }

  // Clip rows are memoized so a trim drag, a caption keystroke or a wheel pan no
  // longer re-renders every row. They get one never-changing actions object
  // whose methods forward to the handlers of the latest render.
  const rowHandlers: ClipRowActions = {
    select: (clip, clicks) => {
      if (clicks === 1) renameClick.current = clip.id
      if (clipReviewOpen && clips.some(item => item.id === clip.id)) setReviewClipId(clip.id)
      selectClip(clip)
    },
    doubleClick: (clip, locked) => {
      if (locked || renameClick.current !== clip.id) return
      renameClick.current = null
      setRenaming(clip.id)
    },
    startRename: id => { renameClick.current = null; setRenaming(id) },
    cancelRename: () => setRenaming(null),
    rename: renameClip,
    reorder: reorderClip,
    dragStart: index => { dragFrom.current = index },
    isDragging: () => dragFrom.current !== null,
    drop: index => {
      if (dragFrom.current !== null && index >= 0) reorderClip(dragFrom.current, index)
      dragFrom.current = null
    },
    dragEnd: () => { dragFrom.current = null },
    toggleMenu: id => setClipActions(current => current === id ? null : id),
    closeMenu: closeClipActions,
    preview: previewClip,
    retitle: clip => void titleClip(clip),
    captions: captionClip,
    tighten: clip => tightenClips([clip]),
    update: updateClip,
    duplicate: duplicateClip,
    openInEdits,
    exportOnly,
    remove: removeClip,
  }
  const rowHandlersRef = useRef(rowHandlers)
  rowHandlersRef.current = rowHandlers
  const rowActions = useMemo<ClipRowActions>(() => {
    const latest = () => rowHandlersRef.current
    return {
      select: (clip, clicks) => latest().select(clip, clicks),
      doubleClick: (clip, locked) => latest().doubleClick(clip, locked),
      startRename: id => latest().startRename(id),
      cancelRename: () => latest().cancelRename(),
      rename: (id, title) => latest().rename(id, title),
      reorder: (from, to) => latest().reorder(from, to),
      dragStart: index => latest().dragStart(index),
      isDragging: () => latest().isDragging(),
      drop: index => latest().drop(index),
      dragEnd: () => latest().dragEnd(),
      toggleMenu: id => latest().toggleMenu(id),
      closeMenu: () => latest().closeMenu(),
      preview: clip => latest().preview(clip),
      retitle: clip => latest().retitle(clip),
      captions: clip => latest().captions(clip),
      tighten: clip => latest().tighten(clip),
      update: clip => latest().update(clip),
      duplicate: clip => latest().duplicate(clip),
      openInEdits: clip => latest().openInEdits(clip),
      exportOnly: clip => latest().exportOnly(clip),
      remove: clip => latest().remove(clip),
    }
  }, [])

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

  const RAIL: { id: Exclude<Panel, null>; label: string; icon: ReactNode; badge?: number; busy?: boolean }[] = [
    { id: 'captions', label: 'Captions', icon: <Subtitles size={19} />, busy: captionsRunning },
    { id: 'transcript', label: 'Transcript', icon: <AudioLines size={19} />, busy: listening !== null },
    { id: 'design', label: 'Design', icon: <Layers size={19} />, badge: activeDesign.length || undefined },
    { id: 'music', label: 'Music', icon: <Music2 size={19} /> },
    { id: 'bookends', label: 'Intro/Outro', icon: <Clapperboard size={19} /> },
    { id: 'frame', label: 'Frame', icon: <Crop size={19} /> },
  ]

  const noVideo = !hasSource || loading
  const canExport = hasSource && !loading && (clips.length > 0 || !sections.length || hasKeptEdit)
  const nextStep = busy || publisher.busy ? 'export' : editorStep({
    hasSource,
    readyToSplit: sourceHasNoAudio || transcript.length > 0 || sections.length > 0 ||
      (momentCache.current.revision === sourceRequest.current && momentCache.current.batches.length > 0),
    canExportEdits: clips.length > 0 || hasKeptEdit,
    canTighten: canTighten && !captionsRunning,
  })
  const showHint = !(folderTarget && nextStep === 'transcribe') && !settingsOpen && !loading && !busy && visibleHint === nextStep
  useEffect(() => {
    if (settingsOpen || loading || busy || publisher.busy) return
    if (seenHints.current.has(nextStep)) {
      setVisibleHint(null)
      return
    }
    seenHints.current.add(nextStep)
    setVisibleHint(nextStep)
    setGuidance(current => ({ ...current, seenEditorHints: [...current.seenEditorHints, nextStep] }))
  }, [nextStep, settingsOpen, loading, busy, publisher.busy])
  const splitDetail = splitOutcome(splitMode, Boolean(selectedClip))
  const showSplit = (tab: 'find' | 'time' = 'find') => {
    setFindTab(tab)
    setMomentsOpen(true)
    if (tab === 'find') requestAnimationFrame(() => askInput.current?.focus())
  }
  const stepButton = nextStep === 'export' || (folderTarget && nextStep === 'transcribe') ? null : {
    import: { label: 'Import', icon: <FolderOpen size={15} />, run: () => void chooseVideo(), disabled: loading },
    transcribe: { label: listening === null ? 'Transcribe' : 'Transcribing…', icon: listening === null ? <AudioLines size={15} /> : <LoaderCircle size={15} className="spin" />,
      run: () => void listenToVideo(), disabled: loading || listening !== null },
    split: { label: 'Split', icon: <Split size={15} />, run: () => showSplit(sourceHasNoAudio ? 'time' : 'find'), disabled: loading },
    tighten: { label: 'Tighten', icon: <WandSparkles size={15} />, run: () => tightenClips(clips), disabled: loading },
  }[nextStep]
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

  // Home includes Settings opened from Home: the bar stays plain until a workspace is open.
  const onHome = appTab === 'projects'
  const homeStats = [
    projects.length && `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`,
    folders.length && `${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}`,
    edits.length && `${edits.length} ${edits.length === 1 ? 'edit' : 'edits'}`,
  ].filter(Boolean).join(' · ')

  return (
    <div className="app" onContextMenu={openContextMenu}>
      {voiceSource && <StudioVoice source={voiceSource} close={() => setVoiceSource(null)} />}
      <header className={`topbar${!onHome ? ' framed' : ''}`}>
        <div className="brand" data-tauri-drag-region><span className="brand-mark"><Scissors size={17} /></span><b className="brand-name">MiniVidCut</b></div>
        {(!onHome || homeStats) && <span className="brand-bar" aria-hidden="true" />}
        {/* Home stays plain: the workspace tabs and the search box appear once something is open. */}
        {!onHome && <nav className="app-tabs" aria-label="Workspace">
          {TABS.map(tab => <button key={tab} type="button" aria-pressed={appTab === tab}
            onClick={() => { setAppTab(tab); setSettingsOpen(false) }}>{TAB_LABELS[tab]}</button>)}
        </nav>}
        {onHome && homeStats && <small className="project-stats" data-tauri-drag-region>{homeStats}</small>}
        {appTab === 'clips' && source && <ProjectTitle name={projectName || baseName} disabled={projectBusy} renameSignal={renameSignal}
          onRename={name => { if (activeProjectId.current) renameProject(activeProjectId.current, name) }} />}
        {appTab === 'clips' && source && <small className="project-stats" data-tauri-drag-region title={source.name}>{stamp(duration)} · {clips.length} {clips.length === 1 ? 'clip' : 'clips'}</small>}
        <div className="title-centre" ref={setCrumbHost} hidden={appTab !== 'edits'} />
        <div className="title-slot" data-tab={appTab} ref={setTitleHost} hidden={appTab !== 'edits' && appTab !== 'record' && !recordingNow} />
        {linkProgress && <button type="button" className="icon-button link-import-progress"
          aria-label={linkPercent === undefined ? 'Video import in progress. Show Activity' : `Video import ${linkPercent}%. Show Activity`}
          title="Show import progress" popoverTarget={EDITOR_ACTIVITY_ID}>
          <span className={`export-ring${linkPercent === undefined ? ' link-import-spinning' : ''}`} aria-hidden="true">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" />
              <circle cx="12" cy="12" r="9" pathLength="100" strokeDasharray={`${linkPercent ?? 25} 100`} /></svg>
          </span>
        </button>}
        <div className="titlebar-space" data-tauri-drag-region />
        {!onHome && <button type="button" className="ask" onClick={() => setPaletteOpen(true)} aria-haspopup="dialog" title="Search every action (Ctrl K)">
          <Search size={16} aria-hidden="true" />
          <span>Search actions</span>
          <kbd aria-hidden="true">Ctrl K</kbd>
        </button>}
        {!onHome && <div className="titlebar-space" data-tauri-drag-region />}
        <div className="top-actions">
          <UpdatePrompt update={updates} />
          {appTab === 'clips' && hasSource && folderTarget && !multipleVideos && <button className="button outline small" onClick={() => togglePanel('videos')}>Folder</button>}
          <div className="title-action" ref={setActionHost} hidden={appTab !== 'edits'} />
          <button className="icon-button pill-icon settings-trigger" aria-label="Settings" title="Settings"
            aria-pressed={settingsOpen} onClick={() => { setMomentsOpen(false); setSettingsOpen(open => !open) }}><SettingsIcon size={16} /></button>
          {appTab === 'clips' && hasSource && <button type="button" className={`button ${nextStep === 'export' ? 'primary' : 'outline'} export-trigger`} aria-haspopup="dialog"
            aria-describedby={showHint && nextStep === 'export' ? 'editor-guidance' : undefined}
            disabled={!canExport} onClick={() => { setVisibleHint(null); openExport() }}>
            {busy ? <span className="export-ring" role="progressbar" aria-label="Export progress" aria-valuenow={summary?.percent ?? 0}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" />
                <circle cx="12" cy="12" r="9" pathLength="100" strokeDasharray={`${summary?.percent ?? 0} 100`} /></svg>
            </span> : <ArrowDownToLine size={15} />}
            {busy ? `Exporting ${summary?.percent ?? 0}%` : `Export${clips.length ? ` ${clips.length}` : ''}`}
          </button>}
          {appTab === 'clips' && hasSource && stepButton && <button type="button" className="button primary next-step" disabled={stepButton.disabled}
            title={nextStep === 'tighten' ? TIGHTEN_OUTCOME : undefined}
            aria-describedby={showHint ? 'editor-guidance' : undefined}
            onClick={() => { setVisibleHint(null); stepButton.run() }}>{stepButton.icon} {stepButton.label}</button>}
        </div>
        {isTauri() && <div className="window-controls" role="group" aria-label="Window controls">
          <button aria-label="Minimize" title="Minimize" onClick={() => runWindowAction('minimize')}><Minus size={15} /></button>
          <button aria-label={maximized ? 'Restore' : 'Maximize'} title={maximized ? 'Restore' : 'Maximize'} onClick={() => runWindowAction('toggleMaximize')}>
            {maximized ? <Copy size={13} /> : <Square size={12} />}
          </button>
          <button className="window-close" aria-label="Close" title="Close" onClick={() => runWindowAction('close')}><X size={16} /></button>
        </div>}
      </header>
      <Settings open={settingsOpen} onClose={() => { setSettingsOpen(false); setSettingsSection(undefined) }} section={settingsSection} update={updates}
        preferences={preferences} onPreferences={setPreferences} projectName={source ? projectName || baseName : ''} projectMeta={source ? `${stamp(duration)} · ${clips.length} ${clips.length === 1 ? 'clip' : 'clips'}` : ''}
        autoTitles={autoTitles} onToggleAutoTitles={() => void toggleAutoTitles()}
        exportFolder={exportFolder} onChooseExportFolder={() => void chooseExportFolder()} onClearExportFolder={clearExportFolder}
        onModelsChanged={(removed) => {
          if (removed) {
            localStorage.removeItem(TITLE_DOWNLOAD_KEY)
            localStorage.removeItem(AUTO_TITLES_KEY)
            setAutoTitles(false)
          }
          void refreshCaptionModel().catch(() => {})
        }} />
      {appTab === 'clips' && folderTarget && <FolderProject target={folderTarget} busy={projectBusy} dock={folderDock}
        activeId={activeProjectId.current} onCount={setFolderCount} results={folderResults}
        search={folderSearch} onSearchDone={() => setFolderSearch(null)}
        confirmLocal={() => confirmTitleDownload(false, true, true)} onShowVideos={() => togglePanel('videos')}
        withSpeech={withSpeech} onStop={() => cancelSpeech('folder')} onTranscript={showFolderTranscript}
        onBeforeRename={saveActiveProject}
        onActiveShots={item => {
          const fresh = (item.shots ?? []).filter(shot => !clips.some(clip => shot.start < clip.end && shot.end > clip.start))
          const added = shotsToClips(fresh, nextId.current, duration)
          if (clips.length + added.length > MAX_CLIPS) throw new Error('Remove some clips before adding these clips.')
          if (added.length) {
            recordEdit()
            nextId.current += added.length
            setClips(items => [...items, ...added])
          }
        }}
        onPlay={() => void video.current?.play().catch(() => setPlaying(false))}
        onOpenVideo={openFolderVideo} onOpenAiSettings={openAiSettings}
        onClose={() => {
          if (hasSource) { void goHome(); return }
          setFolders(readLibraries(localStorage))
          setFolderTarget(null)
          setAppTab('projects')
          setPanel(current => current === 'videos' ? 'captions' : current)
        }} />}
      {appTab === 'projects' && !settingsOpen && <ProjectsHome projects={projects} folders={folders} edits={edits} busy={projectBusy} recording={recordable}
        onNewFolder={() => { setFolderTarget({ kind: 'new' }); setAppTab('clips') }} onOpenFolder={id => { setFolderTarget({ kind: 'open', id }); setAppTab('clips') }}
        status={loading ? 'Opening video…' : linkProgress ? 'Preparing video… Editing opens as soon as footage is ready.' : ''}
        onNew={() => { setVisibleHint(null); void chooseVideo() }} onOpenLink={url => void importVideoLink(url)}
        onRecord={showRecord} onNewEdit={() => askEdits({ kind: 'new' })} onOpenEdit={id => askEdits({ kind: 'open', id })}
        onDeleteEdit={id => void deleteEdit(id)}
        onOpen={id => { if (id === activeProjectId.current && hasSource) setAppTab('clips'); else void openProject(id) }} onRename={renameProject}
        onDuplicate={id => void duplicateProject(id)} onDelete={id => void deleteProject(id)} />}
      {appTab === 'clips' && !hasSource && !settingsOpen && !folderTarget && <section className="tab-empty" aria-label="Clips">
        <Scissors size={30} aria-hidden="true" />
        <h2>No video open</h2>
        <p>Open a video to cut it into clips, or pick a project you worked on before.</p>
        <div className="tab-empty-actions">
          <button type="button" className="button primary" disabled={projectBusy} onClick={() => { setVisibleHint(null); void chooseVideo() }}>Open a video</button>
          <button type="button" className="button outline" onClick={() => setAppTab('projects')}>Go home</button>
        </div>
      </section>}
      {recordOpened && <RecordView hidden={settingsOpen || appTab !== 'record'} titleHost={titleHost} exporting={busy} renameSignal={recordRename}
        onActive={setRecordingNow} onShow={showRecord} onOpenInClips={(path, marks, length) => void loadVideo(path, undefined, false, undefined, marks.length ? { projectId: newProjectId(), clips: momentClips(marks, length) } : undefined).then(opened => { if (opened) setAppTab('clips') })} />}
      {handoff && <dialog role="dialog" className="shortcut-dialog edit-handoff" aria-label="Opening in Edits"
        ref={node => { if (node && !node.open) node.showModal() }}
        onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); cancelHandoff() }}>
        <h2 className="display-title">Opening in Edits</h2>
        <p>Saving a separate copy of “{handoff.name}”</p>
        <progress aria-label="Preparing short" max={100} value={handoff.percent} />
        <button className="button outline small" disabled={handoff.stopping || handoff.percent === undefined}
          onClick={cancelHandoff}>{handoff.stopping ? 'Canceling…' : 'Cancel'}</button>
      </dialog>}
      <EditsView hidden={settingsOpen || appTab !== 'edits'} titleHost={titleHost} crumbHost={crumbHost} actionHost={actionHost} fromClips={source ? { path: source.path, name: source.name, duration: source.duration, width: source.width, height: source.height, previewPath, transcript } : null}
        preferences={preferences} request={editRequest} onList={setEdits} onPreferences={setPreferences} onOpenAiSettings={openAiSettings}
        onTranscribe={transcribeMedia} onCancelTranscribe={() => cancelSpeech('edits')} onOpenProjects={() => setAppTab('projects')} />
      <main hidden={settingsOpen || !hasSource || appTab !== 'clips'} className={`workspace${timelineZoom > 1 ? ' timeline-zoomed' : ''}${sections.length ? ' reviewing' : ''}${hasSource ? ' docked' : ''}${momentsOpen && hasSource ? ' finding' : ''}`}>
        <nav className="rail" aria-label="Tools">
          {multipleVideos && <button id="rail-videos" className="rail-button" aria-pressed={!momentsOpen && panel === 'videos'}
            aria-controls="videos-panel" disabled={!canOpenPanels} onClick={() => togglePanel('videos')}>
            <Film size={19} /><span>Videos</span>
          </button>}
          <button id="rail-smart-split" className="rail-button" aria-pressed={momentsOpen} aria-controls="find-panel" aria-expanded={momentsOpen}
            disabled={!hasSource || loading} title="Find Clips: search with AI or split by time (/)"
            onClick={() => setMomentsOpen(open => !open)}>
            {momentRunning || folderSearch ? <LoaderCircle size={19} className="spin" /> : <Sparkles size={19} />}
            <span>Find Clips</span>
          </button>
          {RAIL.map(item => <button key={item.id} id={`rail-${item.id}`} className="rail-button" aria-pressed={!momentsOpen && panel === item.id}
            aria-controls={`${item.id}-panel`} disabled={!canOpenPanels || ((item.id === 'design' || item.id === 'bookends') && busy)}
            onClick={() => togglePanel(item.id)}>
            {item.busy ? <LoaderCircle size={19} className="spin" /> : item.icon}
            <span>{item.label}</span>
            {item.badge !== undefined && <em className="rail-badge">{item.badge}</em>}
          </button>)}
        </nav>

        {(momentsOpen || multipleVideos) && hasSource && <section hidden={!momentsOpen} className="find-panel" id="find-panel" aria-label="Find clips" onKeyDown={event => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          if (presetMenu) { setPresetMenu(false); return }
          setMomentsOpen(false)
          askInput.current?.blur()
        }}>
          <div className="seg wide find-tabs" role="tablist" aria-label="Find Clips mode">
            <button type="button" role="tab" aria-selected={findTab === 'find'} aria-pressed={findTab === 'find'} onClick={() => setFindTab('find')}><Sparkles size={13} /> Find Clips</button>
            <button type="button" role="tab" aria-selected={findTab === 'time'} aria-pressed={findTab === 'time'} onClick={() => setFindTab('time')}><Split size={13} /> Split by Time</button>
          </div>
          {findTab === 'find' && <>
            {multipleVideos && <Choice label="Search" value={wholeFolder ? 'folder' : 'current'} disabled={Boolean(folderSearch) || momentRunning}
              options={[{ value: 'folder', label: `All ${folderCount} videos` }, { value: 'current', label: 'Current video' }]}
              onChange={value => setWholeFolder(value === 'folder')} />}
            <div className="find-ask-wrap">
              <form className="find-ask" role="search" onSubmit={event => {
                event.preventDefault()
                const text = askInput.current?.value.trim() ?? ''
                if (text.startsWith('/')) {
                  if (presetMatches[0]) choosePreset(presetMatches[0])
                  return
                }
                setPresetMenu(false)
                requestSearch(text || DEFAULT_MOMENT_QUERY)
              }}>
                <button type="button" className="find-menu-button" aria-label="Quick searches" aria-haspopup="menu" aria-expanded={presetMenu}
                  title="Quick searches (or type / in the box)" onClick={() => { setPresetFilter(''); setPresetMenu(open => !open) }}>
                  {momentRunning ? <LoaderCircle size={15} className="spin" aria-label="Finding clips" /> : <Sparkles size={15} />}
                </button>
                <input ref={askInput} name="prompt" maxLength={240} aria-label="Describe the clips to find"
                  autoComplete="off" defaultValue={momentQuery} disabled={Boolean(folderSearch) || !hasSource || loading} placeholder="Describe the clips. Add “from 5:00:00” or “between 20 and 40 minutes” to search only part of the video"
                  onChange={event => {
                    const text = event.target.value
                    if (text.startsWith('/')) { setPresetMenu(true); setPresetFilter(text.slice(1).trim().toLowerCase()) }
                    else setPresetFilter('')
                  }} />
              </form>
              {presetMenu && <div className="find-menu" role="menu" aria-label="Quick searches">
                {presetMatches.length ? presetMatches.map(preset => <button key={preset.id} type="button" role="menuitem" disabled={momentRunning || loading}
                  title={preset.request} onClick={() => choosePreset(preset)}>
                  {PRESET_ICONS[preset.id]}<span>{preset.label}</span>
                </button>) : <p className="find-menu-empty">No quick search matches. Press Enter to search for “{presetFilter}” instead.</p>}
              </div>}
            </div>
            {agentIssue && !momentRunning && <div className="agent-fix">
              <AgentSetup only={agentIssue} preferences={preferences} onPreferences={setPreferences}
                onDone={() => { setAgentIssue(null); setMomentStatus('Signed in. Run your search again.') }} />
            </div>}
            <div className="find-options">
              <div className="find-row">
                <span>Length</span>
                <div className="seg" role="group" aria-label="Maximum clip length">
                  {[15, 30, 60].map(seconds => <button key={seconds} type="button" aria-pressed={momentLength === seconds} onClick={() => setMomentLength(seconds)}>{seconds}s</button>)}
                  <label className="seg-custom"><input type="number" min={1} max={120} aria-label="Custom maximum seconds" value={momentLength}
                    onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setMomentLength(Math.max(1, Math.min(120, Math.round(value)))) }} />s</label>
                </div>
              </div>
              <div className="find-row">
                <span>Count</span>
                <div className="seg" role="group" aria-label="Number of suggestions">
                  {[3, 5, 10].map(count => <button key={count} type="button" aria-pressed={momentCount === count} onClick={() => setMomentCount(count)}>{count}</button>)}
                  <label className="seg-custom"><input type="number" min={1} max={MAX_CLIPS} aria-label="Custom number of suggestions" value={momentCount}
                    onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) setMomentCount(Math.max(1, Math.min(MAX_CLIPS, Math.round(value)))) }} /></label>
                </div>
                <button className="button primary small" disabled={momentRunning || loading || Boolean(folderSearch)}
                  onClick={() => requestSearch(askInput.current?.value.trim().replace(/^\/.*$/, '') || DEFAULT_MOMENT_QUERY)}><Sparkles size={14} /> Find</button>
              </div>
            </div>
            {!searchFolder && <>
            {momentRunning ? <div className="find-progress">
              <p role="status">{momentMessage}</p>
              <button className="button outline small" onClick={stopMomentSearch} disabled={momentStopping}>{momentStopping ? 'Stopping…' : 'Stop'}</button>
              <div className="thin-bar"><i style={{ width: `${Math.round((momentProgress ?? 0) * 100)}%` }} /></div>
            </div> : momentMessage ? <p className="find-status" role="status">{momentMessage}</p>
              : !moments.length && <p className="find-status">Describe what you want in plain words, like “the funniest moments”, or type / for ideas. {preferences.aiProvider === 'local'
                ? <>The transcript is searched on this device. <button type="button" className="link-button" onClick={openAiSettings}>Use Claude Code, Codex or OpenCode instead</button></>
                : `The transcript text is sent to ${agentMeta(preferences.aiProvider).name} to pick the clips.`}</p>}
            {moments.length > 0 && <ol className="find-results">{moments.map((moment, index) => {
              const key = momentKey(moment)
              const added = clips.some(clip => clip.start === moment.start && clip.end === moment.end)
              return <li key={key} className={momentPicks.has(key) && !added ? 'picked' : ''}>
                <input type="checkbox" className="check" checked={added || momentPicks.has(key)} disabled={added}
                  aria-label={`Select suggestion ${index + 1}`} onChange={() => setMomentPicks(current => {
                    const next = new Set(current)
                    if (next.has(key)) next.delete(key)
                    else next.add(key)
                    return next
                  })} />
                <span className="find-thumb" style={{ aspectRatio: activeFormat.aspect }}>{clipFrames[moment.start] && <img alt="" src={clipFrames[moment.start]} />}</span>
                <span className="find-text"><q title={moment.text}>{moment.text}</q>
                  <small><span className="duration-chip">{clipDuration(moment.end - moment.start)}</span> {stamp(moment.start)} · <button className="link-button" disabled={preview !== 'direct' && preview !== 'proxy'}
                    onClick={() => previewMoment(moment)}><Play size={11} /> preview</button></small>
                  {moment.reason && <small className="find-reason">{moment.reason}</small>}</span>
                <span className="find-rank" title="Order the AI ranked this suggestion">{added ? <><Check size={13} /> Added</> : `#${index + 1}`}</span>
              </li>
            })}</ol>}
            {moments.length > 0 && <div className="find-footer">
              <span>{pickedCount} selected</span>
              <button className="button outline small" disabled={momentRunning} onClick={clearMoments}>Clear</button>
              <button className="button primary small" disabled={busy || !pickedCount}
                onClick={addPickedMoments}>{pickedCount ? `Add ${pickedCount} ${pickedCount === 1 ? 'clip' : 'clips'}` : 'Add clips'}</button>
            </div>}
            </>}
          </>}
          {multipleVideos && <div ref={setFolderResults} className="folder-search" hidden={!searchFolder || findTab !== 'find'} />}
          {findTab === 'time' && <div className="find-time">
            <div className="find-time-head">
              <span>Split the range into equal parts</span>
              <div className="seg split-mode" role="group" aria-label="Split behavior">
                <button type="button" aria-pressed={splitMode === 'mark'} onClick={() => setSplitMode('mark')}>Mark only</button>
                <button type="button" aria-pressed={splitMode === 'add'} onClick={() => setSplitMode('add')}>Split &amp; add</button>
              </div>
            </div>
            <p className="find-status" id="split-outcome">{splitDetail}</p>
            <div className="find-presets" role="group" aria-label="Split the trim range" aria-describedby="split-outcome">
              <button type="button" className="find-preset" disabled={trimDisabled || !canSaveRange || editingCaptionJob} onClick={splitAtPlayhead}><Split size={13} /> At playhead</button>
              {[15, 30, 60, 120, 300].map(seconds => <button key={seconds} type="button" className="find-preset" disabled={trimDisabled || !canSaveRange || editingCaptionJob}
                onClick={() => splitParts(splitRange(range, seconds))}><Split size={13} /> {seconds < 60 ? `Every ${seconds}s` : `Every ${seconds / 60} min`}</button>)}
            </div>
          </div>}
        </section>}

        <section className="viewer" aria-label="Video preview">
          <div className={`stage ${format} ${dragging ? 'dragging' : ''}`}>
            {hasSource ? (
              <>
                {[previousClip, nextClip].map((clip, side) => clip && <button key={side ? 'next' : 'previous'} className={`neighbor ${side ? 'next' : 'previous'}`}
                  title={`${side ? 'Next' : 'Previous'} clip · ${clipName(clip)}`} disabled={disabled}
                  onClick={() => selectClip(clip)}>
                  <span className="neighbor-frame">{clipFrames[clip.start] && <img alt="" src={clipFrames[clip.start]}
                    style={{ objectFit: framing === 'fill' ? 'cover' : 'contain', objectPosition }} />}</span>
                  <span className="neighbor-title">{clipName(clip)}</span>
                </button>)}
                <div className={`canvas ${format} ${canPosition ? 'can-pan' : ''} ${panning ? 'panning' : ''}`}
                  onPointerDown={sequenceActive ? undefined : startPan} onPointerMove={movePan} onLostPointerCapture={endPan}>
                  {preview !== 'preparing' && preview !== 'unavailable' && (
                    <video key={`${sourceRequest.current}:${previewPath}`} ref={video} className={framing} src={convertFileSrc(previewPath)} muted={muted}
                      preload="auto" playsInline hidden={Boolean(sequence.path)} style={{ objectPosition }}
                      onClick={canPosition ? undefined : togglePlay}
                      onLoadedMetadata={event => {
                        const { videoWidth, videoHeight } = event.currentTarget
                        setPreviewAspect(videoHeight > 0 ? videoWidth / videoHeight : 0)
                        event.currentTarget.currentTime = Math.min(playbackClock.get(), event.currentTarget.duration)
                        if (resumeAfterSourceSwap.current) {
                          resumeAfterSourceSwap.current = false
                          void event.currentTarget.play().catch(() => setPlaying(false))
                        }
                      }}
                      onTimeUpdate={event => {
                        if (performance.now() < ignoreTimeUpdateUntil.current) return
                        const player = event.currentTarget
                        const stop = playUntil.current
                        if (!player.paused && stop !== null && player.currentTime >= stop) {
                          player.pause()
                          seek(stop)
                        } else setPlaybackTime(Math.min(duration, player.currentTime))
                        syncMusic()
                      }}
                      onPlay={() => setPlaying(true)} onPlaying={() => syncMusic(true)}
                      onSeeking={() => musicPlayer.current?.pause()} onSeeked={() => syncMusic(true)}
                      onWaiting={() => musicPlayer.current?.pause()}
                      onPause={() => { setPlaying(false); musicPlayer.current?.pause() }}
                      onEnded={() => { setPlaying(false); musicPlayer.current?.pause() }}
                      onError={() => void useProxy()}
                    />
                  )}
                  {musicPath && canMixPreview && <audio key={musicPath} ref={setMusicPlayer}
                    src={convertFileSrc(musicPath)} preload="metadata" loop
                    onLoadedMetadata={() => syncMusic(true)}
                    onError={() => setNotice('This track could not play in preview. You can still export it.')} />}
                  {!sequence.path && activeCaptions && activeCaptions.cues.length > 0 && preview !== 'preparing' && preview !== 'unavailable' &&
                    <CaptionPreview key={previewPath} track={activeCaptions} format={format} video={video}
                      editable={showCaptionEditor && !editingCaptionJob} onStyle={saveCaptionStyle} />}
                  {sequence.stage}
                  {!sequence.path && activeDesign.length > 0 && <DesignPreview key={`${addDesignKey}:${format}`} layers={activeDesign} images={designImages.images}
                    format={format} selectedId={selectedLayerId} editable={panel === 'design' && !disabled && !busy}
                    onSelect={setSelectedDesignId} onChange={next => {
                      const entry = designEntries.find(item => item.layer.id === next.id)
                      if (entry) changeDesign(entry, next)
                    }} />}
                  {guide !== 'off' && <EditGuides guide={guide} portrait={format === 'portrait'} />}
                </div>
                {!sequenceActive && (preview === 'preparing' || preview === 'unavailable') && <div className="stage-message">
                  {preview === 'preparing' && <LoaderCircle size={24} className="spin" />}
                  {preview === 'preparing' ? 'Preparing a playable preview…' : 'Preview unavailable. You can still set times and export.'}
                </div>}
                {sequence.preparing && <div className="stage-message" role="status">
                  <LoaderCircle size={22} className="spin" /> Preparing full clip preview…
                  <button className="button outline small" onClick={stopSequence}>Cancel</button>
                </div>}
              </>
            ) : (
              <div className="import">
                <div className="import-graphic" aria-hidden="true"><div /><div /><span><Clapperboard size={31} strokeWidth={1.5} /></span></div>
                <h1>{linkProgress ? 'Preparing video…' : 'Drop a long video here'}</h1>
                <p>{linkProgress ? 'Editing opens as soon as footage is ready.' : 'Then describe the clips you want, or mark them by hand.'}</p>
                <button className="button outline browse" onClick={() => { setVisibleHint(null); void chooseVideo() }} disabled={loading || Boolean(linkProgress)}>
                  {loading ? <LoaderCircle size={17} className="spin" /> : <FolderOpen size={17} />} {loading ? 'Opening video…' : 'Browse files'}
                </button>
                <span className="file-types">MP4, MOV, MKV, WebM and more</span>
              </div>
            )}
            {dragging && <div className="drop-overlay"><FolderOpen size={28} /> {panel === 'music' ? 'Drop to import music' : 'Drop to open video'}</div>}
          </div>
          <div className="transport">
            <div className="seg format-options" role="group" aria-label="Output format">
              {(Object.keys(FORMATS) as Format[]).map(option => <button key={option} title={`${FORMATS[option].label} ${FORMATS[option].ratio}`}
                aria-pressed={option === format} disabled={selectedLocked} onClick={() => setFormat(option)}>{FORMATS[option].ratio}</button>).reverse()}
            </div>
            <button className="icon-button compact" aria-label="Seek back 5 seconds" title="Back 5 seconds (Shift ←)" disabled={disabled} onClick={() => seekPlayback(-5)}><Rewind size={15} /></button>
            <button className="icon-button compact" aria-label="Seek back 1 second" data-step title="Back 1 second (←)" disabled={disabled} onClick={() => seekPlayback(-1)}><ChevronLeft size={16} /></button>
            <button className="icon-button play" aria-label={sequence.preparing ? 'Cancel clip preview' : playerPlaying ? 'Pause' : 'Play'} title="Play / pause (Space)"
              onClick={togglePlay} disabled={!source || (!sequenceKey && !canMixPreview)}>
              {sequence.preparing ? <Square size={14} /> : playerPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
            </button>
            <button className="icon-button compact" aria-label="Seek forward 1 second" data-step title="Forward 1 second (→)" disabled={disabled} onClick={() => seekPlayback(1)}><ChevronRight size={16} /></button>
            <button className="icon-button compact" aria-label="Seek forward 5 seconds" title="Forward 5 seconds (Shift →)" disabled={disabled} onClick={() => seekPlayback(5)}><FastForward size={15} /></button>
            <ClockDisplay duration={compact ? timelineDuration : duration} toView={toView} />
            {sequence.path && <button className="icon-button compact" title="Return to source preview" aria-label="Return to source preview" onClick={closeClipPreview}><X size={16} /></button>}
            <div className="transport-audio" role="group" aria-label="Preview audio">
              <button className="icon-button compact mute" aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'} disabled={!source} onClick={() => {
                const next = !muted
                setMuted(next)
                if (sequence.player.current) sequence.player.current.setMuted(next)
              }}>
                {muted || !previewVolume ? <VolumeX size={17} /> : <Volume2 size={17} />}
              </button>
              <input className="slim-range" style={{ '--fill': (muted ? 0 : previewVolume) / 100 } as CSSProperties}
                aria-label="Preview volume" title="Preview volume" type="range" min={0} max={100}
                value={muted ? 0 : previewVolume} disabled={!source}
                onChange={event => {
                  setPreviewVolume(event.target.valueAsNumber)
                  setMuted(false)
                  if (sequence.player.current) sequence.player.current.setMuted(false)
                }} />
            </div>
          </div>
        </section>

        {hasSource && folderTarget && <div ref={setFolderDock} className="sheet right folder-dock"
          hidden={panel !== 'videos'} />}

        {hasSource && <section className="sheet left clips-sheet" id="clips-panel" aria-labelledby="clips-title">
          <header className="sheet-head">
            <div><h2 id="clips-title" className="display-title">Clips</h2>
              <p>{clips.length ? `${clips.length} ${clips.length === 1 ? 'clip' : 'clips'} · ${clipDuration(totalClipSeconds)} total` : 'Nothing cut yet'}</p></div>
            <button className="button outline small" disabled={disabled} onClick={() => { setMomentsOpen(true); askInput.current?.focus() }}><Sparkles size={14} /> {clips.length ? 'Find more' : 'Find clips'}</button>
            <button type="button" className="icon-button compact boxed" title="Clips actions" aria-label="Clips actions"
              aria-expanded={toolbarMenu === 'clips'} aria-controls={toolbarMenu === 'clips' ? 'clips-toolbar-actions' : undefined}
              disabled={disabled} onClick={() => setToolbarMenu(current => current === 'clips' ? null : 'clips')}><Ellipsis size={17} /></button>
            {toolbarMenu === 'clips' && <ClipActions id="clips-toolbar-actions" label="Clips actions" onClose={closeToolbarMenu}>
              <button type="button" disabled={!selectedClip || !canMixPreview} onClick={() => {
                closeToolbarMenu()
                if (selectedClip) previewClip(selectedClip)
              }}><Play size={14} /> Play selected clip</button>
              <button type="button" disabled={!clips.length || !canMixPreview} onClick={() => {
                closeToolbarMenu()
                playAllClips()
              }}><Play size={14} /> Play all clips</button>
              <button type="button" className="danger" disabled={clearClipsDisabled} onClick={clearAllClips}>
                <Trash2 size={14} /> Clear all clips
              </button>
            </ClipActions>}
          </header>
          {clipReviewOpen && reviewClip && <section className="clip-review-controls" id="clip-review-controls" aria-label="Clip review"
              onKeyDown={event => {
                const option = REVIEW_OPTIONS.find(option => option.key === event.key)
                if (!option || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
                event.preventDefault()
                event.stopPropagation()
                markReviewed(option.value)
              }}>
              <div className="clip-review-navigation">
                <button type="button" className="icon-button compact" aria-label="Previous clip to review"
                  disabled={disabled || busy || clipReviewIndex === 0} onClick={() => reviewAt(clipReviewIndex - 1)}><ChevronLeft size={16} /></button>
                <span role="status" title={clipName(reviewClip)}>{clipReviewIndex + 1}/{clips.length} · {clipName(reviewClip)}</span>
                <button type="button" className="icon-button compact" aria-label="Next clip to review"
                  disabled={disabled || busy || clipReviewIndex === clips.length - 1} onClick={() => reviewAt(clipReviewIndex + 1)}><ChevronRight size={16} /></button>
                <button type="button" className="icon-button compact" aria-label="Preview clip under review"
                  disabled={disabled || !canMixPreview} onClick={() => previewClip(reviewClip)}><Play size={14} /></button>
              </div>
              <div className="clip-review-decisions">{REVIEW_OPTIONS.map(option =>
                <button type="button" key={option.value} className="button outline small" title={`${option.label} (${option.key})`}
                  aria-keyshortcuts={option.key} aria-pressed={reviewClip.reviewStatus === option.value}
                  disabled={disabled || busy} onClick={() => markReviewed(option.value)}>{option.label}</button>)}</div>
            </section>}
          {source?.linked && !source.partial && <button type="button" className="button outline small"
            disabled={disabled || busy || savingLinkedVideo || preview === 'preparing'} onClick={() => void saveLinkedVideo()}>
            <ArrowDownToLine size={14} /> {savingLinkedVideo ? 'Saving video…' : 'Download video'}
          </button>}
          {source?.partial && <div className="sheet-status" role="status">
            {linkProgress ? 'Ready footage can be edited and exported while the rest loads.' : 'Only the downloaded portion of the video is available.'}
          </div>}
          {(titleProgress || titleError) && <div className="sheet-status" role="status">{titleProgress || titleError}
            {titleError && autoTitles && <button className="link-button" onClick={() => { titledClips.current.clear(); setTitleError('') }}>Retry</button>}
          </div>}
          {displayedClips.length === 0 ? <div className="empty-queue"><Scissors size={20} strokeWidth={1.5} /><span>No clips yet</span>
            <p>Find clips with AI, or mark In and Out on the timeline and press Add clip.</p></div> :
            <ol className="clip-list">{displayedClips.map((clip, index) => {
              const batchIndex = batchIndices.get(clip.id)
              const locked = clipLocked(clip.id)
              const clipOptions = locked ? exportBatch?.options : undefined
              const thumbPosition = clipOptions?.position ?? position
              const ends = effectiveBookends(projectBookends, clip.bookends)
              return <ClipRow key={clip.id} clip={clip} position={index} savedIndex={clips.indexOf(clip)}
                title={clip.title ?? `Clip ${String(index + 1).padStart(2, '0')}`}
                selected={clip.id === selectedId} locked={locked} editing={renaming === clip.id}
                disabled={disabled} busy={busy} reorderable={clips.length > 1}
                aspect={FORMATS[clipOptions?.format ?? format].aspect}
                fit={(clipOptions?.framing ?? framing) === 'fill' ? 'cover' : 'contain'}
                objectPosition={`${thumbPosition.x}% ${thumbPosition.y}%`}
                thumbnail={clipFrames[clip.start]}
                hasMusic={Boolean(effectiveMusic(projectMusic, clip.music))}
                hasDesign={sharedDesign.some(designVisible) || Boolean(clip.design?.some(designVisible))}
                hasBookends={Boolean(ends.intro || ends.outro)}
                needsCaptions={!clip.captions?.cues.some(cue => cue.text.trim())}
                state={batchIndex === undefined ? undefined : exportBatch?.states[batchIndex]}
                menuOpen={clipActions === clip.id}
                canUpdate={!busy && validRange(range, duration)}
                canDuplicate={!busy && clips.length < MAX_CLIPS}
                canRemove={!captionJob.current?.keys.has(`clip-${clip.id}`)}
                actions={rowActions} />
            })}</ol>}
          <footer className="sheet-foot">
            {clips.length > 0 && <button type="button" className="button outline small" aria-expanded={clipReviewOpen}
              aria-controls={clipReviewOpen ? 'clip-review-controls' : undefined} disabled={disabled || busy} onClick={() => {
                if (!clipReviewOpen) reviewAt(clipReviewIndex)
                setClipReviewOpen(!clipReviewOpen)
              }}><ListChecks size={14} /> {clipReviewOpen ? 'Exit review' : 'Review clips'}</button>}
            {clipReviewOpen && reviewClip
              ? <button type="button" className="button primary small" disabled={disabled || busy || !keptIds.size}
                onClick={exportKept}>Export kept ({keptIds.size})</button>
              : <button type="button" className="button outline small" disabled={disabled} onClick={openExport}>
                {clips.length ? `Export all ${clips.length}` : 'Export'} <ChevronRight size={14} />
              </button>}
          </footer>
        </section>}

        {panel === 'captions' && <section className="sheet right captions-sheet" id="captions-panel" aria-labelledby="captions-title" onKeyDown={event => {
          if (event.key === 'Escape' && !(event.target instanceof Element && event.target.closest('input, select, textarea'))) { event.stopPropagation(); closeCaptions() }
        }}>
          <header className="sheet-head">
            <div><h2 id="captions-title" className="display-title">Captions</h2><p title={captionLabel}>For “{captionLabel}”</p></div>
            <button className="icon-button compact" aria-label="Close captions" onClick={closeCaptions}><X size={16} /></button>
          </header>
          {showCaptionEditor ? <>
            <div className="seg wide caption-tabs" role="tablist" aria-label="Captions view">
              <button type="button" role="tab" aria-selected={captionTab === 'captions'} aria-pressed={captionTab === 'captions'} onClick={() => setCaptionTab('captions')}><Subtitles size={13} /> Captions</button>
              <button type="button" role="tab" aria-selected={captionTab === 'style'} aria-pressed={captionTab === 'style'} onClick={() => setCaptionTab('style')}><SlidersHorizontal size={13} /> Style</button>
            </div>
            <div className="sheet-body">
              {captionTab === 'captions' && <CaptionEditor key={captionKey} label={captionLabel} range={range} track={activeCaptions}
                model={captionModel} progress={captionProgress} status={captionStatus?.key === captionKey || captionStatus?.key === 'batch' ? captionStatus.text : ''}
                editing={editingCaptionJob} canGenerate={!titleProgress}
                defaultStyle={sharedCaptionStyle.current ?? undefined}
                onChange={saveCaptions} onGenerate={generateCaptions} onCancel={cancelCaptions}
                onSeek={captionSeek} getTime={captionPlayhead} />}
              {captionTab === 'captions' && !editingCaptionJob && isTauri() && <div className="caption-files" role="group" aria-label="Caption files">
                <button type="button" className="button outline small" disabled={busy} onClick={() => void importCaptionFile(selectedClip ? 'clip' : 'video')}
                  title={selectedClip ? 'Times in the file start at the beginning of this clip' : 'Times in the file are seconds into the video'}>Import captions…</button>
                {selectedClip && <button type="button" className="button outline small" disabled={busy} onClick={() => void importCaptionFile('video')}
                  title="Times in the file are seconds into the whole video">Import (video time)…</button>}
                {Boolean(activeCaptions?.cues.length) && (['srt', 'vtt', 'ass'] as const).map(format =>
                  <button key={format} type="button" className="button outline small" disabled={busy} onClick={() => void saveCaptionFile(format)}>Save as {format.toUpperCase()}</button>)}
              </div>}
              {captionTab === 'style' && (captionStyle && activeCaptions && activeCaptions.cues.length > 0 && !editingCaptionJob ? <>
                <div className="field-label">Look</div>
                <div className="looks" role="radiogroup" aria-label="Caption look">{CAPTION_LOOKS.map(look =>
                  <button key={look.id} role="radio" aria-checked={currentLook?.id === look.id} className={`look look-${look.id}`}
                    onClick={() => saveCaptionStyle(applyLook(captionStyle, look))}>{look.label}</button>)}</div>
                <div className="field-label">Placement</div>
                <div className="field-row"><span>Position</span>
                  <div className="seg" role="group" aria-label="Caption position">{(['top', 'middle', 'bottom'] as const).map(place =>
                    <button key={place} aria-pressed={!captionStyle.points?.[format] && captionStyle.position === place}
                      onClick={() => saveCaptionStyle({ ...captionStyle, position: place, points: { ...captionStyle.points, [format]: undefined } })}>{place[0].toUpperCase() + place.slice(1)}</button>)}</div></div>
                <label className="field-row"><span>Text size</span>
                  <PercentInput min={55} max={200} step={5} value={Math.round(captionScale)} label="Caption text size"
                    onCommit={value => saveCaptionStyle({ ...captionStyle, scale: value / 100 })} /></label>
                <div className="field-label">Text and outline</div>
                <CaptionStylePanel key={captionKey} embedded style={captionStyle}
                  format={format} editing={editingCaptionJob} canApplyStyle={!busy && !captionsRunning}
                  onStyle={saveCaptionStyle} onApplyStyle={applyCaptionStyle} onClose={() => setCaptionTab('captions')} />
                <div className="sheet-actions">
                  <button className="button primary" disabled={busy} onClick={() => applyCaptionStyle(captionStyle)}
                    title={`Give all ${clips.length > 1 ? `${clips.length} clips` : 'clips'} this look, position and size`}>
                    <Copy size={14} /> Apply to all clips</button>
                </div>
              </> : <p className="sheet-note">{editingCaptionJob ? 'Captions are being generated…' : <>Add captions to this clip first, then style them here. <button type="button" className="link-button" onClick={() => setCaptionTab('captions')}>Go to Captions</button></>}</p>)}
            </div>
          </> : <div className="empty-queue">
            <Subtitles size={21} />
            <p>{!hasSource ? 'Open a video to add captions.' : selectedLocked ? 'This clip is locked while it exports.' : 'Select a clip or mark a range to add captions.'}</p>
          </div>}
        </section>}

        {panel === 'transcript' && <TranscriptEditor key={`${musicSourceRevision}:${selectedClip?.id ?? 'video'}`}
          cues={transcript} segments={transcriptSegments} clipName={selectedClip ? clipName(selectedClip) : undefined}
          disabled={transcriptLocked} noAudio={sourceHasNoAudio} canListen={unheard} canPreview={canMixPreview} listening={listening}
          onListen={listenToVideoStable} onPreview={previewTranscriptCut} onApply={applyTranscriptEdit}
          onClose={() => { setPanel(null); closeClipPreview(); closePanel('transcript') }} />}
        {panel === 'frame' && <section className="sheet right frame-sheet" id="frame-panel" aria-labelledby="frame-title" onKeyDown={event => {
          if (event.key === 'Escape') { event.stopPropagation(); closePanel('frame') }
        }}>
          <header className="sheet-head">
            <div><h2 id="frame-title" className="display-title">Frame</h2><p>Shape and framing for every exported clip</p></div>
            <button className="icon-button compact" aria-label="Close frame" onClick={() => closePanel('frame')}><X size={16} /></button>
          </header>
          <div className="sheet-body">
            <div className="field-label">Format</div>
            <div className="seg wide" role="group" aria-label="Output format">
              <button aria-pressed={format === 'portrait'} disabled={selectedLocked} onClick={() => setFormat('portrait')}><Smartphone size={14} /> Vertical 9:16</button>
              <button aria-pressed={format === 'landscape'} disabled={selectedLocked} onClick={() => setFormat('landscape')}><Monitor size={14} /> Landscape 16:9</button>
            </div>
            <div className="field-label">Framing</div>
            <div className="choices">
              <button className="choice" role="radio" aria-checked={framing === 'fill'} disabled={selectedLocked} onClick={() => setFraming('fill')}>
                <b>Fill</b><small>Crop the picture to fill the whole frame</small></button>
              <button className="choice" role="radio" aria-checked={framing === 'fit'} disabled={selectedLocked} onClick={() => setFraming('fit')}>
                <b>Fit</b><small>Keep the whole picture, with bars around it</small></button>
            </div>
            <div className="field-label">Position</div>
            {canPosition && positionAxis ? <>
              <label className="field-row"><span>{positionAxis === 'x' ? 'Left ↔ right' : 'Top ↕ bottom'}</span>
                <PercentInput min={0} max={100} step={1} value={Math.round(position[positionAxis])}
                  label={positionAxis === 'x' ? 'Horizontal frame position' : 'Vertical frame position'}
                  onCommit={value => setFramePosition({ ...position, [positionAxis]: value })} /></label>
              <div className="sheet-actions frame-actions">
              <button className="button outline small" onClick={() => setFramePosition(CENTER)}><Move size={14} /> Center picture</button>
              <button className="button outline small" aria-describedby="center-speaker-outcome" disabled={findingSpeaker} onClick={() => void centerOnSpeaker()}>
                {findingSpeaker ? <LoaderCircle size={14} className="spin" /> : <ScanFace size={14} />} Center on speaker</button>
              </div>
              <p className="sheet-note" id="center-speaker-outcome">{CENTER_OUTCOME} You can also drag the picture in the preview.</p>
            </> : <p className="sheet-note">The whole picture already fits this frame, so there is nothing to move.</p>}
            {selectedClip && <>
              <div className="field-label">Speed of this clip</div>
              <Choice label="Clip speed" value={previewRate} disabled={selectedLocked}
                options={CLIP_SPEEDS.map(value => ({ value, label: value === 1 ? 'Normal' : rateLabel(value) }))}
                onChange={setClipSpeed} />
              <p className="sheet-note">{previewRate === 1
                ? 'Speeds up or slows down the picture and its sound together. Music stays at its own speed.'
                : `Exports ${clipDuration(outputSeconds(selectedClip, selectedClip))} long, from ${clipDuration(selectedClip.end - selectedClip.start)} of footage. Captions follow.`}
                {previewRate !== 1 && sequenceActive ? ' The preview with an intro, outro or cuts plays at normal speed; the exported file is at this speed.' : ''}</p>
            </>}
            <div className="field-label">Guides</div>
            <Choice label="Picture guides" value={guide} options={GUIDES.map(value => ({ value, label: GUIDE_LABELS[value] }))} onChange={value => setGuide(value as Guide)} />
            <p className="sheet-note">Guides show on the preview only. They are never in an exported clip.</p>
            <p className="sheet-note mono">{activeFormat.ratio} · {activeFormat.size}</p>
          </div>
        </section>}

        <MusicMenu key={`music-${musicSourceRevision}`} project={projectMusic}
          clip={selectedClip ? { music: selectedClip.music, title: selectedClip.title || 'Selected clip' } : null}
          open={panel === 'music'} onClose={() => closePanel('music')}
          disabled={disabled || busy} canPreview={canMixPreview && Boolean(musicPath) && validRange(range, duration)}
          playing={playerPlaying} onPreview={playMusicMix} onChange={changeMusic} onMixChange={changeMusicMix}
          onKainoCacheChange={refreshKainoTrack} imports={importedTracks} musicPath={musicPath}
          dropActive={dragging} onImport={importMusic} onRemoveImport={removeImportedMusic} />
        <BookendsMenu key={`bookends-${musicSourceRevision}`} project={projectBookends}
          clip={selectedClip ? { bookends: selectedClip.bookends, title: selectedClip.title || 'Selected clip' } : null}
          open={panel === 'bookends'} onClose={() => closePanel('bookends')}
          aspect={activeFormat.aspect} disabled={disabled || busy} videoExtensions={EXTENSIONS} onChange={changeBookend}
          canPreview={Boolean(sequenceKey && validRange(range, duration))} onPreview={playSequence} />
        <DesignMenu key={musicSourceRevision} open={panel === 'design'} onClose={() => closePanel('design')} disabled={disabled || busy}
          shared={addSharedDesign} localLabel={selectedClip ? 'This clip' : 'Current range'}
          layers={designEntries} projectEntries={projectDesignEntries} selectedId={selectedLayerId} missing={designImages.missing}
          onScope={() => setSharedAddTarget(addSharedDesign ? null : addDesignKey)}
          onSelect={setSelectedDesignId} onJump={jumpToDesign} onAdd={addDesign} onImport={importImageDesign} onChange={changeDesign}
          onRemove={entry => updateDesign(entry.scope, selectedId, layers => layers.filter(layer => layer.id !== entry.layer.id))}
          onReorder={(entry, offset) => updateDesign(entry.scope, selectedId, layers => reorderDesignLayer(layers, entry.layer.id, offset))}
          onCopyText={copyTextDesign} onShare={shareDesign} hasClips={clips.length > 0} />

        <section className="timeline" aria-label="Timeline">
          <div className="timeline-heading">
            {source?.partial && <span className="timeline-loading-range">
              {linkProgress ? `Ready to ${stamp(duration)} · still loading${linkPercent === undefined ? '' : ` (${linkPercent}%)`}` : `Footage available to ${stamp(duration)}`}
            </span>}
            <button className="icon-button compact boxed" title="Undo (Ctrl Z)" aria-label="Undo" disabled={!canUndo} onClick={undoEdit}><Undo2 size={15} /></button>
            <button className="icon-button compact boxed" title="Redo (Ctrl Shift Z)" aria-label="Redo" disabled={!canRedo} onClick={redoEdit}><Redo2 size={15} /></button>
            <span className="divider" />
            <button className="button outline small trim-section" disabled={!canTrim}
              title="Remove the In–Out selection from the video and close the gap" onClick={trimSection}><ScissorsLineDashed size={14} /> Delete range</button>
            <div className="trim-bar" role="group" aria-label="Trim range">
              <TimeField label="In" value={range.start} disabled={trimDisabled} onChange={value => editBoundary('start', value)} onMark={() => editBoundary('start', activeTime())} />
              <TimeField label="Out" value={range.end} disabled={trimDisabled} onChange={value => editBoundary('end', value)} onMark={() => editBoundary('end', activeTime())} />
              <span className="range-duration">{canSaveRange ? clipDuration(viewRange.end - viewRange.start) : ''}</span>
              <button className="icon-button compact" title="Reset trim range" aria-label="Reset trim range" onClick={resetRange} disabled={trimDisabled}><RotateCcw size={14} /></button>
              <button className="button outline small" disabled={!selectedLocked && (trimDisabled || !canSaveRange || editingCaptionJob)}
                title={selectedLocked ? 'New clip' : 'Add clip (Enter)'}
                onClick={selectedLocked ? resetRange : addClip}><Plus size={14} /> {selectedLocked ? 'New clip' : 'Add clip'}</button>
            </div>
            <div className="timeline-zoom" role="group" aria-label="Timeline zoom">
              <button className="icon-button compact" aria-label="Zoom out timeline" title="Zoom out (Ctrl -)"
                disabled={disabled || timelineZoom === 1} onClick={() => zoomTimelineTo(timelineZoom / 2)}><ZoomOut size={15} /></button>
              <input type="range" className="slim-range" style={{ '--fill': zoomLevel / (ZOOM_STEPS.length - 1) } as CSSProperties} aria-label="Timeline zoom" min={0} max={ZOOM_STEPS.length - 1} step={1} value={zoomLevel} disabled={disabled}
                onChange={event => zoomTimelineTo(ZOOM_STEPS[event.target.valueAsNumber])} />
              <button className="icon-button compact" aria-label="Zoom in timeline" title="Zoom in (Ctrl +)"
                disabled={disabled || timelineZoom === MAX_TIMELINE_ZOOM} onClick={() => zoomTimelineTo(timelineZoom * 2)}><ZoomIn size={15} /></button>
              <button className="button outline small" aria-label="Fit entire timeline" title="Fit entire timeline (Ctrl 0)"
                disabled={disabled || timelineZoom === 1} onClick={() => zoomTimelineTo(1)}>Fit</button>
              <button type="button" className="icon-button compact boxed" title="Timeline actions" aria-label="Timeline actions"
                aria-expanded={toolbarMenu === 'timeline'} aria-controls={toolbarMenu === 'timeline' ? 'timeline-toolbar-actions' : undefined}
                disabled={disabled} onClick={() => setToolbarMenu(current => current === 'timeline' ? null : 'timeline')}><Ellipsis size={17} /></button>
              {toolbarMenu === 'timeline' && <ClipActions id="timeline-toolbar-actions" label="Timeline actions" onClose={closeToolbarMenu}>
                <button type="button" title="Rewind, fit the whole video, and reset In and Out" onClick={() => {
                  closeToolbarMenu()
                  resetTimeline()
                }}><RotateCcw size={14} /> Reset timeline</button>
              </ClipActions>}
            </div>
          </div>
          <div className="timeline-grid" style={{ '--label-rows': labelRowCount } as CSSProperties}>
            <div className="lane-labels">
              <span>Time</span><span>Video</span><span>Captions</span><span>Music</span>
              {canCloseGaps && <button type="button" className="gap-toggle" aria-pressed={compact}
                aria-label="Close timeline gaps" title={compact ? 'Show gaps and original footage' : 'Close gaps and preview the result'}
                onClick={() => {
                  video.current?.pause()
                  stopSequence()
                  setShowGaps(compact)
                  setTimelineZoom(1)
                  setTimelineStart(0)
                }}><Split size={12} />{compact ? 'Joined' : 'Source'}</button>}
            </div>
            <div className="timeline-body" ref={timelineBody}>
              {hasSource && <MarkerFlags marks={marks} pct={pct} shown={markOnScreen} clock={at => stamp(at, true)} disabled={disabled || busy}
                onSeek={seek} onRename={renameMark} onRemove={removeMarkId} />}
              {snapAt !== null && <div className="snap-guide" aria-hidden="true" style={{ left: `${100 * (snapAt - visibleTime.start) / visibleTime.span}%` }} />}
              <div className={`ruler ${hasSource ? 'seekable' : ''}`} aria-hidden="true" onPointerDown={seekFromRuler}>{[0, 1, 2, 3, 4, 5].map(step => <span key={step}>{duration
                ? stamp(timelineTime(visibleTime.start, visibleTime.span, step / 5), visibleTime.span < 5)
                : step === 0 ? '00:00:00' : ''}</span>)}</div>
              <div className="clip-labels">
                {moments.filter(moment => pct(moment.end) > pct(moment.start)
                  && !clips.some(clip => clip.start === moment.start && clip.end === moment.end)).map(moment =>
                  <button key={momentKey(moment)} className="clip-label ghost" disabled={disabled}
                    title={`Suggestion · ${moment.text}`}
                    style={{ left: `${pct(moment.start)}%`, width: `calc(${Math.max(0, pct(moment.end) - pct(moment.start))}% - 2px)` }}
                    onClick={() => previewMoment(moment)}><Sparkles size={11} /><span className="clip-label-text">#{moments.indexOf(moment) + 1} · {moment.text}</span></button>)}
                {clips.map((clip, index) => {
                    if (pct(clip.end) <= pct(clip.start)) return null
                    const left = pct(clip.start)
                    const width = pct(clip.end) - left
                    const length = clipDuration(keptDuration(hasKeptEdit ? keptParts(clip, keptRanges, duration) : clipSegments(clip)))
                    return <button key={clip.id} data-clip-id={clip.id} className={`clip-label${clip.id === selectedId ? ' selected' : ''}`}
                      disabled={disabled} aria-pressed={clip.id === selectedId} title={`${clipName(clip)} · ${length} · ${stamp(clip.start, true)} – ${stamp(clip.end, true)}`}
                      style={{ left: `${left}%`, width: `calc(${Math.max(0, width)}% - 2px)`, '--clip-color': clipColor(clip.id), '--label-row': labelRowOf.get(clip.id) ?? 0 } as CSSProperties}
                      onClick={() => selectClip(clip)}><span className="clip-label-text">{String(index + 1).padStart(2, '0')} · {clipName(clip)} · {length}</span></button>
                  })}
              </div>
              <div className={`track ${hasSource ? 'loaded' : ''} ${grabbingTimeline ? 'grabbing' : ''}`} ref={track}
                onPointerDown={startTrackDrag} onPointerMove={moveTrackDrag} onPointerUp={finishTrackDrag}
                onLostPointerCapture={() => { timelineDrag.current = null; setGrabbingTimeline(false) }}>
                {hasSource ? (
                  <>
                    <div className="filmstrip" aria-hidden="true">{filmTiles.map(tile => {
                      const overview = overviewTiles[Math.min(9, Math.floor(tile.time / duration * 10))]
                      const frame = frames[tile.time] || frames[overview?.time]
                      return <div className="frame-tile" key={tile.index} style={{ left: `${tile.left}%` }}>
                        {frame && <img draggable={false} alt="" src={frame} />}
                      </div>
                    })}</div>
                    {clips.flatMap(clip => visiblePieces(clip, toView).map((segment, index, all) => ({ clip, segment, index, all })))
                      .filter(({ segment }) => pct(segment.end) > pct(segment.start))
                      .map(({ clip, segment, index, all }) => <Fragment key={`${clip.id}-${index}`}>
                        <div className={`clip-box ${clip.id === selectedId ? 'selected' : ''}`}
                          style={{ left: `${pct(segment.start)}%`, width: `${pct(segment.end) - pct(segment.start)}%`, '--clip-color': clipColor(clip.id) } as CSSProperties} />
                        {index > 0 && inView(segment.start) && <div className="cut-notch" title="Cut point — this part is skipped on export"
                          style={{ left: `${pct(all[index - 1].end)}%`, borderColor: clipColor(clip.id) }} />}
                      </Fragment>)}
                    {overlaps.map(overlap => pct(overlap.end) > pct(overlap.start) && <div key={overlap.start} className="overlap-line"
                      title="Overlapping clips" style={{ left: `${pct(overlap.start)}%`, width: `${pct(overlap.end) - pct(overlap.start)}%` }} />)}
                    {deletedRanges.map(gap => pct(gap.end) > pct(gap.start) && <div key={`deleted-${gap.start}`}
                      className="deleted-range" title="Removed from the video"
                      style={{ left: `${pct(gap.start)}%`, width: `${pct(gap.end) - pct(gap.start)}%` }} />)}
                    <div className="range-shade" style={{ width: `${pct(range.start)}%` }} />
                    <div className="range-shade right" style={{ width: `${100 - pct(range.end)}%` }} />
                    {source?.partial && pct(duration) < 100 && <div className="unready-footage"
                      style={{ left: `${pct(duration)}%` }} role="img" aria-label={`Footage after ${stamp(duration)} is still loading`}
                      onPointerDown={event => { event.stopPropagation(); setNotice('This footage is still loading.') }}>
                      Still loading
                    </div>}
                    <div className="selection" style={{ left: `${pct(range.start)}%`, width: `${pct(range.end) - pct(range.start)}%` }} />
                    {moments.filter(moment => pct(moment.end) > pct(moment.start) && !clips.some(clip => clip.start === moment.start && clip.end === moment.end)).map(moment =>
                      <div className="moment-mark" key={momentKey(moment)} aria-hidden="true"
                        style={{ left: `${pct(moment.start)}%`, width: `${pct(moment.end) - pct(moment.start)}%` }} />)}
                    {[...new Set(sections.flatMap(section => [section.start, section.end]))].filter(point => point > 0 && point < duration && inView(point)).map(point =>
                      <div className="section-mark" key={point} style={{ left: `${pct(point)}%` }} />)}
                    {(['start', 'end'] as const).filter(edge => inView(range[edge])).map(edge => <button key={edge} className={`handle ${edge}`} disabled={trimDisabled}
                      aria-label={edge === 'start' ? 'Drag trim start' : 'Drag trim end'}
                      data-tight={pct(range.end) - pct(range.start) < 5}
                      style={{ left: `clamp(0px, calc(${pct(range[edge])}% - ${edge === 'end' ? 11 : 0}px), calc(100% - 11px))` }}
                      onPointerDown={event => startScrub(event, edge)}
                      onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event, edge) }}
                      onLostPointerCapture={() => { trimDrag.current = null }}
                      onKeyDown={event => {
                        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                        event.preventDefault()
                        const change = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : 0.1)
                        const value = Math.max(0, Math.min(duration, range[edge] + change))
                        if (editBoundary(edge, value)) seek(value)
                      }}><span /></button>)}
                    {selectedClip && !selectedLocked && !busy && (['start', 'end'] as const)
                      .filter(side => inView(selectedClip[side])).map(side => <button key={`clip-${side}`}
                        className={`handle clip-edge ${side}`} aria-label={`Drag clip ${side} to trim`}
                        title={`Drag to trim the clip's ${side}`}
                        style={{ left: `clamp(0px, calc(${pct(selectedClip[side])}% - ${side === 'end' ? 11 : 0}px), calc(100% - 11px))` }}
                        onPointerDown={event => startClipEdgeDrag(event, selectedClip, side)}
                        onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) moveClipEdgeDrag(event) }}
                        onLostPointerCapture={() => { clipEdgeDrag.current = null; setDragRanges(null) }}><span /></button>)}
                    <TimelinePlayhead pct={pct} inView={inView} onDrag={startPlayheadDrag}
                      onMove={event => {
                        if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event, undefined, playheadOffset.current)
                      }} />
                  </>
                ) : <span className="empty-track"><Film size={16} /> Open a video to see its frames here</span>}
              </div>
              <div className="lane sound-lane" title={hasSource ? soundPeaks.length ? 'The video’s own sound' : 'This video has no sound' : undefined}>
                {hasSource && <SoundLane peaks={timelinePeaks} duration={compact ? timelineDuration : duration} view={visibleTime} range={viewRange}
                  highlight={Boolean(selectedClip || reviewed || range.start > 0 || range.end < duration)} />}
              </div>
              <WordsLane cues={timelineCues} viewStart={visibleTime.start} viewEnd={visibleTime.end}
                rangeStart={viewRange.start} rangeEnd={viewRange.end}
                highlight={Boolean(selectedClip || reviewed || range.start > 0 || range.end < duration)}
                hasSource={hasSource} disabled={disabled} listening={listening}
                onSeek={seekTimeline} onListen={listenToVideoStable} />
              <div className="lane music-lane">
                {musicMarks.length ? musicMarks.filter(mark => pct(mark.end) > pct(mark.start)).map(mark =>
                  <button key={mark.key} data-clip-id={mark.clip.id} className={`music-mark${mark.own ? ' own' : ''}${mark.clip.id === selectedId ? ' selected' : ''}`}
                    disabled={disabled} style={{ left: `${pct(mark.start)}%`, width: `${pct(mark.end) - pct(mark.start)}%`, '--clip-color': clipColor(mark.clip.id) } as CSSProperties}
                    title={`${clipName(mark.clip)} · ${mark.name} · ${mark.own ? 'music for this clip' : 'music for all clips'}`}
                    onClick={() => { selectClip(mark.clip); togglePanel('music') }}>
                    {mark.first && <><Music2 size={11} /> {mark.name}</>}
                  </button>)
                : activeMusic && musicPath ? <>
                  <Waveform className="music-lane-wave" readOnly path={musicPath} duration={0} position={0} inPoint={0} onInPoint={() => {}} />
                  <button className="lane-tag" onClick={() => togglePanel('music')}><Music2 size={12} /> {musicTrack ? musicTrackName(musicTrack) : 'Music'} · {activeMusic.volume}%</button>
                </> : hasSource && <button className="lane-empty" disabled={disabled} onClick={() => togglePanel('music')}><Plus size={13} /> Add music</button>}
              </div>
              {source && <AccessibleScrubber duration={compact ? timelineDuration : duration} seek={seekTimeline} toView={toView} />}
            </div>
          </div>
          {timelineZoom > 1 && <div ref={timelineScroll} className="timeline-pan" data-scrollbar="always" tabIndex={0} aria-label="Scroll timeline"
            onScroll={event => {
              const bar = event.currentTarget
              // Our own scrollLeft write echoing back. During a fast swipe it can arrive after newer
              // wheel pans and would drag the view back to the older position, making it jitter.
              const echo = scrollEcho.current
              scrollEcho.current = null
              if (echo !== null && Math.abs(bar.scrollLeft - echo) < 1.5) return
              const travel = bar.scrollWidth - bar.clientWidth
              if (!travel) return
              const start = bar.scrollLeft / travel * visibleTime.maxStart
              if (Math.abs(start - visibleTime.start) / visibleTime.maxStart <= 1 / travel) return
              timelinePanned.current = true
              setTimelineStart(start)
            }}><div style={{ width: `${timelineZoom * 100}%` }} /></div>}
          {sections.length > 0 && <div className="section-review" role="group" aria-label="Review marked sections">
            <button className="button outline small" disabled={disabled || reviewIndex === 0} onClick={() => reviewSection(sections, reviewIndex === null ? sections.length - 1 : reviewIndex - 1)}>Previous</button>
            <Choice inline label="Marked section" value={reviewIndex === null ? -1 : reviewIndex} disabled={disabled}
              options={[...(reviewIndex === null ? [{ value: -1, label: `Review ${sections.length} sections` }] : []),
                ...sections.map((section, index) => ({ value: index, label: `Section ${index + 1} of ${sections.length} · ${stamp(section.start)}` }))]}
              onChange={index => reviewSection(sections, index)} />
            <button className="button outline small" disabled={disabled || reviewIndex === sections.length - 1} onClick={() => reviewSection(sections, reviewIndex === null ? 0 : reviewIndex + 1)}>Next</button>
            <button className="text-button" disabled={disabled} onClick={() => { setSections([]); setReviewIndex(null) }}>Clear marks</button>
          </div>}
          <footer className="timeline-status">
            {showHint && <div className="editor-guidance">
              <p id="editor-guidance">{nextStep === 'split' && sourceHasNoAudio ? 'Split this video by time or at the playhead.' : EDITOR_HINTS[nextStep]}</p>
              <button className="icon-button compact" aria-label="Dismiss editing hint" onClick={() => setVisibleHint(null)}><X size={13} /></button>
            </div>}
            {notice && <div className="status-notice">
              <span aria-hidden="true" className="status-dot error" />
              <span role="alert">{notice}</span>
              <button className="icon-button compact" aria-label="Dismiss message" onClick={() => setNotice('')}><X size={13} /></button>
            </div>}
            <div className="status-row">
              <span aria-hidden="true" className={`status-dot${activeJob ? ' active' : ''}`} />
              <span className="status-text" role="status" title={status}>{status}</span>
              {busy && !cancelingExport && <progress className="activity-progress status-progress" aria-label="Export progress in timeline" max={100}
                value={preparingExportArtwork ? undefined : summary?.percent} />}
              {footerRedo && <button type="button" className="status-action" onClick={redoEdit}>Redo <kbd>Ctrl Shift Z</kbd></button>}
              {footerUndo && <button type="button" className="status-action" onClick={undoEdit}>Undo <kbd>Ctrl Z</kbd></button>}
              <ActivityPanel jobs={activityJobs} />
            </div>
          </footer>
        </section>
      </main>

      <ContextMenu menu={contextMenu} onClose={closeContextMenu} />
      <CommandPalette open={paletteOpen} commands={commands} recentIds={guidance.recentCommandIds} onRun={rememberCommand} onClose={() => setPaletteOpen(false)} />
      <ExportDialog open={exportOpen} items={exportItems} checked={checkedExports} aspect={activeFormat.aspect}
        episodeUrl={source?.episodeUrl} episodeProjectId={source?.episodeProjectId}
        selectedId={selectedClip?.id ?? null} format={draftFormat} quality={draftQuality} folder={exportFolder}
        fileNameParts={preferences.fileNameParts} running={busy} canceling={cancelingExport} summary={summary && (busy || exportIsCurrent) ? summary : null}
        publish={{
          configured: publisher.configured, accounts: publisher.accounts, selected: publisher.selectedKeys, onToggleTarget: publisher.toggleTarget,
          hasYouTube: publisher.hasYouTube, hasTikTok: publisher.hasTikTok, destinations: publisher.destinations,
          enabled: publisher.enabled, privacy: publisher.privacy, description: publisher.description, madeForKids: publisher.madeForKids,
          edits: publisher.edits, onEdit: publisher.editClip,
          busy: publisher.busy, counts: publisher.counts, targetCounts: publisher.targetCounts, batchAccounts: publisher.batchAccounts,
          onEnabled: publisher.setEnabled, onPrivacy: publisher.selectPrivacy,
          onDescription: publisher.setDescription, onMadeForKids: publisher.setMadeForKids,
          interrupted: publisher.interrupted, onResume: publisher.resume, onDiscardInterrupted: publisher.discardInterrupted,
          onRetry: publisher.retry, onCancelClip: publisher.cancelClip, onCancelUploads: publisher.cancel, onRetryAll: publisher.retryAll,
          keepCopy: publisher.keepCopy, onKeepCopy: publisher.setKeepCopy, publishOnly: publisher.publishOnly,
          duplicatesOf: publisher.duplicatesOf, checkingDuplicates: publisher.checkingDuplicates, duplicateCheckFailed: publisher.duplicateCheckFailed,
          schedule: {
            when: publisher.when, settings: publisher.settings, taken: publisher.taken, onWhen: publisher.setWhen, onFirstDate: publisher.setFirstDate,
            onPerDay: publisher.changePerDay, onTime: publisher.changeTime, onShuffle: publisher.setShuffle, onShuffleAgain: publisher.shuffleAgain,
          },
          onOpenSettings: () => { setSettingsSection(publisher.youtube.configured ? 'youtube' : publisher.tiktok.configured ? 'tiktok' : 'meta'); setExportOpen(false); setSettingsOpen(true) },
        }}
        onClose={() => setExportOpen(false)}
        onToggle={id => setExportChecked(() => {
          const next = new Set(checkedExports)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })}
        onCheckAll={ids => setExportChecked(new Set(ids))}
        onFormat={setFormat} onQuality={setQuality}
        onChangeFolder={() => void chooseExportFolder()} onExport={startExport} onCancel={cancelExport} onCancelClip={cancelClipExport}
        onShowFolder={() => void invoke('open_export_folder').catch(error => setNotice(message(error)))}
        onAddCaptions={addCaptionsFor} />
      {shortcuts && <div className="modal-backdrop" onClick={() => setShortcuts(false)}>
        <section className="shortcut-dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={event => event.stopPropagation()}
          onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setShortcuts(false) } }}>
          <div className="section-title"><h2 className="display-title">Keyboard shortcuts</h2><button autoFocus className="icon-button" aria-label="Close shortcuts" onClick={() => setShortcuts(false)}><X size={18} /></button></div>
          <dl>{SHORTCUTS.map(([label, key]) =>
            <div key={label}><dt>{label}</dt><dd><Key>{key}</Key></dd></div>)}</dl>
        </section>
      </div>}
    </div>
  )
}
