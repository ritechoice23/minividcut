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

type From<Hook extends (...args: never[]) => object, Keys extends keyof ReturnType<Hook>> = Pick<ReturnType<Hook>, Keys>

export type ClipActions =
  From<typeof useTimelineEditing, 'addClip' | 'addMarkAt' | 'centerOnSpeaker' | 'clearAllMarks' | 'editBoundary'
    | 'removeMarkId' | 'resetRange' | 'resetTimeline' | 'reviewSection' | 'setFramePosition' | 'splitAtPlayhead'
    | 'splitParts' | 'stepMarkFrom' | 'tightenClips' | 'trimSection' | 'updateClip'>
  & From<typeof useClipList, 'duplicateClip' | 'exportOnly' | 'openInEdits' | 'previewClip' | 'removeClip'>
  & From<typeof useClipsProject, 'chooseVideo' | 'goHome'>
  & From<typeof useClipExport, 'cancelExport' | 'openExport'>
  & From<typeof useClipPlayback, 'seekPlayback' | 'togglePlay'>
  & From<typeof useClipCaptions, 'applyCaptionStyle' | 'captionClip' | 'closeCaptions'>
  & From<typeof useClipTitles, 'titleClip' | 'toggleAutoTitles'>
  & From<typeof useClipDesign, 'addDesign'>
  & From<typeof useFindClips, 'addPickedMoments' | 'clearMoments' | 'previewMoment' | 'requestSearch'>
  & From<typeof useClipTranscript, 'listenToVideo'>
  & {
    askEdits: (ask: EditAsk, show?: boolean) => void
    showRecord: () => void
    chooseExportFolder: () => Promise<void>
    /** The keyboard shortcut shown for a command, if the user set one. */
    ck: (id: string) => string | undefined
    showSplit: (tab?: 'find' | 'time') => void
    togglePanel: (next: Exclude<Panel, null>) => void
  }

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
