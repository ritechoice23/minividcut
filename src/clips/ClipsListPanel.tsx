// // The clips list: every clip with its thumbnail, review, and the list's actions.
import { validRange, type Clip } from '../clip'
import type { ClipRowActions } from '../ClipRow'
import { ClipsSheet } from './ClipsSheet'
import { setTitleError, titledClips } from './speech-store'
import { closeToolbarMenu, setClipReviewOpen, setMomentsOpen, setToolbarMenu, useUi } from './ui-store'
import { FORMATS } from './ViewerParts'
import { askInput } from './find-store'
import { selectDuration, selectHasSource, useSession } from './session-store'
import { useClipDocument } from './document-store'
import { useClipName, useDisabled, useOutputFormat, useOutputFraming, useOutputPosition } from './derived'
import { selectBusy, useExportState } from './export-store'
import { captionJob } from './caption-store'
import { useCanMixPreview } from './music-store'
import { clipActions as sharedActions } from './action-registry'

export type ClipsListPanelProps = {
  autoTitles: boolean
  batchIndices: Map<number, number>
  clearClipsDisabled: boolean
  clipActions: number | null
  clipFrames: Record<number, string>
  clipLocked: (id: number) => boolean
  clipReviewIndex: number
  displayedClips: Clip[]
  keptIds: Set<number>
  rowActions: ClipRowActions
  savingLinkedVideo: boolean
  titleError: string
  titleProgress: string
  totalClipSeconds: number
}

export function ClipsListPanel(props: ClipsListPanelProps) {
  const {
    autoTitles, batchIndices, clearClipsDisabled, clipActions, clipFrames, clipLocked, clipReviewIndex, displayedClips,
    keptIds, rowActions, savingLinkedVideo, titleError, titleProgress, totalClipSeconds,
  } = props
  const toolbarMenu = useUi(state => state.toolbarMenu)
  const clipReviewOpen = useUi(state => state.clipReviewOpen)
  const {
    clearAllClips, exportKept, markReviewed, openExport, playAllClips, previewClip, reviewAt, saveLinkedVideo,
  } = sharedActions
  const preview = useSession(state => state.preview)
  const linkProgress = useSession(state => state.linkProgress)
  const source = useSession(state => state.source)
  const hasSource = useSession(selectHasSource)
  const duration = useSession(selectDuration)
  const range = useClipDocument(state => state.range)
  const framing = useOutputFraming()
  const renaming = useUi(state => state.renaming)
  const busy = useExportState(selectBusy)
  const exportBatch = useExportState(state => state.exportBatch)
  const disabled = useDisabled()
  const format = useOutputFormat()
  const position = useOutputPosition()
  const clipName = useClipName()
  const canMixPreview = useCanMixPreview()
  return (
    hasSource && <ClipsSheet disabled={disabled} busy={busy} clipName={clipName} canPreview={canMixPreview} totalSeconds={totalClipSeconds}
      onFind={() => { setMomentsOpen(true); askInput.current?.focus() }}
      menuOpen={toolbarMenu === 'clips'} onMenu={() => setToolbarMenu(current => current === 'clips' ? null : 'clips')} onCloseMenu={closeToolbarMenu}
      onPreviewClip={clip => previewClip(clip)} onPlayAll={playAllClips} clearDisabled={clearClipsDisabled} onClearAll={clearAllClips}
      review={{ open: clipReviewOpen, index: clipReviewIndex, onGoTo: reviewAt, onMark: markReviewed, keptCount: keptIds.size, onExportKept: exportKept,
        onToggle: () => {
          if (!clipReviewOpen) reviewAt(clipReviewIndex)
          setClipReviewOpen(!clipReviewOpen)
        } }}
      download={{ shown: Boolean(source?.linked && !source.partial), disabled: disabled || busy || savingLinkedVideo || preview === 'preparing',
        saving: savingLinkedVideo, onDownload: () => void saveLinkedVideo() }}
      partialNote={source?.partial ? linkProgress ? 'Ready footage can be edited and exported while the rest loads.' : 'Only the downloaded portion of the video is available.' : null}
      titles={{ note: titleProgress || titleError, canRetry: Boolean(titleError && autoTitles), onRetry: () => { titledClips.current.clear(); setTitleError('') } }}
      displayed={displayedClips} rowLook={clip => {
        const batchIndex = batchIndices.get(clip.id)
        const locked = clipLocked(clip.id)
        const clipOptions = locked ? exportBatch?.options : undefined
        const thumbPosition = clipOptions?.position ?? position
        return { locked, state: batchIndex === undefined ? undefined : exportBatch?.states[batchIndex],
          aspect: FORMATS[clipOptions?.format ?? format].aspect,
          fit: (clipOptions?.framing ?? framing) === 'fill' ? 'cover' : 'contain',
          objectPosition: `${thumbPosition.x}% ${thumbPosition.y}%` }
      }}
      thumbnails={clipFrames} renaming={renaming} menuFor={clipActions} canUpdate={!busy && validRange(range, duration)}
      canRemove={clip => !captionJob.current?.keys.has(`clip-${clip.id}`)} actions={rowActions} onOpenExport={openExport} />
  )
}
