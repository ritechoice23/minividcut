// Editing on the timeline: the In and Out range, panning, marks, adding, selecting, splitting,
// trimming and tightening clips, dragging clip edges, the playhead and the range, and where
// the frame sits in the picture.
import { Channel, invoke } from '@tauri-apps/api/core'
import type { LucideIcon } from 'lucide-react'
import type {
  Dispatch, JSXElementConstructor, ReactElement, PointerEvent as ReactPointerEvent, RefObject, SetStateAction,
} from 'react'
import { captionSlice, type CaptionCue, type CaptionStyle } from '../captions'
import {
  clipSegments, deleteFromRanges, keptDuration, keptParts, MAX_CLIPS, MIN_RANGE, moveBoundary, resizeClipEdge, stamp,
  validRange, withSegments, type Clip, type Range,
} from '../clip'
import type { VideoInfo } from '../clip-draft'
import type { DesignLayer } from '../design-layers'
import { activeTime, playbackClock } from '../editor-store'
import { frameTravel, panPosition, positionOnFace, type FramePosition, type Framing } from '../framing'
import type { Moment } from '../moments'
import type { Format } from '../preferences'
import type { Sequence, SequenceController, useSequenceCompositor } from '../sequence-compositor'
import { addMark, removeMark, stepMark, updateMark, type Mark } from '../shared/marks'
import { cutTotal, findCuts, removeCuts, wordsIn } from '../tighten'
import { panTimeline, timelineTime } from '../timeline'
import type { CaptionJob } from './caption-job'
import {
  message, setClips, setDraftCaptions, setDraftDesign, setFraming, setKeptRanges, setMarks, setPositions, setRange,
  setReviewIndex, setSections, setSelectedDesignId, setSelectedId,
} from './editor-shared'

export type TimelineEditingContext = {
  activeCaptions: { cues: CaptionCue[]; style: CaptionStyle; } | undefined
  activeFormat: { ratio: string; aspect: number; size: string; label: string; icon: LucideIcon; } | { ratio: string; aspect: number; size: string; label: string; icon: LucideIcon; }
  busy: boolean
  canPosition: boolean
  canTrim: boolean
  captionJob: RefObject<CaptionJob | null>
  captionKey: string
  clipEdgeDrag: RefObject<{ clip: Clip; side: "start" | "end"; axisPointer: number; value: number; recorded: boolean; } | null>
  clipLocked: (id: number) => boolean
  clips: Clip[]
  compact: boolean
  duration: number
  format: Format
  frameDrag: RefObject<{ x: number; y: number; travel: FramePosition; position: FramePosition; } | null>
  framing: Framing
  joined: Range[]
  keptRanges: Range[]
  loading: boolean
  localDesign: DesignLayer[] | undefined
  marks: Mark[]
  markShown: (at: number) => boolean
  musicPlayer: RefObject<HTMLAudioElement | null>
  nextId: RefObject<number>
  pct: (value: number) => number
  playheadOffset: RefObject<number>
  playingMoment: RefObject<Moment | null>
  playUntil: RefObject<number | null>
  position: FramePosition
  previewAspect: number
  range: Range
  recordEdit: (includeFrame?: boolean) => void
  resetWheelZoom: () => void
  revealTimelineTime: (point: number) => void
  reviewIndex: number | null
  seek: (position: number, keepSequence?: boolean) => void
  selectedClip: Clip | undefined
  selectedId: number | null
  selectedLocked: boolean
  sendSpeakerCancellation: (jobId: string) => void
  sequence: ReturnType<typeof useSequenceCompositor>
  setCaptionsOpen: (open: boolean) => void
  setClipActions: Dispatch<SetStateAction<number | null>>
  setClipPreview: Dispatch<SetStateAction<{ id: number; remaining: number[]; } | null>>
  setDragRanges: Dispatch<SetStateAction<Range[] | null>>
  setEditStatus: Dispatch<SetStateAction<string>>
  setGrabbingTimeline: Dispatch<SetStateAction<boolean>>
  setMomentsOpen: Dispatch<SetStateAction<boolean>>
  setNotice: Dispatch<SetStateAction<string>>
  setPanning: Dispatch<SetStateAction<boolean>>
  setPlaying: Dispatch<SetStateAction<boolean>>
  setRenaming: Dispatch<SetStateAction<number | null>>
  setSpeakerProgress: Dispatch<SetStateAction<{ percent: number; canceling: boolean; } | null>>
  setTimelineStart: Dispatch<SetStateAction<number>>
  setTimelineZoom: Dispatch<SetStateAction<number>>
  snapView: (wanted: number, skip: number | null, bypass: boolean) => number
  source: VideoInfo | null
  sourceRequest: RefObject<number>
  speakerJob: RefObject<{ id: string; ready: boolean; canceled: boolean; } | null>
  splitMode: "mark" | "add"
  stopSequence: () => void
  timelineDrag: RefObject<{ x: number; start: number; width: number; moved: boolean; } | null>
  timelineDuration: number
  timelinePanned: RefObject<boolean>
  timelineZoom: number
  toSource: (time: number) => number
  toView: (time: number) => number
  track: RefObject<HTMLDivElement | null>
  transcript: CaptionCue[]
  trimDrag: RefObject<{ range: Range; offset: number; } | null>
  video: RefObject<HTMLVideoElement | null>
  visibleTime: { start: number; end: number; span: number; maxStart: number; }
}

export function useTimelineEditing(context: TimelineEditingContext) {
  const {
    activeCaptions, activeFormat, busy, canPosition, canTrim, captionJob, captionKey, clipEdgeDrag, clipLocked, clips,
    compact, duration, format, frameDrag, framing, joined, keptRanges, loading, localDesign, marks, markShown,
    musicPlayer, nextId, pct, playheadOffset, playingMoment, playUntil, position, previewAspect, range, recordEdit,
    resetWheelZoom, revealTimelineTime, reviewIndex, seek, selectedClip, selectedId, selectedLocked,
    sendSpeakerCancellation, sequence, setCaptionsOpen, setClipActions, setClipPreview, setDragRanges, setEditStatus,
    setGrabbingTimeline, setMomentsOpen, setNotice, setPanning, setPlaying, setRenaming, setSpeakerProgress,
    setTimelineStart, setTimelineZoom, snapView, source, sourceRequest, speakerJob, splitMode, stopSequence,
    timelineDrag, timelineDuration, timelinePanned, timelineZoom, toSource, toView, track, transcript, trimDrag, video,
    visibleTime,
  } = context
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
    resetWheelZoom()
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
  return {
    editBoundary, setFramePosition, centerOnSpeaker, startPan, movePan, endPan, resetRange, resetTimeline, addMarkAt,
    removeMarkId, renameMark, clearAllMarks, stepMarkFrom, addClip, updateClip, tightenClips, reviewSection, splitParts,
    splitAtPlayhead, selectClip, trimSection, renameClip, startClipEdgeDrag, moveClipEdgeDrag, scrub, startScrub,
    startPlayheadDrag, startTrackDrag, moveTrackDrag, finishTrackDrag, seekFromRuler,
  }
}
