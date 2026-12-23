// Where the picture sits in the frame: dragging it, setting its position, and centring on the speaker.
import { Channel, invoke } from '@tauri-apps/api/core'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { validRange } from '../clip'
import { frameTravel, panPosition, positionOnFace, type FramePosition } from '../framing'
import { recordEdit } from './edit-actions'
import { message, setFraming, setPositions } from './editor-shared'
import { selectDuration, sourceRequest, useSession } from './session-store'
import { setSpeakerProgress, speakerJob } from './speech-store'
import { frameDrag, setEditStatus, setNotice, setPanning } from './ui-store'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useCanPosition, useOutputFormat, useOutputFraming, useOutputPosition } from './derived'
import { useActiveFormat } from './ViewerParts'

export type FramingContext = {
  sendSpeakerCancellation: (jobId: string) => void
}

export function useFraming(context: FramingContext) {
  const { sendSpeakerCancellation } = context
  const duration = useSession(selectDuration)
  const range = useClipDocument(state => state.range)
  const source = useSession(state => state.source)
  const format = useOutputFormat()
  const framing = useOutputFraming()
  const position = useOutputPosition()
  const canPosition = useCanPosition()
  const selectedClip = useClipDocument(selectSelectedClip)
  const activeFormat = useActiveFormat()
  const previewAspect = useSession(state => state.previewAspect)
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
  return { setFramePosition, centerOnSpeaker, startPan, movePan, endPan }
}
