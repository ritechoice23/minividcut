// Saves the open project as a recovery draft while it changes, and to its project file after a pause.
import { useEffect, useRef } from 'react'
import type { Draft } from '../clip-draft'
import { beforeClosing } from '../closing'
import { playbackClock } from '../editor-store'
import { sharedCaptionStyle } from './caption-store'
import { DRAFT_KEY, draftProject, saveProjectFile, touchProject } from './drafts'
import { activeProjectId, sourceRequest, useSession } from './session-store'
import { momentCache, useSpeech } from './speech-store'
import { setNotice } from './ui-store'
import { useClipDocument } from './document-store'
import { useApp } from '../app-store'

export type ClipsDraftContext = {

}

export function useClipsDraft(context: ClipsDraftContext) {
  const clips = useClipDocument(state => state.clips)
  const draftCaptions = useClipDocument(state => state.draftCaptions)
  const keptRanges = useClipDocument(state => state.keptRanges)
  const marks = useClipDocument(state => state.marks)
  const positions = useClipDocument(state => state.positions)
  const projectBookends = useClipDocument(state => state.projectBookends)
  const projectMusic = useClipDocument(state => state.projectMusic)
  const range = useClipDocument(state => state.range)
  const sections = useClipDocument(state => state.sections)
  const source = useSession(state => state.source)
  const draftDesign = useClipDocument(state => state.draftDesign)
  const sharedDesign = useClipDocument(state => state.sharedDesign)
  const reviewClipId = useClipDocument(state => state.reviewClipId)
  const draftFraming = useClipDocument(state => state.framing)
  const draftFormat = useApp(state => state.draftFormat)
  const draftQuality = useApp(state => state.draftQuality)
  const transcriptRevision = useSpeech(state => state.transcriptRevision)
  // Drafts can contain hundreds of thousands of caption characters. Serialize
  // them at most once per burst of edits instead of on every pointer move.
  const draftTimer = useRef<number | null>(null)
  const draftRef = useRef<Draft | null>(null)
  const diskTimer = useRef<number | null>(null)
  /** The project no longer fits in the working draft, so only its own file is up to date. */
  const outgrown = useRef(false)
  useEffect(() => {
    if (!source || !activeProjectId.current) return
    draftRef.current = {
      version: 2, projectId: activeProjectId.current, source, range, clips, sections, keptRanges, playhead: playbackClock.get(), format: draftFormat, quality: draftQuality,
      reviewClipId,
      framing: draftFraming, positions, captions: draftCaptions, captionStyle: sharedCaptionStyle.current,
      design: draftDesign,
      sharedDesign,
      ...(marks.length ? { marks } : {}),
      transcript: momentCache.current.revision === sourceRequest.current && momentCache.current.batches.length ? momentCache.current.batches : undefined,
      music: projectMusic,
      bookends: projectBookends,
    }
    if (draftTimer.current !== null) window.clearTimeout(draftTimer.current)
    draftTimer.current = window.setTimeout(() => {
      draftTimer.current = null
      const draft = draftRef.current
      if (!draft) return
      try {
        const playhead = playbackClock.get()
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, playhead }))
        draft.playhead = playhead
        outgrown.current = false
      } catch { outgrown.current = true }
      try { touchProject(draftProject(draft, draft.projectId!)) } catch { /* the list on Home catches up with a later edit */ }
      // The project's own file is written a little less often than the working draft.
      if (diskTimer.current !== null) window.clearTimeout(diskTimer.current)
      diskTimer.current = window.setTimeout(() => {
        diskTimer.current = null
        if (!draftRef.current) return
        void saveProjectFile({ ...draftRef.current, playhead: playbackClock.get() }).then(kept => {
          if (!outgrown.current) return
          // The working draft is now behind the project's file, and would replace it when the app next opens.
          if (kept) localStorage.removeItem(DRAFT_KEY)
          else setNotice('Draft recovery could not save your latest edits.')
        })
      }, 3000)
    }, 400)
  }, [source, range, clips, sections, keptRanges, draftFormat, draftQuality, draftFraming, positions, draftCaptions, draftDesign, sharedDesign, marks, projectMusic, projectBookends, transcriptRevision, reviewClipId])
  useEffect(() => {
    const flush = () => {
      const draft = draftRef.current
      const playhead = playbackClock.get()
      if (!draft || (draftTimer.current === null && draft.playhead === playhead)) return
      if (draftTimer.current !== null) window.clearTimeout(draftTimer.current)
      draftTimer.current = null
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, playhead }))
        draft.playhead = playhead
      } catch {
        // Too large for the working draft, so only the project's own file can keep it.
        outgrown.current = true
      }
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', onVisibility)
    const checkpoint = window.setInterval(flush, 5000)
    const settled = beforeClosing(() => {
      flush()
      return !outgrown.current || !draftRef.current || saveProjectFile({ ...draftRef.current, playhead: playbackClock.get() })
    })
    return () => {
      settled()
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearInterval(checkpoint)
      flush()
    }
  }, [])
  return { draftRef, diskTimer }
}
