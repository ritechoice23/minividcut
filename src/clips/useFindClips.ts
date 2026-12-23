// Find Clips: the search for moments worth clipping, its progress and results, and turning
// picked results into clips.
import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { CaptionModel } from '../CaptionEditor'
import { DEFAULT_CAPTION_STYLE, type CaptionStyle, type CaptionTrack } from '../captions'
import { MAX_CLIPS, type Clip, type Range } from '../clip'
import type { VideoInfo } from '../clip-draft'
import { momentStatusText, type Moment, type MomentSearchStatus } from '../moments'
import type { AgentId, Preferences } from '../preferences'
import { message, setClips, setRange, setReviewIndex, setSelectedId } from './editor-shared'
import { momentKey, type FindTab } from './FindPanel'
import { searchMoments as runMomentSearch, type MomentCache, type MomentJob } from './moment-search'

export type FindClipsContext = {
  cancelSpeech: (owner: string) => void
  clips: Clip[]
  confirmSpeechDownload: (hasTranscript: boolean) => Promise<boolean>
  confirmTitleDownload: (automatic: boolean, hasTranscript?: boolean, searching?: boolean) => Promise<boolean>
  draftCaptions: Record<string, CaptionTrack | undefined>
  exportLock: RefObject<boolean>
  folderSearch: { request: string; limit: number; total: number; } | null
  importLock: RefObject<boolean>
  momentsOpen: boolean
  nextId: RefObject<number>
  playUntil: RefObject<number | null>
  preferences: Preferences
  recordEdit: (includeFrame?: boolean) => void
  refreshCaptionModel: () => Promise<CaptionModel>
  revealTimelineTime: (point: number) => void
  searchFolder: boolean
  sections: Range[]
  seek: (position: number, keepSequence?: boolean) => void
  setAgentIssue: Dispatch<SetStateAction<AgentId | null>>
  setEditStatus: Dispatch<SetStateAction<string>>
  setFolderSearch: Dispatch<SetStateAction<{ request: string; limit: number; total: number; } | null>>
  setMomentsOpen: Dispatch<SetStateAction<boolean>>
  setNotice: Dispatch<SetStateAction<string>>
  setTranscriptRevision: Dispatch<SetStateAction<number>>
  sharedCaptionStyle: RefObject<CaptionStyle | null>
  source: VideoInfo | null
  sourceRequest: RefObject<number>
  video: RefObject<HTMLVideoElement | null>
  withSpeech: <T>(owner: string, work: () => Promise<T>) => Promise<T>
}

export function useFindClips(context: FindClipsContext) {
  const {
    cancelSpeech, clips, confirmSpeechDownload, confirmTitleDownload, draftCaptions, exportLock, folderSearch,
    importLock, momentsOpen, nextId, playUntil, preferences, recordEdit, refreshCaptionModel, revealTimelineTime,
    searchFolder, sections, seek, setAgentIssue, setEditStatus, setFolderSearch, setMomentsOpen, setNotice,
    setTranscriptRevision, sharedCaptionStyle, source, sourceRequest, video, withSpeech,
  } = context
  const [momentPicks, setMomentPicks] = useState<Set<string>>(new Set())
  const [momentLength, setMomentLength] = useState(30)
  const [momentCount, setMomentCount] = useState(5)
  const [momentQuery, setMomentQuery] = useState('')
  const askInput = useRef<HTMLInputElement>(null)
  const [findTab, setFindTab] = useState<FindTab>('find')
  useEffect(() => { if (momentsOpen) askInput.current?.focus() }, [momentsOpen])
  const [moments, setMoments] = useState<Moment[]>([])
  const [momentStatus, setMomentStatus] = useState<MomentSearchStatus>('')
  const [momentRunning, setMomentRunning] = useState(false)
  const [momentProgress, setMomentProgress] = useState<number | null>(null)
  const [momentStopping, setMomentStopping] = useState(false)
  const momentJob = useRef<MomentJob | null>(null)
  const momentCache = useRef<MomentCache>({ revision: 0, batches: [], matches: new Map() })
  const playingMoment = useRef<Moment | null>(null)

  function stopMomentSearch() {
    const job = momentJob.current
    if (!job || job.canceled) return
    job.canceled = true
    setMomentStopping(true)
    setMomentStatus('Stopping clip search…')
    if (job.transcribing) cancelSpeech('moments')
    if (job.agent) void invoke('cancel_agent_job').catch(() => {})
    // Wake any step still waiting in line for the speech engine.
    job.stop()
  }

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
  return {
    momentPicks, setMomentPicks, momentLength, setMomentLength, momentCount, setMomentCount, momentQuery, askInput,
    findTab, setFindTab, moments, setMoments, setMomentStatus, momentRunning, momentProgress, momentStopping,
    momentCache, playingMoment, stopMomentSearch, clearMoments, requestSearch, previewMoment, momentMessage,
    addPickedMoments, pickedCount,
  }
}
