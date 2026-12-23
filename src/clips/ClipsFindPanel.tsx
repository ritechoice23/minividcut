// // The Find Clips panel in the Clips editor: the search, its results and Split by Time.
import type { LucideIcon } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import { setPreferences, useApp } from '../app-store'
import { splitRange, type Clip, type Range } from '../clip'
import type { splitOutcome } from '../editor-guidance'
import type { Moment, MomentSearchStatus } from '../moments'
import type { AgentId, Preferences } from '../preferences'
import type { FolderSearch } from './find-store'
import { FindPanel, type FindTab } from './FindPanel'
import type { PreviewMode } from './session-store'
import { setMomentsOpen, setSplitMode, useUi } from './ui-store'
import { askInput, setFindTab, setMomentCount, setMomentLength, setMomentPicks, setMomentStatus, stopMomentSearch, useFind, useMomentMessage, usePickedCount } from './find-store'
import { setFolderResults, setWholeFolder, useFolder } from './folder-store'
import { selectHasSource, useSession } from './session-store'
import { useClipDocument } from './document-store'
import { selectBusy, useExportState } from './export-store'
import { useCanSaveRange, useSplitDetail, useTrimDisabled } from './derived'
import { useEditingCaptionJob } from './caption-store'
import { useActiveFormat } from './ViewerParts'
import { clipActions } from './action-registry'

export type ClipsFindPanelProps = {
  agentIssue: AgentId | null
  clipFrames: Record<number, string>
  multipleVideos: boolean
  openAiSettings: () => void
  setAgentIssue: Dispatch<SetStateAction<AgentId | null>>
}

export function ClipsFindPanel(props: ClipsFindPanelProps) {
  const { agentIssue, clipFrames, multipleVideos, openAiSettings, setAgentIssue } = props
  const findTab = useFind(state => state.findTab)
  const folderSearch = useFind(state => state.folderSearch)
  const momentCount = useFind(state => state.momentCount)
  const momentLength = useFind(state => state.momentLength)
  const momentPicks = useFind(state => state.momentPicks)
  const momentProgress = useFind(state => state.momentProgress)
  const momentQuery = useFind(state => state.momentQuery)
  const momentRunning = useFind(state => state.momentRunning)
  const moments = useFind(state => state.moments)
  const momentStopping = useFind(state => state.momentStopping)
  const momentMessage = useMomentMessage()
  const pickedCount = usePickedCount()
  const folderCount = useFolder(state => state.folderCount)
  const wholeFolder = useFolder(state => state.wholeFolder)
  const loading = useSession(state => state.loading)
  const preview = useSession(state => state.preview)
  const hasSource = useSession(selectHasSource)
  const clips = useClipDocument(state => state.clips)
  const range = useClipDocument(state => state.range)
  const momentsOpen = useUi(state => state.momentsOpen)
  const splitMode = useUi(state => state.splitMode)
  const busy = useExportState(selectBusy)
  const preferences = useApp(state => state.preferences)
  const canSaveRange = useCanSaveRange()
  const trimDisabled = useTrimDisabled()
  const splitDetail = useSplitDetail()
  const editingCaptionJob = useEditingCaptionJob()
  const activeFormat = useActiveFormat()
  const { addPickedMoments, clearMoments, previewMoment, requestSearch, splitAtPlayhead, splitParts } = clipActions
  return (
    (momentsOpen || multipleVideos) && hasSource && <FindPanel open={momentsOpen}
      onClose={() => { setMomentsOpen(false); askInput.current?.blur() }}
      askInput={askInput} tab={findTab} onTab={setFindTab}
      folder={{ multiple: multipleVideos, count: folderCount, whole: wholeFolder, searching: Boolean(folderSearch), onWhole: setWholeFolder, results: setFolderResults }}
      canAsk={hasSource} loading={loading} query={momentQuery} onSearch={requestSearch}
      agentIssue={agentIssue} preferences={preferences} onPreferences={setPreferences}
      onAgentFixed={() => { setAgentIssue(null); setMomentStatus('Signed in. Run your search again.') }} onOpenAiSettings={openAiSettings}
      length={momentLength} onLength={setMomentLength} count={momentCount} onCount={setMomentCount}
      running={momentRunning} stopping={momentStopping} progress={momentProgress} message={momentMessage} onStop={stopMomentSearch}
      moments={moments} clips={clips} picks={momentPicks} onTogglePick={key => setMomentPicks(current => {
        const next = new Set(current)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })}
      aspect={activeFormat.aspect} pictures={clipFrames} canPreview={preview === 'direct' || preview === 'proxy'} onPreview={previewMoment}
      pickedCount={pickedCount} onClearMoments={clearMoments} addDisabled={busy} onAddPicked={addPickedMoments}
      split={{ mode: splitMode, onMode: setSplitMode, detail: splitDetail, disabled: trimDisabled || !canSaveRange || editingCaptionJob,
        atPlayhead: splitAtPlayhead, every: seconds => splitParts(splitRange(range, seconds)) }} />
  )
}
