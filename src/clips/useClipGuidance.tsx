// What the Clips editor suggests doing next: the step button, the one-time hint for each step,
// whether Export is ready, and the command palette's recent commands.
import { AudioLines, FolderOpen, LoaderCircle, Split, WandSparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CaptionCue } from '../captions'
import { editorStep } from '../editor-guidance'
import type { FolderTarget } from '../FolderProject'
import { readEditorGuidance, RECENT_COMMAND_LIMIT, writeEditorGuidance } from '../preferences'
import type { usePublisher } from '../usePublisher'
import { clipActions, registerClipActions } from './action-registry'
import { selectHasSource, sourceRequest, useSession } from './session-store'
import { momentCache, useSpeech } from './speech-store'
import { setMomentsOpen, setVisibleHint, useUi } from './ui-store'
import { askInput, setFindTab } from './find-store'
import { useClipDocument } from './document-store'
import { selectBusy, useExportState } from './export-store'
import { useHasKeptEdit } from './derived'
import { useCaptionsRunning } from './caption-store'
import { useApp } from '../app-store'

export type ClipGuidanceContext = {
  canTighten: boolean
  folderTarget: FolderTarget | null
  publisher: ReturnType<typeof usePublisher>
  transcript: CaptionCue[]
}

export function useClipGuidance(context: ClipGuidanceContext) {
  const { canTighten, folderTarget, publisher, transcript } = context
  const loading = useSession(state => state.loading)
  const sourceHasNoAudio = useSession(state => state.sourceHasNoAudio)
  const hasSource = useSession(selectHasSource)
  const clips = useClipDocument(state => state.clips)
  const sections = useClipDocument(state => state.sections)
  const busy = useExportState(selectBusy)
  const hasKeptEdit = useHasKeptEdit()
  const captionsRunning = useCaptionsRunning()
  const { chooseVideo, listenToVideo, tightenClips } = clipActions
  const settingsOpen = useApp(state => state.settingsOpen)
  const listening = useSpeech(state => state.listening)
  const [guidance, setGuidance] = useState(() => readEditorGuidance(localStorage))
  const seenHints = useRef(new Set(guidance.seenEditorHints))
  const visibleHint = useUi(state => state.visibleHint)
  useEffect(() => { writeEditorGuidance(localStorage, guidance) }, [guidance])
  const rememberCommand = (id: string) => setGuidance(current => ({
    ...current,
    recentCommandIds: [id, ...current.recentCommandIds.filter(recent => recent !== id)].slice(0, RECENT_COMMAND_LIMIT),
  }))

  const canExport = hasSource && !loading && (clips.length > 0 || !sections.length || hasKeptEdit)
  const nextStep = busy || publisher.busy ? 'export' : editorStep({
    hasSource,
    readyToSplit: sourceHasNoAudio || transcript.length > 0 || sections.length > 0 ||
      (momentCache.current.revision === sourceRequest.current && momentCache.current.batches.length > 0),
    canExportEdits: clips.length > 0 || hasKeptEdit,
    canTighten: canTighten && !captionsRunning,
  })
  const showHint = !(folderTarget && nextStep === 'transcribe') && !settingsOpen && !loading && !busy && visibleHint === nextStep
  useEffect(() => {
    if (settingsOpen || loading || busy || publisher.busy) return
    if (seenHints.current.has(nextStep)) {
      setVisibleHint(null)
      return
    }
    seenHints.current.add(nextStep)
    setVisibleHint(nextStep)
    setGuidance(current => ({ ...current, seenEditorHints: [...current.seenEditorHints, nextStep] }))
  }, [nextStep, settingsOpen, loading, busy, publisher.busy])
  const showSplit = (tab: 'find' | 'time' = 'find') => {
    setFindTab(tab)
    setMomentsOpen(true)
    if (tab === 'find') requestAnimationFrame(() => askInput.current?.focus())
  }
  registerClipActions({ showSplit })
  const stepButton = nextStep === 'export' || (folderTarget && nextStep === 'transcribe') ? null : {
    import: { label: 'Import', icon: <FolderOpen size={15} />, run: () => void chooseVideo(), disabled: loading },
    transcribe: { label: listening === null ? 'Transcribe' : 'Transcribing…', icon: listening === null ? <AudioLines size={15} /> : <LoaderCircle size={15} className="spin" />,
      run: () => void listenToVideo(), disabled: loading || listening !== null },
    split: { label: 'Split', icon: <Split size={15} />, run: () => showSplit(sourceHasNoAudio ? 'time' : 'find'), disabled: loading },
    tighten: { label: 'Tighten', icon: <WandSparkles size={15} />, run: () => tightenClips(clips), disabled: loading },
  }[nextStep]
  return { guidance, rememberCommand, canExport, nextStep, showHint, stepButton }
}
