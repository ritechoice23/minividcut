// Editing on the timeline: the In and Out range, panning, marks, adding, selecting, splitting,
// trimming and tightening clips, dragging clip edges, the playhead and the range, and where
// the frame sits in the picture.
import type { LucideIcon } from 'lucide-react'
import { captionSlice, type CaptionCue } from '../captions'
import {
  clipSegments, deleteFromRanges, keptDuration, keptParts, MAX_CLIPS, MIN_RANGE, moveBoundary, stamp, validRange, withSegments,
  type Clip, type Range, splitPieces,
} from '../clip'
import type { DesignLayer } from '../design-layers'
import { activeTime } from '../editor-store'
import { cutTotal, findCuts, removeCuts, wordsIn } from '../tighten'
import {
  setClips, setDraftCaptions, setDraftDesign, setKeptRanges, setRange, setReviewIndex, setSections, setSelectedDesignId,
  setSelectedId,
} from './editor-shared'
import { nextId, playUntil, selectDuration, useSession, videoElement } from './session-store'
import { setCaptionsOpen, setClipActions, setClipPreview, setEditStatus, setMomentsOpen, setNotice, setPlaying, setRenaming, setTimelineStart, setTimelineZoom, timelinePanned, useUi } from './ui-store'
import { useClipLocked } from './export-store'
import { playingMoment } from './speech-store'
import { useClipDocument } from './document-store'
import { recordEdit } from './edit-actions'
import { useCanTrim, useSelectedLocked, useTimelineScale } from './derived'
import { seek, stopSequence } from './playback-actions'
import { revealTimelineTime, selectClip } from './timeline-actions'
import { useTimelineWindow } from './useTimelineView'
import { captionJob, useActiveCaptions, useCaptionKey } from './caption-store'
import { musicPlayer } from './music-store'
import { registerClipActions } from './action-registry'
import { useTimelineDrag } from './useTimelineDrag'
import { useTimelineMarks } from './useTimelineMarks'
import { useFraming } from './useFraming'

export type TimelineEditingContext = {
  activeFormat: { ratio: string; aspect: number; size: string; label: string; icon: LucideIcon; } | { ratio: string; aspect: number; size: string; label: string; icon: LucideIcon; }
  localDesign: DesignLayer[] | undefined
  resetWheelZoom: () => void
  sendSpeakerCancellation: (jobId: string) => void
  transcript: CaptionCue[]
}

export function useTimelineEditing(context: TimelineEditingContext) {
  const { localDesign, resetWheelZoom, sendSpeakerCancellation, transcript } = context
  const canTrim = useCanTrim()
  const activeCaptions = useActiveCaptions()
  const captionKey = useCaptionKey()
  const { toView, toSource, joined, compact, duration: timelineDuration } = useTimelineScale()
  const { pct, visibleTime, markShown, snapView } = useTimelineWindow()
  const selectedLocked = useSelectedLocked()
  const range = useClipDocument(state => state.range)
  const clips = useClipDocument(state => state.clips)
  const selectedId = useClipDocument(state => state.selectedId)
  const keptRanges = useClipDocument(state => state.keptRanges)
  const reviewIndex = useClipDocument(state => state.reviewIndex)
  const clipLocked = useClipLocked()
  const splitMode = useUi(state => state.splitMode)
  const source = useSession(state => state.source)
  const loading = useSession(state => state.loading)
  const duration = useSession(selectDuration)
  const video = videoElement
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

  const { setFramePosition, centerOnSpeaker, startPan, movePan, endPan } = useFraming({ sendSpeakerCancellation })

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
    resetWheelZoom()
    setTimelineZoom(1)
    setTimelineStart(0)
    setEditStatus('Timeline reset.')
  }

  // A new selection on the joined ruler must not restore footage hidden between its endpoints.
  const selectedParts = () => compact ? keptParts({ id: 0, ...range }, joined, duration) : [{ ...range }]
  const { addMarkAt, removeMarkId, renameMark, clearAllMarks, stepMarkFrom } = useTimelineMarks({ markShown })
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
    const original = clips[replaced]
    const title = original?.title
    const added = splitPieces(original, parts, duration).map((piece, index) => {
      return { ...piece, id: nextId.current++, title: title ? `${title} - Part ${index + 1}` : undefined,
        captions: captionSlice(activeCaptions, piece), design: localDesign, music: original?.music, bookends: original?.bookends }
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

  const { startClipEdgeDrag, moveClipEdgeDrag, scrub, startScrub, startPlayheadDrag, startTrackDrag, moveTrackDrag, finishTrackDrag, seekFromRuler } = useTimelineDrag({
    compact, editBoundary, joined, pct, snapView, timelineDuration, toSource, toView, visibleTime,
  })
  registerClipActions({
    addClip, addMarkAt, centerOnSpeaker, clearAllMarks, editBoundary, endPan, finishTrackDrag, moveClipEdgeDrag,
    movePan, moveTrackDrag, removeMarkId, renameMark, resetRange, resetTimeline, reviewSection, scrub,
    seekFromRuler, setFramePosition, splitAtPlayhead, splitParts, startClipEdgeDrag, startPan, startPlayheadDrag,
    startScrub, startTrackDrag, stepMarkFrom, tightenClips, trimSection, updateClip
  })
  return {
    editBoundary, setFramePosition, centerOnSpeaker, startPan, movePan, endPan, resetRange, resetTimeline, addMarkAt,
    removeMarkId, renameMark, clearAllMarks, stepMarkFrom, addClip, updateClip, tightenClips, reviewSection, splitParts,
    splitAtPlayhead, trimSection, renameClip, startClipEdgeDrag, moveClipEdgeDrag, scrub, startScrub,
    startPlayheadDrag, startTrackDrag, moveTrackDrag, finishTrackDrag, seekFromRuler,
  }
}
