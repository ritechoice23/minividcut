// What the Clips editor suggests doing next: the step it works out, the one-time hint for each step,
// the top bar's step button, and the command palette's recent commands.
import { AudioLines, FolderOpen, LoaderCircle, Split, WandSparkles } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CaptionCue } from '../captions'
import { editorStep } from '../editor-guidance'
import type { FolderTarget } from '../FolderProject'
import { readEditorGuidance, RECENT_COMMAND_LIMIT, writeEditorGuidance } from '../preferences'
import type { usePublisher } from '../usePublisher'
import { clipActions, registerClipActions } from './action-registry'
import { selectHasSource, sourceRequest, useSession } from './session-store'
import { momentCache, useSpeech } from './speech-store'
import { setMomentsOpen, setNextStep, setVisibleHint, useUi } from './ui-store'
import { askInput, setFindTab } from './find-store'
import { useClipDocument } from './document-store'
import { selectBusy, useExportState } from './export-store'
import { useHasKeptEdit } from './derived'
import { useCaptionsRunning } from './caption-store'
import { useApp } from '../app-store'

export type ClipGuidanceContext = {
  canTighten: boolean
  publisher: ReturnType<typeof usePublisher>
  transcript: CaptionCue[]
}

/** Whether the one-time hint for the suggested step shows now. */
export function useShowHint(folderTarget: FolderTarget | null) {
  const nextStep = useUi(state => state.nextStep)
  const visibleHint = useUi(state => state.visibleHint)
  const settingsOpen = useApp(state => state.settingsOpen)
  const loading = useSession(state => state.loading)
  const busy = useExportState(selectBusy)
  return !(folderTarget && nextStep === 'transcribe') && !settingsOpen && !loading && !busy && visibleHint === nextStep
}

/** The top bar's button for the suggested step, or null when the step is Export or has no button. */
export function useStepButton(folderTarget: FolderTarget | null) {
  const nextStep = useUi(state => state.nextStep)
  const loading = useSession(state => state.loading)
  const sourceHasNoAudio = useSession(state => state.sourceHasNoAudio)
  const listening = useSpeech(state => state.listening)
  const clips = useClipDocument(state => state.clips)
  const { chooseVideo, listenToVideo, showSplit, tightenClips } = clipActions
  if (nextStep === 'export' || (folderTarget && nextStep === 'transcribe')) return null
  return {
    import: { label: 'Import', icon: <FolderOpen size={15} />, run: () => void chooseVideo(), disabled: loading },
    transcribe: { label: listening === null ? 'Transcribe' : 'Transcribing…', icon: listening === null ? <AudioLines size={15} /> : <LoaderCircle size={15} className="spin" />,
      run: () => void listenToVideo(), disabled: loading || listening !== null },
    split: { label: 'Split', icon: <Split size={15} />, run: () => showSplit(sourceHasNoAudio ? 'time' : 'find'), disabled: loading },
    tighten: { label: 'Tighten', icon: <WandSparkles size={15} />, run: () => tightenClips(clips), disabled: loading },
  }[nextStep]
}

/** Works out the suggested step and shows each step's hint once. Runs once, in the Clips screen. */
export function useClipGuidance(context: ClipGuidanceContext) {
  const { canTighten, publisher, transcript } = context
  const loading = useSession(state => state.loading)
  const sourceHasNoAudio = useSession(state => state.sourceHasNoAudio)
  const hasSource = useSession(selectHasSource)
  const clips = useClipDocument(state => state.clips)
  const sections = useClipDocument(state => state.sections)
  const busy = useExportState(selectBusy)
  const hasKeptEdit = useHasKeptEdit()
  const captionsRunning = useCaptionsRunning()
  const settingsOpen = useApp(state => state.settingsOpen)
  const [guidance, setGuidance] = useState(() => readEditorGuidance(localStorage))
  const seenHints = useRef(new Set(guidance.seenEditorHints))
  useEffect(() => { writeEditorGuidance(localStorage, guidance) }, [guidance])
  const rememberCommand = (id: string) => setGuidance(current => ({
    ...current,
    recentCommandIds: [id, ...current.recentCommandIds.filter(recent => recent !== id)].slice(0, RECENT_COMMAND_LIMIT),
  }))

  const nextStep = busy || publisher.busy ? 'export' : editorStep({
    hasSource,
    readyToSplit: sourceHasNoAudio || transcript.length > 0 || sections.length > 0 ||
      (momentCache.current.revision === sourceRequest.current && momentCache.current.batches.length > 0),
    canExportEdits: clips.length > 0 || hasKeptEdit,
    canTighten: canTighten && !captionsRunning,
  })
  // Before paint, so the top bar never shows the previous step's button.
  useLayoutEffect(() => { setNextStep(nextStep) }, [nextStep])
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
  return { guidance, rememberCommand, nextStep }
}
