// // The Captions panel: writing, editing and styling captions, and caption files.
import { isTauri } from '@tauri-apps/api/core'
import type { SetStateAction } from 'react'
import type { CaptionModel } from '../CaptionEditor'
import type { CaptionCue, CaptionProgress, CaptionStyle, CaptionTrack } from '../captions'
import type { Clip, Range } from '../clip'
import type { Format } from '../preferences'
import type { CaptionStatus } from './caption-job'
import { CaptionsSheet, type CaptionTab } from './CaptionsSheet'
import { selectHasSource, useSession } from './session-store'
import { selectSelectedClip, useClipDocument } from './document-store'
import { useUi } from './ui-store'
import { selectBusy, useExportState } from './export-store'
import { useOutputFormat, useSelectedLocked } from './derived'
import { setCaptionTab, sharedCaptionStyle, useActiveCaptions, useCaptionKey, useCaptionsRunning, useCaptionState, useEditingCaptionJob } from './caption-store'
import { clipActions } from './action-registry'

export type ClipsCaptionsPanelProps = {
  cancelCaptions: () => void
  captionLabel: string
  captionPlayhead: () => number
  captionSeek: (position: number) => void
  generateCaptions: () => undefined
  importCaptionFile: (mode: "clip" | "video") => Promise<void>
  saveCaptionFile: (format: "srt" | "vtt" | "ass") => Promise<void>
  saveCaptions: (track: CaptionTrack) => void
  saveCaptionStyle: (style: CaptionStyle) => void
  showCaptionEditor: boolean
  titleProgress: string
}

export function ClipsCaptionsPanel(props: ClipsCaptionsPanelProps) {
  const {
    cancelCaptions, captionLabel, captionPlayhead, captionSeek, generateCaptions, importCaptionFile, saveCaptionFile,
    saveCaptions, saveCaptionStyle, showCaptionEditor, titleProgress,
  } = props
  const hasSource = useSession(selectHasSource)
  const clips = useClipDocument(state => state.clips)
  const range = useClipDocument(state => state.range)
  const selectedClip = useClipDocument(selectSelectedClip)
  const panel = useUi(state => state.panel)
  const busy = useExportState(selectBusy)
  const selectedLocked = useSelectedLocked()
  const format = useOutputFormat()
  const editingCaptionJob = useEditingCaptionJob()
  const captionsRunning = useCaptionsRunning()
  const activeCaptions = useActiveCaptions()
  const captionKey = useCaptionKey()
  const captionTab = useCaptionState(state => state.captionTab)
  const captionModel = useCaptionState(state => state.captionModel)
  const captionProgress = useCaptionState(state => state.captionProgress)
  const captionStatus = useCaptionState(state => state.captionStatus)
  const { applyCaptionStyle, closeCaptions } = clipActions
  return (
    panel === 'captions' && <CaptionsSheet label={captionLabel} onClose={closeCaptions}
      emptyReason={showCaptionEditor ? null : !hasSource ? 'Open a video to add captions.' : selectedLocked ? 'This clip is locked while it exports.' : 'Select a clip or mark a range to add captions.'}
      tab={captionTab} onTab={setCaptionTab} editorKey={captionKey}
      editor={{ label: captionLabel, range, track: activeCaptions, model: captionModel, progress: captionProgress,
        status: captionStatus?.key === captionKey || captionStatus?.key === 'batch' ? captionStatus.text : '',
        editing: editingCaptionJob, canGenerate: !titleProgress, defaultStyle: sharedCaptionStyle.current ?? undefined,
        onChange: saveCaptions, onGenerate: generateCaptions, onCancel: cancelCaptions, onSeek: captionSeek, getTime: captionPlayhead }}
      canUseFiles={isTauri()} busy={busy} clipSelected={Boolean(selectedClip)}
      onImport={mode => void importCaptionFile(mode)} onSave={format => void saveCaptionFile(format)}
      format={format} canApplyStyle={!busy && !captionsRunning} onStyle={saveCaptionStyle} onApplyStyle={applyCaptionStyle}
      clipCount={clips.length} />
  )
}
