// The clips list: reordering, previewing and playing clips, clearing the list, reviewing clips
// one by one, handing a clip to Edits, and the actions each row offers.
import { Channel, invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import {
  useEffect, useEffectEvent, useMemo, useRef, type Dispatch, type JSXElementConstructor, type ReactElement,
  type RefObject, type SetStateAction,
} from 'react'
import { effectiveBookends, type Bookends } from '../bookends'
import type { CaptionCue, CaptionTrack } from '../captions'
import { MAX_CLIPS, type Clip, type Range } from '../clip'
import type { VideoInfo } from '../clip-draft'
import { keptClipIds, reviewPosition, type ClipReviewStatus } from '../clip-review'
import { clipRate, rateLabel } from '../clip-speed'
import type { ClipRowActions } from '../ClipRow'
import { designLayersFor, type DesignLayer } from '../design-layers'
import { editFromShort, prepareHandoff, resolveExtras, withClipColor, type HandoffFile } from '../edit-handoff'
import type { EditAsk } from '../EditsView'
import type { FramePosition, Framing } from '../framing'
import { effectiveMusic, type Music } from '../music'
import type { Format } from '../preferences'
import type { Sequence, SequenceController, useSequenceCompositor } from '../sequence-compositor'
import type { CaptionJob } from './caption-job'
import { clipDocument } from './document-store'
import { message, setClips, setReviewClipId, setSelectedDesignId, setSelectedId, type Panel } from './editor-shared'

export type ClipListContext = {
  activeMusic: Music | null
  askEdits: (ask: EditAsk, show?: boolean) => void
  bookends: Bookends
  busy: boolean
  canMixPreview: boolean
  captionClip: (clip: Clip) => void
  captionJob: RefObject<CaptionJob | null>
  captionsRunning: boolean
  clipName: (clip: Clip) => string
  clipPreview: { id: number; remaining: number[]; } | null
  clipReviewOpen: boolean
  clips: Clip[]
  closeClipActions: () => void
  closeToolbarMenu: () => void
  currentCaptions: CaptionTrack | undefined
  disabled: boolean
  draftFormat: Format
  draftFraming: Framing
  duration: number
  exportLock: RefObject<boolean>
  format: Format
  framing: Framing
  handoff: { name: string; jobId: string; percent?: number; stopping?: boolean; } | null
  hasKeptEdit: boolean
  heardCues: CaptionCue[]
  keptRanges: Range[]
  loading: boolean
  momentRunning: boolean
  musicPath: string
  musicPlayer: RefObject<HTMLAudioElement | null>
  muted: boolean
  nextId: RefObject<number>
  playUntil: RefObject<number | null>
  position: FramePosition
  positions: Record<Format, FramePosition>
  previewPath: string
  previewSegments: Range[]
  projectBookends: Bookends
  projectMusic: Music | null
  range: Range
  recordEdit: (includeFrame?: boolean) => void
  renameClick: RefObject<number | null>
  renameClip: (id: number, title: string) => void
  resetRange: () => void
  reviewClipId: number | null
  selectClip: (clip: Clip) => void
  selectedId: number | null
  sequence: ReturnType<typeof useSequenceCompositor>
  setCaptionsOpen: (open: boolean) => void
  setClipActions: Dispatch<SetStateAction<number | null>>
  setClipPreview: Dispatch<SetStateAction<{ id: number; remaining: number[]; } | null>>
  setClipReviewOpen: Dispatch<SetStateAction<boolean>>
  setEditStatus: Dispatch<SetStateAction<string>>
  setExportChecked: Dispatch<SetStateAction<Set<number> | null>>
  setExportOpen: Dispatch<SetStateAction<boolean>>
  setHandoff: Dispatch<SetStateAction<{ name: string; jobId: string; percent?: number; stopping?: boolean; } | null>>
  setMomentsOpen: Dispatch<SetStateAction<boolean>>
  setNotice: Dispatch<SetStateAction<string>>
  setPanel: (next: Panel | ((current: Panel) => Panel)) => void
  setRenaming: Dispatch<SetStateAction<number | null>>
  sharedDesign: DesignLayer[]
  source: VideoInfo | null
  sourceRequest: RefObject<number>
  stopSequence: () => void
  tightenClips: (targets: Clip[]) => void
  titleClip: (clip: Clip) => Promise<void>
  updateClip: (clip: Clip) => void
  video: RefObject<HTMLVideoElement | null>
}

export function useClipList(context: ClipListContext) {
  const {
    activeMusic, askEdits, bookends, busy, canMixPreview, captionClip, captionJob, captionsRunning, clipName,
    clipPreview, clipReviewOpen, clips, closeClipActions, closeToolbarMenu, currentCaptions, disabled, draftFormat,
    draftFraming, duration, exportLock, format, framing, handoff, hasKeptEdit, heardCues, keptRanges, loading,
    momentRunning, musicPath, musicPlayer, muted, nextId, playUntil, position, positions, previewPath, previewSegments,
    projectBookends, projectMusic, range, recordEdit, renameClick, renameClip, resetRange, reviewClipId, selectClip,
    selectedId, sequence, setCaptionsOpen, setClipActions, setClipPreview, setClipReviewOpen, setEditStatus,
    setExportChecked, setExportOpen, setHandoff, setMomentsOpen, setNotice, setPanel, setRenaming, sharedDesign, source,
    sourceRequest, stopSequence, tightenClips, titleClip, updateClip, video,
  } = context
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
    if (clipDocument.getState().clips !== clips || exportLock.current || captionJob.current) {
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
      askEdits({ kind: 'clip', draft: withClipColor(draft, clip) })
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
  return {
    previewClip, playAllClips, clearClipsDisabled, clearAllClips, clipReviewIndex, keptIds, reviewAt, markReviewed,
    exportKept, openInEdits, cancelHandoff, exportOnly, duplicateClip, removeClip, addCaptionsFor, rowActions,
  }
}
