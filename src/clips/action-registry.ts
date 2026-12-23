// The Clips editor's shared actions. Each hook that makes one registers it right after it runs,
// and anything else reaches it here. What `clipActions` hands out never changes, and calls the
// newest version when it runs, so a command or menu never holds an action from an earlier draw.
import type { EditAsk } from '../EditsView.tsx'
import type { Panel } from './editor-shared.tsx'
import type { useClipCaptions } from './useClipCaptions.ts'
import type { useClipDesign } from './useClipDesign.ts'
import type { useClipExport } from './useClipExport.ts'
import type { useClipList } from './useClipList.ts'
import type { useClipPlayback } from './useClipPlayback.ts'
import type { useClipsProject } from './useClipsProject.ts'
import type { useClipTitles } from './useClipTitles.ts'
import type { useClipTranscript } from './useClipTranscript.ts'
import type { useFindClips } from './useFindClips.ts'
import type { useTimelineEditing } from './useTimelineEditing.ts'
import type { useClipMusic } from './useClipMusic.ts'
import type { useClipMenus } from './useClipMenus.tsx'

type From<Hook extends (...args: never[]) => object, Keys extends keyof ReturnType<Hook>> = Pick<ReturnType<Hook>, Keys>

export type ClipActions =
  From<typeof useTimelineEditing, 'addClip' | 'addMarkAt' | 'centerOnSpeaker' | 'clearAllMarks'
    | 'editBoundary' | 'endPan' | 'finishTrackDrag' | 'moveClipEdgeDrag' | 'movePan' | 'moveTrackDrag'
    | 'removeMarkId' | 'renameMark' | 'resetRange' | 'resetTimeline' | 'reviewSection' | 'scrub'
    | 'seekFromRuler' | 'setFramePosition' | 'splitAtPlayhead' | 'splitParts' | 'startClipEdgeDrag'
    | 'startPan' | 'startPlayheadDrag' | 'startScrub' | 'startTrackDrag' | 'stepMarkFrom'
    | 'tightenClips' | 'trimSection' | 'updateClip'>
  & From<typeof useClipList, 'addCaptionsFor' | 'cancelHandoff' | 'clearAllClips' | 'duplicateClip'
    | 'exportKept' | 'exportOnly' | 'markReviewed' | 'openInEdits' | 'playAllClips' | 'previewClip'
    | 'removeClip' | 'reviewAt'>
  & From<typeof useClipsProject, 'chooseVideo' | 'deleteProject' | 'duplicateProject' | 'goHome'
    | 'importVideoLink' | 'loadVideo' | 'openFolderVideo' | 'openProject' | 'renameProject'
    | 'saveActiveProject' | 'saveLinkedVideo' | 'showFolderTranscript'>
  & From<typeof useClipExport, 'cancelClipExport' | 'cancelExport' | 'openExport' | 'startExport'>
  & From<typeof useClipPlayback, 'captionPlayhead' | 'captionSeek' | 'playMusicMix' | 'playSequence'
    | 'seekPlayback' | 'togglePlay'>
  & From<typeof useClipCaptions, 'applyCaptionStyle' | 'cancelCaptions' | 'captionClip' | 'closeCaptions'
    | 'generateCaptions' | 'importCaptionFile' | 'saveCaptionFile' | 'saveCaptions' | 'saveCaptionStyle'>
  & From<typeof useClipTitles, 'confirmSpeechDownload' | 'confirmTitleDownload' | 'titleClip'
    | 'toggleAutoTitles'>
  & From<typeof useClipDesign, 'addDesign' | 'changeDesign' | 'copyTextDesign' | 'importImageDesign'
    | 'jumpToDesign' | 'recordDesignTyping' | 'setSharedAddTarget' | 'shareDesign' | 'updateDesign'>
  & From<typeof useFindClips, 'addPickedMoments' | 'clearMoments' | 'previewMoment' | 'requestSearch'>
  & From<typeof useClipTranscript, 'applyTranscriptEdit' | 'listenToVideo' | 'listenToVideoStable'
    | 'previewTranscriptCut' | 'replaceTranscriptWords' | 'seekTimeline' | 'transcribeMedia'>
  & From<typeof useClipMusic, 'changeBookend' | 'changeMusic' | 'changeMusicMix' | 'importMusic'
    | 'refreshKainoTrack' | 'removeImportedMusic' | 'syncMusic'>
  & From<typeof useClipMenus, 'openContextMenu'>
  & {
    askEdits: (ask: EditAsk, show?: boolean) => void
    showRecord: () => void
    chooseExportFolder: () => Promise<void>
    /** The keyboard shortcut shown for a command, if the user set one. */
    ck: (id: string) => string | undefined
    showSplit: (tab?: 'find' | 'time') => void
    togglePanel: (next: Exclude<Panel, null>) => void
  }

// Only functions can be forwarded. A value or ref listed above fails to compile here.
type Callable = (...args: never[]) => unknown
type NotCallable = { [Key in keyof ClipActions]-?: ClipActions[Key] extends Callable ? never : Key }[keyof ClipActions]
const onlyFunctions: [NotCallable] extends [never] ? true : NotCallable = true
void onlyFunctions

const latest: Partial<ClipActions> = {}

/** Called by the screen right after the hook that makes these actions. */
export function registerClipActions(actions: Partial<ClipActions>) {
  Object.assign(latest, actions)
}

const forwarders = new Map<PropertyKey, (...args: unknown[]) => unknown>()

/** Stable functions that call the newest registered action. */
export const clipActions = new Proxy({} as ClipActions, {
  get(_, key) {
    let forward = forwarders.get(key)
    if (!forward) {
      forward = (...args: unknown[]) => {
        const action = latest[key as keyof ClipActions] as ((...args: unknown[]) => unknown) | undefined
        if (!action) throw new Error(`The clip action ${String(key)} is not ready yet.`)
        return action(...args)
      }
      forwarders.set(key, forward)
    }
    return forward
  },
})
