// // The Intro/Outro panel: the videos played before and after each clip.
import { BookendsMenu } from '../BookendsMenu'
import { validRange } from '../clip'
import { EXTENSIONS } from './editor-shared'
import { closePanel } from './timeline-actions'
import { selectDuration, useSession } from './session-store'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { useDisabled } from './derived'
import { useActiveFormat } from './ViewerParts'
import { clipActions } from './action-registry'

export type ClipsBookendsPanelProps = {
  musicSourceRevision: number
  sequenceKey: string
}

export function ClipsBookendsPanel(props: ClipsBookendsPanelProps) {
  const { musicSourceRevision, sequenceKey } = props
  const { changeBookend, playSequence } = clipActions
  const duration = useSession(selectDuration)
  const range = useClipDocument(state => state.range)
  const projectBookends = useClipDocument(state => state.projectBookends)
  const selectedClip = useClipDocument(selectSelectedClip)
  const panel = useUi(state => state.panel)
  const busy = useExportState(selectBusy)
  const disabled = useDisabled()
  const activeFormat = useActiveFormat()
  return (
    <BookendsMenu key={`bookends-${musicSourceRevision}`} project={projectBookends}
      clip={selectedClip ? { bookends: selectedClip.bookends, title: selectedClip.title || 'Selected clip' } : null}
      open={panel === 'bookends'} onClose={() => closePanel('bookends')}
      aspect={activeFormat.aspect} disabled={disabled || busy} videoExtensions={EXTENSIONS} onChange={changeBookend}
      canPreview={Boolean(sequenceKey && validRange(range, duration))} onPreview={playSequence} />
  )
}
