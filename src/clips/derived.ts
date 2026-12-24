// Values the Clips screen works out from its stores: whether editing is possible, the shape the
// picture is shown in, and how clips are named. Pure rules first, then the hooks that read them.
import { useMemo } from 'react'
import type { CaptionCue } from '../captions.ts'
import { useApp } from '../app-store.ts'
import { useEditor } from '../editor-store.ts'
import { splitOutcome } from '../editor-guidance.ts'
import { clipSegments, keptDuration, validRange, type Clip, type Range } from '../clip.ts'
import { summarizeExport } from '../export-progress.ts'
import { joinedRanges, timelineAxis } from '../timeline-axis.ts'
import { frameTravel, type FramePosition, type Framing } from '../framing.ts'
import type { Format } from '../preferences.ts'
import { clipDocument, useClipDocument } from './document-store.ts'
import type { ExportBatch } from './editor-shared.tsx'
import { selectBusy, useExportState } from './export-store.ts'
import { momentCache, useSpeech } from './speech-store.ts'
import { captionJob, useCaptionsRunning } from './caption-store.ts'
import { selectDuration, selectHasSource, selectSourceSpan, session, sourceRequest, useSession } from './session-store.ts'
import { ui, useUi } from './ui-store.ts'

const EDGE = 0.000001

type ScaleInput = {
  clips: readonly Clip[]
  keptRanges: readonly Range[]
  duration: number
  partial: boolean
  sourceSpan: number
  showGaps: boolean | null
  dragRanges: readonly Range[] | null
}

/**
 * How the timeline measures time. Once clips cut the video, gaps between them can close so the
 * timeline shows only kept footage; `toView` and `toSource` convert between the two clocks.
 */
export function timelineScaleFor(input: ScaleInput) {
  const { clips, keptRanges, duration, partial, sourceSpan, showGaps, dragRanges } = input
  const joined = joinedRanges(clips, keptRanges, duration)
  const canCloseGaps = !partial && joined.length > 0 && keptDuration(joined) < duration - EDGE
  const hasCuts = clips.some(clip => clipSegments(clip).length > 1 || clip.transcriptEdited)
    || (keptRanges.length > 0 && keptDuration(keptRanges) < duration - EDGE)
  // Until the person chooses a view, gaps close by themselves after the first cut.
  const compact = canCloseGaps && (showGaps === null ? hasCuts : !showGaps)
  // During an edge drag the scale stays frozen, so trimming can't move the target under the pointer.
  const axis = timelineAxis(compact ? dragRanges ?? joined : [], sourceSpan)
  return { joined, canCloseGaps, compact, toView: axis.toView, toSource: axis.toSource, duration: axis.duration }
}

export type TimelineScale = ReturnType<typeof timelineScaleFor>

let lastScale: { input: ScaleInput; scale: TimelineScale } | null = null
function cachedScale(input: ScaleInput) {
  const last = lastScale?.input
  if (last && (Object.keys(input) as (keyof ScaleInput)[]).every(key => Object.is(last[key], input[key]))) return lastScale!.scale
  const scale = timelineScaleFor(input)
  lastScale = { input, scale }
  return scale
}

function scaleInputNow(): ScaleInput {
  const document = clipDocument.getState()
  const current = session.getState()
  const view = ui.getState()
  return { clips: document.clips, keptRanges: document.keptRanges, duration: selectDuration(current),
    partial: Boolean(current.source?.partial), sourceSpan: selectSourceSpan(current), showGaps: view.showGaps, dragRanges: view.dragRanges }
}

/** The timeline's scale as the stores stand now, for code that runs outside rendering. */
export const timelineScaleNow = () => cachedScale(scaleInputNow())

/** The timeline's scale, redrawing when it changes. */
export function useTimelineScale() {
  const clips = useClipDocument(state => state.clips)
  const keptRanges = useClipDocument(state => state.keptRanges)
  const duration = useSession(selectDuration)
  const partial = useSession(state => Boolean(state.source?.partial))
  const sourceSpan = useSession(selectSourceSpan)
  const showGaps = useUi(state => state.showGaps)
  const dragRanges = useUi(state => state.dragRanges)
  return cachedScale({ clips, keptRanges, duration, partial, sourceSpan, showGaps, dragRanges })
}

