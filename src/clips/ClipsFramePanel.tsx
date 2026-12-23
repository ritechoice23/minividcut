// // The Frame panel: the export shape, framing, position and speed.
import type { LucideIcon } from 'lucide-react'
import { setFormat } from '../app-store'
import type { Clip } from '../clip'
import type { FramePosition, Framing } from '../framing'
import type { Format } from '../preferences'
import { FramePanel } from './FramePanel'
import { closePanel } from './timeline-actions'
import { setGuide, useUi } from './ui-store'
import { useCanPosition, useFindingSpeaker, useOutputFormat, useOutputFraming, useOutputPosition, usePositionAxis, useSelectedLocked } from './derived'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useActiveFormat } from './ViewerParts'
import { clipActions } from './action-registry'

export type ClipsFramePanelProps = {
  sequenceActive: boolean
  setClipSpeed: (rate: number) => void
}

export function ClipsFramePanel(props: ClipsFramePanelProps) {
  const { sequenceActive, setClipSpeed } = props
  const framing = useOutputFraming()
  const selectedClip = useClipDocument(selectSelectedClip)
  const panel = useUi(state => state.panel)
  const guide = useUi(state => state.guide)
  const canPosition = useCanPosition()
  const findingSpeaker = useFindingSpeaker()
  const selectedLocked = useSelectedLocked()
  const format = useOutputFormat()
  const position = useOutputPosition()
  const positionAxis = usePositionAxis()
  const activeFormat = useActiveFormat()
  const { centerOnSpeaker, setFramePosition } = clipActions
  return (
    panel === 'frame' && <FramePanel onClose={() => closePanel('frame')} format={format} framing={framing} onFormat={setFormat}
      locked={selectedLocked} axis={positionAxis} canPosition={canPosition} position={position} onPosition={setFramePosition}
      findingSpeaker={findingSpeaker} onCenterOnSpeaker={() => void centerOnSpeaker()}
      selectedClip={selectedClip} joinedPreview={sequenceActive} onSpeed={setClipSpeed}
      guide={guide} onGuide={setGuide} sizeLabel={`${activeFormat.ratio} · ${activeFormat.size}`} />
  )
}
