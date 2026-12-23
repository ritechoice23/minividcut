// Playing the Clips video: seeking, play and pause for the source, the joined preview and the
// music mix, and stepping the playhead.
import {
  useCallback, type Dispatch, type JSXElementConstructor, type ReactElement, type RefObject, type SetStateAction,
} from 'react'
import type { Bookends } from '../bookends'
import type { CaptionTrack } from '../captions'
import { validRange, type Clip, type Range } from '../clip'
import type { VideoInfo } from '../clip-draft'
import { activeTime, playbackClock } from '../editor-store'
import type { FramePosition, Framing } from '../framing'
import type { Moment } from '../moments'
import type { Music } from '../music'
import type { Format } from '../preferences'
import type { Sequence, SequenceController, useSequenceCompositor } from '../sequence-compositor'
import { message, type ExportBatch } from './editor-shared'

export type ClipPlaybackContext = {
  activeMusic: Music | null
  bookends: Bookends
  clips: Clip[]
  closeClipPreview: () => void
  currentCaptions: CaptionTrack | undefined
  duration: number
  exportBatch: ExportBatch | null
  format: Format
  framing: Framing
  ignoreTimeUpdateUntil: RefObject<number>
  loading: boolean
  musicPath: string
  musicPlayer: RefObject<HTMLAudioElement | null>
  muted: boolean
  playingMoment: RefObject<Moment | null>
  playUntil: RefObject<number | null>
  position: FramePosition
  previewSegments: Range[]
  range: Range
  reviewIndex: number | null
  sections: Range[]
  selectedId: number | null
  sequence: ReturnType<typeof useSequenceCompositor>
  sequenceActive: boolean
  sequenceKey: string
  setNotice: Dispatch<SetStateAction<string>>
  setPlaybackTime: (value: number) => void
  source: VideoInfo | null
  stopSequence: () => void
  toSource: (time: number) => number
  toView: (time: number) => number
  video: RefObject<HTMLVideoElement | null>
}

export function useClipPlayback(context: ClipPlaybackContext) {
  const {
    activeMusic, bookends, clips, closeClipPreview, currentCaptions, duration, exportBatch, format, framing,
    ignoreTimeUpdateUntil, loading, musicPath, musicPlayer, muted, playingMoment, playUntil, position, previewSegments,
    range, reviewIndex, sections, selectedId, sequence, sequenceActive, sequenceKey, setNotice, setPlaybackTime, source,
    stopSequence, toSource, toView, video,
  } = context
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
    if (sequence.path && player.readyState > 0) { // its player always exists and says it's ready, so check the preview shows
      player.seek(player.currentTime + offset)
    } else if (!sequence.preparing) seek(toSource(toView(playbackClock.get()) + offset))
  }
  return { seek, captionSeek, captionPlayhead, playSequence, togglePlay, playMusicMix, seekPlayback }
}
