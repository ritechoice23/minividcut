import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { buildSchedule, publishAtIso, resizeTimes, scheduleProblem, tomorrow } from './schedule'
import type { ScheduleSettings } from './schedule'
import {
  changeEdit, clipPublishStates, interruptedCount, nextUpload, PUBLISH_STORAGE_KEY, publishBusy, publishCounts, publishReducer, resolveClipText,
  restorableBatch, serializeBatch, unitsOfClip, uploadMetadata, withoutMissingFiles,
} from './publish'
import type { ClipEdit, Privacy, PublishBatch } from './publish'
import type { Destination, Preferences } from './preferences'
import { uploadFailure } from './youtube'
import { useYouTube } from './useYouTube'
import { accountAsChannel } from './tiktok'
import { useTikTok } from './useTikTok'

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
  const tiktok = useTikTok(active)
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
  /** Uploads left over from the last run of the app, waiting for the person to resume or discard them. */
  const [interrupted, setInterrupted] = useState<PublishBatch | null>(() => {
    try { return restorableBatch(localStorage.getItem(PUBLISH_STORAGE_KEY)) } catch { return null }
  })
  const uploading = useRef(false)
  const job = useRef<string | null>(null)
  // Temporary copies made only for uploading are deleted once they are no longer needed. A clip
  // uploaded while it was made learns its file at the end, so what is known is kept here, at once.
  const files = useRef(new Map<number, string>())
  const gone = useRef(new Set<number>())
  const staged = useRef(false)
  const settle = useCallback((index: number) => {
    const path = files.current.get(index)
    if (!staged.current || !path || !gone.current.has(index)) return
    files.current.delete(index)
    void invoke('youtube_discard_staged', { path }).catch(() => {})
  }, [])

  // Which service clips go to. A service this build has no credentials for cannot be chosen.
  const destination: Destination = preferences.publishTo === 'tiktok' && tiktok.configured ? 'tiktok'
    : preferences.publishTo === 'youtube' && !youtube.configured && tiktok.configured ? 'tiktok' : 'youtube'
  const destinations = { youtube: youtube.configured, tiktok: tiktok.configured }
  const tiktokChannels = useMemo(() => tiktok.accounts.map(accountAsChannel), [tiktok.accounts])
  const channels = destination === 'tiktok' ? tiktokChannels : youtube.channels
  // The saved channel may have been disconnected since, so fall back to the first one.
  const savedId = destination === 'tiktok' ? preferences.tiktokAccountId : preferences.youtubeChannelId
  const channelId = channels.some(channel => channel.id === savedId) ? savedId : channels[0]?.id ?? ''
  const privacy = preferences.youtubePrivacy
  // Without credentials in this build nothing can upload, whatever was ticked.
  const configured = destination === 'tiktok' ? tiktok.configured : youtube.configured
  const enabled = preferences.youtubeEnabled && configured
  const ready = enabled && Boolean(channelId)
  /** Clips are made only to be uploaded, and deleted afterwards. */
  const keepCopy = preferences.youtubeKeepCopy
  const publishOnly = ready && !keepCopy
  // TikTok has no scheduled posting, and clips there are made only for the draft inbox.
  const scheduling = ready && destination === 'youtube' && when === 'schedule'
  /** Clips are uploaded while they are still being encoded. TikTok needs the finished file. */
  const streams = publishOnly && destination === 'youtube'
  const settings: ScheduleSettings = {
    firstDate, perDay, shuffle, seed,
    times: resizeTimes(preferences.youtubeTimes, perDay === 'all' ? 1 : perDay),
  }

  const selectChannel = useCallback((id: string) => onPreferences(destination === 'tiktok'
    ? { ...preferences, tiktokAccountId: id } : { ...preferences, youtubeChannelId: id }), [destination, onPreferences, preferences])
  const selectDestination = useCallback((value: Destination) => onPreferences({ ...preferences, publishTo: value }), [onPreferences, preferences])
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

  // Keep the queue so it can be picked up again if the app is closed before it finishes.
  useEffect(() => {
    if (!batch) return
    try {
      const text = serializeBatch(batch)
      if (text) localStorage.setItem(PUBLISH_STORAGE_KEY, text)
      else localStorage.removeItem(PUBLISH_STORAGE_KEY)
    } catch { /* storage is unavailable: resuming after a restart will not be offered */ }
  }, [batch])

  // Only offer uploads whose clips are still on disk.
  const checkedFiles = useRef(false)
  useEffect(() => {
    if (!interrupted || checkedFiles.current) return
    checkedFiles.current = true
    void invoke<boolean[]>('youtube_files_exist', { paths: interrupted.units.map(unit => unit.path ?? '') }).then(exists => {
      const left = withoutMissingFiles(interrupted, exists)
      if (!left) { try { localStorage.removeItem(PUBLISH_STORAGE_KEY) } catch { /* ignore */ } }
      setInterrupted(left)
    }).catch(() => {})
  }, [interrupted])

  // Whenever something is ready and nothing is uploading, send the next file.
  useEffect(() => {
    const index = nextUpload(batch)
    if (!batch || index === null || uploading.current) return
    const { path, stream } = batch.units[index]
    if (!path && !stream) return
    if (path) files.current.set(index, path)
    uploading.current = true
    dispatch({ type: 'start', index })
    const jobId = crypto.randomUUID()
    job.current = jobId
    const progress = new Channel<{ sent: number; total: number }>()
    progress.onmessage = ({ sent, total }) => dispatch({ type: 'progress', index, fraction: total > 0 ? sent / total : 0 })
    // The flag clears before the state changes, so the render that follows can start the next file.
    const finish = () => { uploading.current = false; job.current = null }
    const request = batch.destination === 'tiktok'
      ? invoke<Published>('tiktok_upload', { accountId: batch.channelId, path: path ?? '', progress, jobId })
      : invoke<Published>('youtube_upload', {
        channelId: batch.channelId, path: path ?? '', metadata: uploadMetadata(batch, index), progress, jobId, stream: stream ?? null,
      })
    void request.then(
      result => {
        finish()
        dispatch({ type: 'finished', index, videoId: result.videoId, url: result.url })
        // YouTube has it, so a copy made only for uploading is no longer needed.
        gone.current.add(index)
        settle(index)
      },
      error => {
        finish()
        const failure = uploadFailure(error, batch.destination)
        dispatch({ type: 'failed', index, failure })
        // A canceled upload of a temporary copy: nothing will ever need the file again.
        if (failure.kind === 'canceled') { gone.current.add(index); settle(index) }
      },
    )
  }, [batch, settle])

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
    files.current.clear()
    gone.current.clear()
    staged.current = publishOnly
    dispatch({
      type: 'begin',
      plan: {
        destination, channelId, privacy, madeForKids, owners: plan.owners, clipIds: plan.clipIds, staged: publishOnly,
        clipTitles: text.map(item => item.title), clipDescriptions: text.map(item => item.description),
        clipPublishAt: plan.clipIds.map((_, index) => dates[index] ? publishAtIso(dates[index]) : null),
      },
    })
    return true
  }, [batch, destination, channelId, description, edits, madeForKids, privacy, ready, scheduling, publishOnly, firstDate, perDay, shuffle, seed, preferences.youtubeTimes])

  /** Carries on with the uploads left over from last time. */
  const resume = useCallback(() => {
    if (!interrupted) return
    files.current.clear()
    gone.current.clear()
    staged.current = interrupted.staged
    dispatch({ type: 'restore', batch: interrupted })
    setInterrupted(null)
  }, [interrupted])

  /** Gives up on them, and deletes any temporary copies made only for uploading. */
  const discardInterrupted = useCallback(() => {
    if (!interrupted) return
    if (interrupted.staged) {
      interrupted.units.forEach(unit => { if (unit.path) void invoke('youtube_discard_staged', { path: unit.path }).catch(() => {}) })
    }
    try { localStorage.removeItem(PUBLISH_STORAGE_KEY) } catch { /* ignore */ }
    setInterrupted(null)
  }, [interrupted])

  const saved = useCallback((index: number, path: string) => {
    files.current.set(index, path)
    dispatch({ type: 'saved', index, path })
    // The clip may have been published or canceled while it was still being made.
    settle(index)
  }, [settle])
  const streamReady = useCallback((index: number, id: string) => dispatch({ type: 'streamReady', index, id }), [])
  const exportEnded = useCallback(() => dispatch({ type: 'exportEnded' }), [])
  const reset = useCallback(() => { if (!publishBusy(batch)) dispatch({ type: 'reset' }) }, [batch])

  /** Stops the given files: the one uploading now, and any still waiting. */
  const stop = useCallback((indices?: number[]) => {
    if (!batch) return
    const which = indices ?? batch.units.map((_, index) => index)
    if (batch.staged) {
      // Temporary copies that were waiting are deleted now, or as soon as they exist if they are still being made.
      // The one uploading is deleted when it stops.
      which.filter(index => batch.units[index]?.state.status === 'waiting').forEach(index => {
        const unit = batch.units[index]
        if (unit.path) files.current.set(index, unit.path)
        gone.current.add(index)
        settle(index)
      })
    }
    dispatch({ type: 'cancel', indices })
    if (batch.active !== null && which.includes(batch.active) && job.current) void invoke(batch.destination === 'tiktok' ? 'tiktok_cancel_upload' : 'youtube_cancel_upload', { jobId: job.current }).catch(() => {})
  }, [batch, settle])
  const cancel = useCallback(() => stop(), [stop])
  /** Stops one clip's upload, leaving the others going. */
  const cancelClip = useCallback((clipId: number) => { if (batch) stop(unitsOfClip(batch, clipId)) }, [batch, stop])

  /** Tries a clip's failed or canceled files again. */
  const retry = useCallback((clipId: number) => {
    if (!batch) return
    const clip = batch.clipIds.indexOf(clipId)
    dispatch({ type: 'retry', indices: batch.owners.flatMap((owner, index) => owner === clip ? [index] : []) })
  }, [batch])

  const byClip = useMemo(() => clipPublishStates(batch), [batch])
  const counts = publishCounts(batch)
  const channel = (batch?.destination === 'tiktok' || (!batch && destination === 'tiktok') ? tiktokChannels : youtube.channels)
    .find(item => item.id === (batch?.channelId ?? channelId))

  return {
    youtube, tiktok, destination, destinations, channels, configured, streams, channelId, channel, privacy, enabled, ready, description, madeForKids, edits, batch, byClip, counts,
    busy: publishBusy(batch), keepCopy, publishOnly, when, settings,
    setEnabled, setKeepCopy, selectChannel, selectDestination, selectPrivacy, setDescription, setMadeForKids, editClip,
    setWhen, setFirstDate, changePerDay, changeTime, setShuffle, shuffleAgain: () => setSeed(current => current + 1), scheduleIssue,
    interrupted: interrupted ? { count: interruptedCount(interrupted), channel: (interrupted.destination === 'tiktok' ? tiktokChannels : youtube.channels).find(item => item.id === interrupted.channelId) } : null,
    resume, discardInterrupted,
    begin, saved, streamReady, exportEnded, reset, cancel, cancelClip, retry,
  }
}
