// // The Color panel: a look and adjustments for one clip or all of them.
import type { Clip } from '../clip'
import type { ClipColor } from '../clip-color'
import { ClipColorPanel } from '../ClipColorPanel'
import { closePanel } from './timeline-actions'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { useClipName, useDisabled } from './derived'

export type ClipsColorPanelProps = {
  clipFrames: Record<number, string>
  setClipColor: (color: ClipColor | undefined, all: boolean, typing?: string) => void
}

export function ClipsColorPanel(props: ClipsColorPanelProps) {
  const { clipFrames, setClipColor } = props
  const clips = useClipDocument(state => state.clips)
  const selectedClip = useClipDocument(selectSelectedClip)
  const panel = useUi(state => state.panel)
  const busy = useExportState(selectBusy)
  const disabled = useDisabled()
  const clipName = useClipName()
  return (
    panel === 'color' && <ClipColorPanel clips={clips} selected={selectedClip} name={selectedClip && clipName(selectedClip)} frame={clipFrames[(selectedClip ?? clips[0])?.start]}
      disabled={disabled || busy} onChange={setClipColor} onClose={() => closePanel('color')} />
  )
}
