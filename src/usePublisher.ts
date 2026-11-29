import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { buildSchedule, publishAtIso, resizeTimes, scheduleProblem, tomorrow } from './schedule'
import type { ScheduleSettings } from './schedule'
import { changeEdit, clipPublishStates, nextUpload, publishBusy, publishCounts, publishReducer, resolveClipText, uploadMetadata } from './publish'
import type { ClipEdit, Privacy, PublishBatch } from './publish'
import type { Preferences } from './preferences'
import { uploadFailure } from './youtube'
import { useYouTube } from './useYouTube'

type Published = { videoId: string; url: string }

/**
 * Publishing exports to YouTube: which channel and privacy to use, and a queue
 * that uploads each clip, one at a time, as soon as its file is written. The
 * rules of the queue live in publish.ts; this connects them to the app.
 * `active` is true while the export window is open, so channels reload then.
 */
export function usePublisher({ active, preferences, onPreferences }: {
  active: boolean
  preferences: Preferences
  onPreferences: (preferences: Preferences) => void
}) {
  const youtube = useYouTube(active)
  const [description, setDescription] = useState('')
  const [madeForKids, setMadeForKids] = useState(false)
  /** Titles and descriptions the person wrote for single clips, by clip id. */
  const [edits, setEdits] = useState<Record<number, ClipEdit>>({})
  /** Publish straight away, or on a schedule. Not remembered: a date from last week would be wrong today. */
  const [when, setWhen] = useState<'now' | 'schedule'>('now')
  const [firstDate, setFirstDate] = useState(() => tomorrow(new Date()))
  const [perDay, setPerDay] = useState<number | 'all'>(1)
  const [shuffle, setShuffle] = useState(false)
  const [seed, setSeed] = useState(1)
  const [batch, dispatch] = useReducer(publishReducer, null as PublishBatch | null)
  const uploading = useRef(false)
  const job = useRef<string | null>(null)

  // The saved channel may have been disconnected since, so fall back to the first one.
  const channelId = youtube.channels.some(channel => channel.id === preferences.youtubeChannelId)
    ? preferences.youtubeChannelId : youtube.channels[0]?.id ?? ''
  const privacy = preferences.youtubePrivacy
  // Without Google credentials in this build nothing can upload, whatever was ticked.
  const enabled = preferences.youtubeEnabled && youtube.configured
  const ready = enabled && Boolean(channelId)
  /** Clips are made only to be uploaded, and deleted afterwards. */
  const keepCopy = preferences.youtubeKeepCopy
  const publishOnly = ready && !keepCopy
  const scheduling = ready && when === 'schedule'
  const settings: ScheduleSettings = {
    firstDate, perDay, shuffle, seed,
    times: resizeTimes(preferences.youtubeTimes, perDay === 'all' ? 1 : perDay),
  }

  const selectChannel = useCallback((id: string) => onPreferences({ ...preferences, youtubeChannelId: id }), [onPreferences, preferences])
  const selectPrivacy = useCallback((value: Privacy) => onPreferences({ ...preferences, youtubePrivacy: value }), [onPreferences, preferences])

  const setEnabled = useCallback((value: boolean) => onPreferences({ ...preferences, youtubeEnabled: value }), [onPreferences, preferences])
  const setKeepCopy = useCallback((value: boolean) => onPreferences({ ...preferences, youtubeKeepCopy: value }), [onPreferences, preferences])
  /** How many go public each day. Their times are resized to match and remembered. */
  const changePerDay = useCallback((value: number | 'all') => {
    setPerDay(value)
    onPreferences({ ...preferences, youtubeTimes: resizeTimes(preferences.youtubeTimes, value === 'all' ? 1 : value) })
  }, [onPreferences, preferences])
  const changeTime = useCallback((index: number, time: string) => {
    const times = resizeTimes(preferences.youtubeTimes, perDay === 'all' ? 1 : perDay)
    times[index] = time
    onPreferences({ ...preferences, youtubeTimes: times })
  }, [onPreferences, perDay, preferences])
  /** Why the schedule cannot be used for `count` clips, or null when it can. */
  const scheduleIssue = useCallback((count: number) =>
    when === 'schedule' ? scheduleProblem(buildSchedule(count, settings), settings, new Date()) : null,
  [when, firstDate, perDay, shuffle, seed, preferences.youtubeTimes])

  // Whenever something is ready and nothing is uploading, send the next file.
  useEffect(() => {
    const index = nextUpload(batch)
    if (!batch || index === null || uploading.current) return
    const path = batch.units[index].path
    if (!path) return
    uploading.current = true
    dispatch({ type: 'start', index })
    const jobId = crypto.randomUUID()
    job.current = jobId
    const progress = new Channel<{ sent: number; total: number }>()
    progress.onmessage = ({ sent, total }) => dispatch({ type: 'progress', index, fraction: total > 0 ? sent / total : 0 })
    // The flag clears before the state changes, so the render that follows can start the next file.
    const finish = () => { uploading.current = false; job.current = null }
    void invoke<Published>('youtube_upload', {
      channelId: batch.channelId, path, metadata: uploadMetadata(batch, index), progress, jobId,
    }).then(
      result => {
        finish()
        dispatch({ type: 'finished', index, videoId: result.videoId, url: result.url })
        // YouTube has it, so a copy made only for uploading is no longer needed.
        if (batch.staged) void invoke('youtube_discard_staged', { path }).catch(() => {})
      },
      error => { finish(); dispatch({ type: 'failed', index, failure: uploadFailure(error) }) },
    )
  }, [batch])

  const editClip = useCallback((clipId: number, change: ClipEdit) => setEdits(current => changeEdit(current, clipId, change)), [])

  /**
   * Starts a new batch for the files an export is about to make. `clipTitles` are
   * the default titles; anything the person changed for a clip wins over them.
   */
  const begin = useCallback((plan: { clipTitles: string[]; owners: number[]; clipIds: number[] }): boolean => {
    if (!ready || publishBusy(batch)) return false
    const text = plan.clipIds.map((id, index) => resolveClipText(plan.clipTitles[index] ?? '', description, edits[id]))
    const dates = scheduling ? buildSchedule(plan.clipIds.length, settings) : []
    if (scheduling && scheduleProblem(dates, settings, new Date())) return false
    dispatch({
      type: 'begin',
      plan: {
        channelId, privacy, madeForKids, owners: plan.owners, clipIds: plan.clipIds, staged: publishOnly,
        clipTitles: text.map(item => item.title), clipDescriptions: text.map(item => item.description),
        clipPublishAt: plan.clipIds.map((_, index) => dates[index] ? publishAtIso(dates[index]) : null),
      },
    })
    return true
  }, [batch, channelId, description, edits, madeForKids, privacy, ready, scheduling, publishOnly, firstDate, perDay, shuffle, seed, preferences.youtubeTimes])

  const saved = useCallback((index: number, path: string) => dispatch({ type: 'saved', index, path }), [])
  const exportEnded = useCallback(() => dispatch({ type: 'exportEnded' }), [])
  const reset = useCallback(() => { if (!publishBusy(batch)) dispatch({ type: 'reset' }) }, [batch])

  const cancel = useCallback(() => {
    dispatch({ type: 'cancel' })
    if (job.current) void invoke('youtube_cancel_upload', { jobId: job.current }).catch(() => {})
  }, [])

  /** Tries a clip's failed or canceled files again. */
  const retry = useCallback((clipId: number) => {
    if (!batch) return
    const clip = batch.clipIds.indexOf(clipId)
    dispatch({ type: 'retry', indices: batch.owners.flatMap((owner, index) => owner === clip ? [index] : []) })
  }, [batch])

  const byClip = useMemo(() => clipPublishStates(batch), [batch])
  const counts = publishCounts(batch)
  const channel = youtube.channels.find(item => item.id === (batch?.channelId ?? channelId))

  return {
    youtube, channelId, channel, privacy, enabled, ready, description, madeForKids, edits, batch, byClip, counts,
    busy: publishBusy(batch), keepCopy, publishOnly, when, settings,
    setEnabled, setKeepCopy, selectChannel, selectPrivacy, setDescription, setMadeForKids, editClip,
    setWhen, setFirstDate, changePerDay, changeTime, setShuffle, shuffleAgain: () => setSeed(current => current + 1), scheduleIssue,
    begin, saved, exportEnded, reset, cancel, retry,
  }
}
