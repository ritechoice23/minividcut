// The Color panel: a look and adjustments for one clip or all of them.
import { ClipColorPanel } from '../ClipColorPanel'
import { closePanel } from './timeline-actions'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useUi } from './ui-store'
import { exportLock, selectBusy, useExportState } from './export-store'
import { useClipName, useDisabled } from './derived'
import { importLock } from './session-store'
import { recordEdit } from './edit-actions'
import { setClips } from './editor-shared'
import { type ClipColor, withColor } from '../clip-color'
import { clipActions } from './action-registry'

export type ClipsColorPanelProps = {
  clipFrames: Record<number, string>
}

export function ClipsColorPanel(props: ClipsColorPanelProps) {
  const { clipFrames } = props
  const selectedId = useClipDocument(state => state.selectedId)
  const exporting = useExportState(selectBusy)
  const { recordDesignTyping } = clipActions
  const setClipColor = (color: ClipColor | undefined, all: boolean, typing?: string) => {
    if (exporting || exportLock.current || importLock.current) return
    typing ? recordDesignTyping(typing) : recordEdit()
    setClips(items => items.map(item => all || item.id === selectedId ? withColor(item, color) : item))
  }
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