/** The running export's settings when the selected clip is part of it, since those can't change mid-export. */
export function lockedOptionsFor(batch: ExportBatch | null, selectedId: number | null) {
  if (!batch?.running || selectedId === null) return undefined
  return batch.ranges.some(clip => clip.id === selectedId) ? batch.options : undefined
}

/** Whether the kept parts of the video leave anything out. */
export function keptEditFor(keptRanges: readonly Range[], duration: number) {
  return keptRanges.length > 0 && (keptRanges.length > 1
    || keptRanges[0].start > EDGE || keptRanges[keptRanges.length - 1].end < duration - EDGE)
}

/** A clip's title, or "Clip 03" from its place in the list. */
export function clipNameFor(clips: readonly Clip[], clip: Clip) {
  return clip.title || `Clip ${String(clips.indexOf(clip) + 1).padStart(2, '0')}`
}

/** Nothing can be edited without a video, or while one is opening. */
export const useDisabled = () => useSession(state => !state.source || state.loading)
export const useCanOpenPanels = () => useSession(state => Boolean(state.source) && !state.loading)

function useLockedOptions() {
  const batch = useExportState(state => state.exportBatch)
  const selectedId = useClipDocument(state => state.selectedId)
  return lockedOptionsFor(batch, selectedId)
}

/** The selected clip is being exported and can't be edited until that ends. */
export const useSelectedLocked = () => useLockedOptions() !== undefined

export const useTrimDisabled = () => {
  const disabled = useDisabled()
  const locked = useSelectedLocked()
  return disabled || locked
}

export function useOutputFormat() {
  const draft = useApp(state => state.draftFormat)
  return useLockedOptions()?.format ?? draft
}

export function useOutputFraming() {
  const draft = useClipDocument(state => state.framing)
  return useLockedOptions()?.framing ?? draft
}

export function useOutputPosition(): FramePosition {
  const format = useOutputFormat()
  const positions = useClipDocument(state => state.positions)
  return useLockedOptions()?.position ?? positions[format]
}

export function useHasKeptEdit() {
  const keptRanges = useClipDocument(state => state.keptRanges)
  const duration = useSession(state => state.source?.duration ?? 0)
  return keptEditFor(keptRanges, duration)
}

/** Names a clip; changes only when the list does. */
export function useClipName() {
  const clips = useClipDocument(state => state.clips)
  return useMemo(() => (clip: Clip) => clipNameFor(clips, clip), [clips])
}

/** The In/Out range can be saved as a clip: it is valid and, on the joined timeline, not inside a cut. */
export function useCanSaveRange() {
  const range = useClipDocument(state => state.range)
  const duration = useSession(selectDuration)
  const { compact, toView } = useTimelineScale()
  return validRange(range, duration) && (!compact || toView(range.end) > toView(range.start))
}

/** The range or clip can be trimmed, split or cut: nothing locks it and no caption job is writing. */
export function useCanTrim() {
  const trimDisabled = useTrimDisabled()
  const canSaveRange = useCanSaveRange()
  const captionsRunning = useCaptionsRunning()
  return !trimDisabled && canSaveRange && !captionsRunning && !captionJob.current
}

/** Which way a picture of this shape can move inside the output frame, or null when it fits exactly or isn't known. */
export function positionAxisFor(format: Format, aspect: number, framing: Framing): 'x' | 'y' | null {
  if (!aspect) return null
  const travel = frameTravel(format === 'portrait' ? 9 / 16 : 16 / 9, 1, aspect, framing)
  return Math.abs(travel.x) > 0.001 ? 'x' : Math.abs(travel.y) > 0.001 ? 'y' : null
}

/** Which way the picture can be moved inside the frame, or null when it fills the frame exactly. */
export function usePositionAxis() {
  const aspect = useSession(state => state.previewAspect)
  return positionAxisFor(useOutputFormat(), aspect, useOutputFraming())
}

/** The picture can be dragged or nudged inside the frame now. */
export function useCanPosition() {
  const axis = usePositionAxis()
  const ready = useSession(state => Boolean(state.source) && !state.loading && state.preview !== 'preparing' && state.preview !== 'unavailable')
  const locked = useSelectedLocked()
  return Boolean(axis && ready && !locked)
}

/** Whether the player in front is playing: the joined-clip preview while it shows, otherwise the video. */
export function usePlayerPlaying() {
  const shown = useEditor(state => state.sequenceShown)
  const sequencePlaying = useEditor(state => state.sequencePlaying)
  const playing = useUi(state => state.playing)
  return shown ? sequencePlaying : playing
}

