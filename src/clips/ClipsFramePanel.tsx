// The Frame panel: the export shape, framing, position and speed.
import { setFormat, useApp } from '../app-store'
import { FramePanel } from './FramePanel'
import { closePanel } from './timeline-actions'
import { setGuide, useUi } from './ui-store'
import { useCanPosition, useFindingSpeaker, useOutputFormat, useOutputFraming, useOutputPosition, usePositionAxis, useSelectedLocked } from './derived'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useActiveFormat } from './ViewerParts'
import { clipActions } from './action-registry'
import { exportLock } from './export-store'
import { importLock } from './session-store'
import { recordEdit } from './edit-actions'
import { setClips } from './editor-shared'
import { frameSize } from '../clip-output'
import { clipRate, withRate } from '../clip-speed'

export function ClipsFramePanel() {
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
  const resolution = useApp(state => state.preferences.clipResolution)
  const { centerOnSpeaker, setFramePosition } = clipActions
  const selectedId = useClipDocument(state => state.selectedId)
  const setClipSpeed = (rate: number) => {
    if (!selectedClip || selectedLocked || exportLock.current || importLock.current || clipRate(selectedClip) === rate) return
    recordEdit()
    setClips(items => items.map(item => item.id === selectedId ? withRate(item, rate) : item))
  }
  return (
    panel === 'frame' && <FramePanel onClose={() => closePanel('frame')} format={format} framing={framing} onFormat={setFormat}
      locked={selectedLocked} axis={positionAxis} canPosition={canPosition} position={position} onPosition={setFramePosition}
      findingSpeaker={findingSpeaker} onCenterOnSpeaker={() => void centerOnSpeaker()}
      selectedClip={selectedClip} onSpeed={setClipSpeed}
      guide={guide} onGuide={setGuide} sizeLabel={`${activeFormat.ratio} · ${frameSize(format, resolution)}`} />
  )
}
