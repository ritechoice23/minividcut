// Find Clips: the search for moments worth clipping, its progress and results, and turning
// picked results into clips.
import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { DEFAULT_CAPTION_STYLE } from '../captions'
import { MAX_CLIPS } from '../clip'
import { momentStatusText, type Moment } from '../moments'
import type { AgentId } from '../preferences'
import { message, setClips, setRange, setReviewIndex, setSelectedId } from './editor-shared'
import { momentKey } from './FindPanel'
import { searchMoments as runMomentSearch } from './moment-search'
import { importLock, nextId, playUntil, sourceRequest, useSession, videoElement } from './session-store'
import { momentCache, playingMoment, setTranscriptRevision } from './speech-store'
import { setEditStatus, setMomentsOpen, setNotice, useUi } from './ui-store'
import { exportLock } from './export-store'
import { useClipDocument } from './document-store'
import { useApp } from '../app-store'
import { recordEdit } from './edit-actions'
import { seek } from './playback-actions'
import { revealTimelineTime } from './timeline-actions'
import { withSpeech } from './speech-queue'
import { refreshCaptionModel, sharedCaptionStyle } from './caption-store'
import { registerClipActions } from './action-registry'
import {
  askInput, momentJob, setFindTab, setFolderSearch, setMomentCount, setMomentLength, setMomentPicks, setMomentProgress,
  setMomentQuery, setMomentRunning, setMoments, setMomentStatus, setMomentStopping, stopMomentSearch, useFind,
} from './find-store'

export type FindClipsContext = {
  confirmSpeechDownload: (hasTranscript: boolean) => Promise<boolean>
  confirmTitleDownload: (automatic: boolean, hasTranscript?: boolean, searching?: boolean) => Promise<boolean>
  searchFolder: boolean
  setAgentIssue: Dispatch<SetStateAction<AgentId | null>>
}

export function useFindClips(context: FindClipsContext) {
  const {
    confirmSpeechDownload, confirmTitleDownload, searchFolder, setAgentIssue,
  } = context
  const preferences = useApp(state => state.preferences)
  const clips = useClipDocument(state => state.clips)
  const sections = useClipDocument(state => state.sections)
  const draftCaptions = useClipDocument(state => state.draftCaptions)
  const momentsOpen = useUi(state => state.momentsOpen)
  const source = useSession(state => state.source)
  const video = videoElement
  const momentPicks = useFind(state => state.momentPicks)
  const momentLength = useFind(state => state.momentLength)
  const momentCount = useFind(state => state.momentCount)
  const momentQuery = useFind(state => state.momentQuery)
  const findTab = useFind(state => state.findTab)
  const moments = useFind(state => state.moments)
  const momentStatus = useFind(state => state.momentStatus)
  const momentRunning = useFind(state => state.momentRunning)
  const momentProgress = useFind(state => state.momentProgress)
  const momentStopping = useFind(state => state.momentStopping)
  const folderSearch = useFind(state => state.folderSearch)
  useEffect(() => { if (momentsOpen) askInput.current?.focus() }, [momentsOpen])

  const clearMoments = () => {
    if (momentRunning) return
    setMoments([])
    setMomentPicks(new Set())
    setMomentStatus('')
    setMomentProgress(null)
    playingMoment.current = null
    // Forget earlier AI choices so the next Find is a fresh pass. Transcripts
    // stay cached because listening to the video again is slow and unnecessary.
    if (momentCache.current.revision === sourceRequest.current) momentCache.current.matches.clear()
  }

  const searchMoments = (request: string, maximum: number, maxResults: number) => runMomentSearch({
    source, sourceRequest, importLock, momentJob, momentCache, preferences, clips, draftCaptions, sections, withSpeech,
    confirmSpeechDownload, confirmTitleDownload, refreshCaptionModel, setAgentIssue, setMomentQuery, setMomentStatus,
    setMomentRunning, setMomentProgress, setMomentStopping, setMoments, setMomentPicks, setTranscriptRevision,
  }, request, maximum, maxResults)

  // Find clips no longer waits for captions or titles: the speech engine
  // queue lets them all run side by side.
  const requestSearch = (request: string) => {
    if (searchFolder) {
      if (!folderSearch && !momentRunning) {
        setMomentQuery(request)
        setFolderSearch({ request, limit: momentLength, total: momentCount })
      }
      return
    }
    void searchMoments(request, momentLength, momentCount)
  }

  const previewMoment = (moment: Moment) => {
    const player = video.current
    playingMoment.current = moment
    setSelectedId(null)
    setReviewIndex(null)
    setRange(moment)
    revealTimelineTime(moment.start)
    seek(moment.start)
    playUntil.current = moment.end
    if (player) void player.play().catch(error => {
      if (error?.name !== 'AbortError') setNotice(message(error))
    })
  }

  const addMoment = (moment: Moment) => {
    if (exportLock.current || importLock.current || clips.length >= MAX_CLIPS) return
    const id = nextId.current++
    const style = sharedCaptionStyle.current ?? DEFAULT_CAPTION_STYLE
    recordEdit()
    setClips(items => items.length >= MAX_CLIPS || items.some(clip => clip.start === moment.start && clip.end === moment.end)
      ? items : [...items, { id, start: moment.start, end: moment.end, segments: [{ start: moment.start, end: moment.end }], captions: { style, cues: moment.cues } }])
  }
  const momentMessage = momentStatusText(momentStatus, moments.length)

  const addPickedMoments = () => {
    const picked = moments.filter(moment => momentPicks.has(momentKey(moment))
      && !clips.some(clip => clip.start === moment.start && clip.end === moment.end))
    for (const moment of picked) addMoment(moment)
    setMomentPicks(new Set())
    if (picked.length) {
      setEditStatus(`Added ${picked.length} ${picked.length === 1 ? 'clip' : 'clips'}.`)
      setMomentsOpen(false)
    }
  }
  const pickedCount = [...momentPicks].filter(key => !clips.some(clip => momentKey(clip) === key)).length
  registerClipActions({ addPickedMoments, clearMoments, previewMoment, requestSearch })
  return {
    momentPicks, setMomentPicks, momentLength, setMomentLength, momentCount, setMomentCount, momentQuery, askInput,
    findTab, setFindTab, moments, setMoments, setMomentStatus, momentRunning, momentProgress, momentStopping,
    stopMomentSearch, clearMoments, requestSearch, previewMoment, momentMessage,
    addPickedMoments, pickedCount,
  }
}