/** What Split does now, for its button and hint: mark sections or add clips, on the selected clip or the range. */
export function useSplitDetail() {
  const mode = useUi(state => state.splitMode)
  const selected = useClipDocument(state => state.selectedId !== null)
  return splitOutcome(mode, selected)
}

/** A search for the speaker's face is running. */
export const useFindingSpeaker = () => useSpeech(state => state.speakerProgress !== null)

/** The running or last export's overall progress, or null before any export. */
export function useExportSummary() {
  const batch = useExportState(state => state.exportBatch)
  return useMemo(() => batch && summarizeExport(batch.weights, batch.states), [batch])
}

/** Opening, saving or exporting is under way, so projects can't be opened, renamed or removed. */
export function useProjectBusy() {
  const busy = useExportState(selectBusy)
  const loading = useSession(state => state.loading)
  const linking = useSession(state => Boolean(state.linkProgress))
  return busy || loading || linking
}

/** Export can start: a video is open and there is a clip, a kept edit, or nothing marked to review. */
export function useCanExport() {
  const hasSource = useSession(selectHasSource)
  const loading = useSession(state => state.loading)
  const hasClips = useClipDocument(state => state.clips.length > 0)
  const hasSections = useClipDocument(state => state.sections.length > 0)
  const hasKeptEdit = useHasKeptEdit()
  return hasSource && !loading && (hasClips || !hasSections || hasKeptEdit)
}

/** Every word the speech engine heard in the open video, in order. */
export function useHeardCues() {
  const transcriptRevision = useSpeech(state => state.transcriptRevision)
  const source = useSession(state => state.source)
  return useMemo(() => {
    void transcriptRevision
    void source
    if (momentCache.current.revision !== sourceRequest.current) return []
    const heard = new Map<string, CaptionCue>()
    for (const batch of momentCache.current.batches) {
      for (const cue of batch.cues) if (cue.text.trim()) heard.set(`${cue.start}:${cue.end}`, cue)
    }
    return [...heard.values()].sort((a, b) => a.start - b.start)
  }, [transcriptRevision, source])
}

/**
 * What was heard, with edited captions in place of it. A heard line mostly covered by edited ones goes even when
 * their times differ a little, so the same words never show twice. Of two clips that share footage, the first wins.
 */
export function mergeHeard(heard: readonly CaptionCue[], edited: readonly CaptionCue[]): CaptionCue[] {
  const byStart = (a: CaptionCue, b: CaptionCue) => a.start - b.start
  const kept: CaptionCue[] = []
  for (const cue of [...edited].sort(byStart)) {
    const last = kept.at(-1)
    if (!last || last.end - cue.start <= (cue.end - cue.start) / 2) kept.push(cue)
  }
  let from = 0
  const repeats = new Set<CaptionCue>()
  const rest = heard.filter(cue => {
    while (from < kept.length && kept[from].end <= cue.start) from++
    let covered = 0
    const over: CaptionCue[] = []
    for (let at = from; at < kept.length && kept[at].start < cue.end; at++) {
      covered += Math.min(kept[at].end, cue.end) - Math.max(kept[at].start, cue.start)
      over.push(kept[at])
    }
    if (covered > (cue.end - cue.start) / 2) return false
    // The heard line stays. Where a clip's edge runs through it, the clip has a piece saying the same.
    for (const piece of over) if (piece.start >= cue.start && piece.end <= cue.end && cue.text.includes(piece.text.trim())) repeats.add(piece)
    return true
  })
  return [...rest, ...kept.filter(cue => !repeats.has(cue))].sort(byStart)
}

/** Every word heard in the open video, with captions the user edited in place of the heard words. */
export function useHeardTranscript() {
  const heardCues = useHeardCues()
  const clips = useClipDocument(state => state.clips)
  const draftCaptions = useClipDocument(state => state.draftCaptions)
  return useMemo(() => {
    const edited = new Map<string, CaptionCue>()
    const add = (items?: CaptionCue[]) => items?.forEach(cue => {
      if (cue.text.trim()) edited.set(`${cue.start}:${cue.end}`, cue)
    })
    Object.values(draftCaptions).forEach(track => add(track?.cues))
    clips.forEach(clip => add(clip.captions?.cues))
    if (!edited.size) return heardCues
    return mergeHeard(heardCues, [...edited.values()])
  }, [clips, draftCaptions, heardCues])
}
