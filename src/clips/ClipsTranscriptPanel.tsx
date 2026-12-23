// The Transcript panel: the heard words, edited to cut the clip.
import type { CaptionCue } from '../captions'
import type { Range } from '../clip'
import { TranscriptEditor } from '../TranscriptEditor'
import { closeClipPreview, closePanel } from './timeline-actions'
import { setPanel, useUi } from './ui-store'
import { useSession } from './session-store'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useClipName } from './derived'
import { useCanMixPreview } from './music-store'
import { clipActions } from './action-registry'

export type ClipsTranscriptPanelProps = {
  listening: number | null
  musicSourceRevision: number
  transcript: CaptionCue[]
  transcriptLocked: boolean
  transcriptSegments: Range[]
  unheard: boolean
}

export function ClipsTranscriptPanel(props: ClipsTranscriptPanelProps) {
  const { listening, musicSourceRevision, transcript, transcriptLocked, transcriptSegments, unheard } = props
  const { applyTranscriptEdit, replaceTranscriptWords, listenToVideoStable, previewTranscriptCut } = clipActions
  const sourceHasNoAudio = useSession(state => state.sourceHasNoAudio)
  const selectedClip = useClipDocument(selectSelectedClip)
  const panel = useUi(state => state.panel)
  const clipName = useClipName()
  const canMixPreview = useCanMixPreview()
  return (
    panel === 'transcript' && <TranscriptEditor key={`${musicSourceRevision}:${selectedClip?.id ?? 'video'}`}
      cues={transcript} segments={transcriptSegments} clipName={selectedClip ? clipName(selectedClip) : undefined}
      disabled={transcriptLocked} noAudio={sourceHasNoAudio} canListen={unheard} canPreview={canMixPreview} listening={listening}
      onListen={listenToVideoStable} onPreview={previewTranscriptCut} onApply={applyTranscriptEdit} onReplace={replaceTranscriptWords}
      onClose={() => { setPanel(null); closeClipPreview(); closePanel('transcript') }} />
  )
}
