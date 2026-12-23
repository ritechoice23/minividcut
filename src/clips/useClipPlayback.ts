// Playing the Clips video: seeking, play and pause for the source, the joined preview and the
// music mix, and stepping the playhead.
import { useCallback, type RefObject } from 'react'
import type { Bookends } from '../bookends'
import type { CaptionTrack } from '../captions'
import { validRange, type Range } from '../clip'
import { activeTime, playbackClock } from '../editor-store'
import type { Moment } from '../moments'
import type { Music } from '../music'
import type { useSequenceCompositor } from '../sequence-compositor'
import { message } from './editor-shared'
import { playUntil, selectDuration, useSession, videoElement } from './session-store'
import { setNotice, useUi } from './ui-store'
import { useExportState } from './export-store'
import { useClipDocument } from './document-store'
import { useOutputFormat, useOutputFraming, useOutputPosition } from './derived'
import { seek } from './playback-actions'

export type ClipPlaybackContext = {
  activeMusic: Music | null
  bookends: Bookends
  closeClipPreview: () => void
  currentCaptions: CaptionTrack | undefined
  musicPath: string
  musicPlayer: RefObject<HTMLAudioElement | null>
  playingMoment: RefObject<Moment | null>
  previewSegments: Range[]
  sequence: ReturnType<typeof useSequenceCompositor>
  sequenceActive: boolean
  sequenceKey: string
  toSource: (time: number) => number
  toView: (time: number) => number
}

export function useClipPlayback(context: ClipPlaybackContext) {
  const {
    activeMusic, bookends, closeClipPreview, currentCaptions, musicPath, musicPlayer, playingMoment, previewSegments,
    sequence, sequenceActive, sequenceKey, toSource, toView,
  } = context
  const format = useOutputFormat()
  const framing = useOutputFraming()
  const position = useOutputPosition()
  const range = useClipDocument(state => state.range)
  const clips = useClipDocument(state => state.clips)
  const selectedId = useClipDocument(state => state.selectedId)
  const sections = useClipDocument(state => state.sections)
  const reviewIndex = useClipDocument(state => state.reviewIndex)
  const exportBatch = useExportState(state => state.exportBatch)
  const muted = useUi(state => state.muted)
  const source = useSession(state => state.source)
  const loading = useSession(state => state.loading)
  const duration = useSession(selectDuration)
  const video = videoElement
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
  return { captionSeek, captionPlayhead, playSequence, togglePlay, playMusicMix, seekPlayback }
}
