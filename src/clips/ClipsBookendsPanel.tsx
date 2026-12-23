// // The Intro/Outro panel: the videos played before and after each clip.
import type { LucideIcon } from 'lucide-react'
import type { Bookend, Bookends } from '../bookends'
import { BookendsMenu } from '../BookendsMenu'
import { validRange, type Clip, type Range } from '../clip'
import { EXTENSIONS } from './editor-shared'
import { closePanel } from './timeline-actions'
import { selectDuration, useSession } from './session-store'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { useDisabled } from './derived'
import { useActiveFormat } from './ViewerParts'

export type ClipsBookendsPanelProps = {
  changeBookend: (scope: "project" | "clip", end: keyof Bookends, value: Bookend | null | undefined) => void
  musicSourceRevision: number
  playSequence: () => void
  sequenceKey: string
}

export function ClipsBookendsPanel(props: ClipsBookendsPanelProps) {
  const { changeBookend, musicSourceRevision, playSequence, sequenceKey } = props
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
