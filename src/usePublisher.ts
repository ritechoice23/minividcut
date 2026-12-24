import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import { buildSchedule, publishAtIso, resizeTimes, scheduleProblem, tomorrow } from './schedule'
import type { ScheduleSettings } from './schedule'
import {
  changeEdit, clipPublishStates, eligibleTargets, interruptedCount, nextUploads, overdueUnits, postCaption, PUBLISH_STORAGE_KEY, publishBusy, publishCounts, publishCountsFor, publishReducer, resolveClipText,
  restorableBatch, targetKey, serializeBatch, unitsOfClip, unsentCount, uploadMetadata, withoutMissingFiles,
} from './publish'
import { resumesAlone } from './publish-retry'
import { useUploadRetry } from './useUploadRetry'
import type { ClipEdit, Privacy, PublishBatch, PublishTarget } from './publish'
import type { Destination, Preferences } from './preferences'
import { uploadFailure } from './youtube'
import { addUpload, findDuplicates, readHistory, UPLOAD_HISTORY_KEY } from './duplicates'
import type { ChannelUploads, Footage, PlannedClip, UploadRecord } from './duplicates'
import { useYouTube } from './useYouTube'
import { useTikTok } from './useTikTok'
import { useMeta } from './useMeta'

type Published = { videoId: string; url: string }

/** A connected YouTube channel, TikTok account, Facebook Page or Instagram account clips can be sent to. */
export type PublishAccount = {
  key: string
  destination: Destination
  id: string
  title: string
  handle: string | null
  avatar: string | null
}

/**
 * Publishing exports to YouTube channels, TikTok accounts, Facebook Pages and Instagram accounts: which of them to
 * use, and a queue that uploads each clip to each, several at a time, as soon as its
 * file is written. Titles, descriptions and the schedule are chosen once and used
 * wherever the service supports them. The
 * rules of the queue live in publish.ts; this connects them to the app.
 * `active` is true while the export window is open, so channels reload then.
 */
export function usePublisher({ active, project, preferences, onPreferences }: {
  active: boolean
  /** The project open in Clips. */
  project: string | null
  preferences: Preferences
  onPreferences: (preferences: Preferences) => void
}) {
  const youtube = useYouTube(active)
  const tiktok = useTikTok(active)
  const meta = useMeta(active)
  const [description, setDescription] = useState('')
  const [madeForKids, setMadeForKids] = useState(false)
  /** Titles and descriptions the person wrote for single clips, by clip id. */
  const [edits, setEdits] = useState<Record<number, ClipEdit>>({})
  useEffect(() => setEdits({}), [project])
  /** Publish straight away, or on a schedule. Not remembered: a date from last week would be wrong today. */
  const [when, setWhen] = useState<'now' | 'schedule'>('now')
  const [firstDate, setFirstDate] = useState(() => tomorrow(new Date()))
  const [perDay, setPerDay] = useState<number | 'all'>(1)
  const [shuffle, setShuffle] = useState(false)
  const [seed, setSeed] = useState(1)
  const [batch, dispatch] = useReducer(publishReducer, null as PublishBatch | null)
  /** Uploads left over from the last run of the app. They go on by themselves, except when one needs a new publish time. */
  const [leftOver] = useState<PublishBatch | null>(() => {
    try { return restorableBatch(localStorage.getItem(PUBLISH_STORAGE_KEY)) } catch { return null }
  })
  const [interrupted, setInterrupted] = useState<PublishBatch | null>(null)
  /** What to say about them when the app opens. */
  const [leftOverNotice, setLeftOverNotice] = useState('')
  useUploadRetry(batch, dispatch)
  /** The uploads in flight, by position in the queue, with the id each can be canceled by. */
  const running = useRef(new Map<number, string>())
  // Temporary copies made only for uploading are deleted once every upload of that file is over.
  // A clip uploaded while it was made learns its file at the end, so what is known is kept here, at once.
  const files = useRef(new Map<number, string>())
  /** Uploads (by position in the queue) that no longer need their file. */
  const gone = useRef(new Set<number>())
  /** Which exported file each upload sends. */
  const layout = useRef<number[]>([])
  const staged = useRef(false)
  /** What this PC has uploaded before, so the same clip is not uploaded twice. */
  const [history, setHistory] = useState<UploadRecord[]>(() => {
    try { return readHistory(localStorage.getItem(UPLOAD_HISTORY_KEY)) } catch { return [] }
  })
  const sent = useRef(history)
  sent.current = history
  const remember = useCallback((record: UploadRecord) => setHistory(current => {
    const next = addUpload(current, record)
    try { localStorage.setItem(UPLOAD_HISTORY_KEY, JSON.stringify(next)) } catch { /* storage is unavailable: only YouTube will be checked next time */ }
    return next
  }), [])
  const settle = useCallback((file: number) => {
    const path = files.current.get(file)
    const mine = layout.current.flatMap((owner, index) => owner === file ? [index] : [])
    if (!staged.current || !path || !mine.length || !mine.every(index => gone.current.has(index))) return
    files.current.delete(file)
    void invoke('youtube_discard_staged', { path }).catch(() => {})
  }, [])

  // Every account clips can go to. A service this build has no credentials for has none.
  const accounts = useMemo<PublishAccount[]>(() => [
    ...youtube.channels.map(channel => ({ key: `youtube:${channel.id}`, destination: 'youtube' as const, id: channel.id, title: channel.title, handle: channel.handle, avatar: channel.avatar })),
    ...tiktok.accounts.map(account => ({ key: `tiktok:${account.id}`, destination: 'tiktok' as const, id: account.id, title: account.name, handle: null, avatar: account.avatar })),
    ...meta.accounts.map(account => ({ key: `${account.kind}:${account.id}`, destination: account.kind, id: account.id, title: account.name, handle: account.handle, avatar: account.avatar })),
  ], [youtube.channels, tiktok.accounts, meta.accounts])
  // Accounts disconnected since last time are dropped. With nothing left chosen, the first one is used.
  const chosen = preferences.publishTargets.filter(key => accounts.some(account => account.key === key))
  const savedKeys = chosen.length ? chosen : accounts[0] ? [accounts[0].key] : []
  const selected = eligibleTargets(savedKeys.flatMap(key => accounts.filter(account => account.key === key)), when === 'schedule')
  const selectedKeys = selected.map(account => account.key)
  const targets: PublishTarget[] = selected.map(account => ({ destination: account.destination, channelId: account.id }))
  const hasYouTube = targets.some(target => target.destination === 'youtube')
  const hasTikTok = targets.some(target => target.destination === 'tiktok')
  /** Which services the chosen accounts belong to, for wording. */
  const destinations = [...new Set(targets.map(target => target.destination))]
  const privacy = preferences.youtubePrivacy
  // Without credentials in this build nothing can upload, whatever was ticked.
  const configured = youtube.configured || tiktok.configured || meta.configured
  const enabled = preferences.youtubeEnabled && configured
  const ready = enabled && targets.length > 0 && (when === 'now' || hasYouTube)
  /** Clips are made only to be uploaded, and deleted afterwards. */
  const keepCopy = preferences.youtubeKeepCopy
  const publishOnly = ready && !keepCopy
  const scheduling = ready && when === 'schedule'
  /** Clips are uploaded while they are still being encoded: only when they go to a single YouTube channel. */
  const streams = publishOnly && targets.length === 1 && hasYouTube
  const settings: ScheduleSettings = {
    firstDate, perDay, shuffle, seed,
    times: resizeTimes(preferences.youtubeTimes, perDay === 'all' ? 1 : perDay),
  }

  /**
   * When the chosen YouTube channels already have videos waiting to go public, so the
   * schedule can warn about a time that is taken. Read again each time scheduling is
   * opened. If YouTube can't be asked, no warning shows and publishing is unaffected.
   */
  const [taken, setTaken] = useState<string[]>([])
  const youtubeIds = selected.filter(account => account.destination === 'youtube').map(account => account.id).join(',')
  useEffect(() => {
    if (when !== 'schedule' || !youtubeIds) { setTaken([]); return }
    let current = true
    void Promise.all(youtubeIds.split(',').map(channelId => invoke<string[]>('youtube_scheduled', { channelId }).catch(() => [] as string[])))
      .then(lists => { if (current) setTaken(lists.flat()) })
    return () => { current = false }
  }, [when, youtubeIds])

  /**
   * The videos already on the chosen YouTube channels, read each time the export window
   * is opened with publishing on. A channel that can't be read is left out, and only the
   * history above is checked for it.
   */
  const [listing, setListing] = useState<{ key: string; channels: Map<string, ChannelUploads>; failed: boolean }>({ key: '', channels: new Map(), failed: false })
  const listingKey = active && enabled ? youtubeIds : ''
  useEffect(() => {
    if (!listingKey) { setListing({ key: '', channels: new Map(), failed: false }); return }
    let current = true
    const ids = listingKey.split(',')
    void Promise.all(ids.map(channelId => invoke<ChannelUploads>('youtube_uploads', { channelId }).then(found => [channelId, found] as const, () => null)))
      .then(results => {
        if (!current) return
        const read = results.filter(item => item !== null)
        setListing({ key: listingKey, channels: new Map(read), failed: read.length < ids.length })
      })
    return () => { current = false }
  }, [listingKey])

  /** For each clip, the videos already on the chosen accounts that look like it. */
  const duplicatesOf = (clips: readonly PlannedClip[]) => enabled
    ? findDuplicates({ clips, targets, history, uploads: listing.key === listingKey ? listing.channels : new Map(), now: Date.now() })
    : new Map<number, never[]>()

  /** Adds or removes an account. At least one always stays chosen. */
  const toggleTarget = useCallback((key: string) => {
    const next = savedKeys.includes(key) ? savedKeys.filter(item => item !== key) : [...savedKeys, key]
    if (next.length) onPreferences({ ...preferences, publishTargets: next })
  }, [onPreferences, preferences, savedKeys.join(',')])
  const selectPrivacy = useCallback((value: Privacy) => onPreferences({ ...preferences, youtubePrivacy: value }), [onPreferences, preferences])

  // Every time the export window opens, publishing starts off, private and with a copy kept,
  // unless uploads from an earlier export are still running.
  const wasActive = useRef(false)
  useEffect(() => {
    const opened = active && !wasActive.current
    wasActive.current = active
    if (!opened || running.current.size > 0) return
    const { youtubeEnabled, youtubePrivacy, youtubeKeepCopy } = preferences
    if (youtubeEnabled || youtubePrivacy !== 'private' || !youtubeKeepCopy) {
      onPreferences({ ...preferences, youtubeEnabled: false, youtubePrivacy: 'private', youtubeKeepCopy: true })
    }
  }, [active, preferences, onPreferences])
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
    when === 'schedule' && !hasYouTube ? 'Select a YouTube channel to schedule.' : when === 'schedule' ? scheduleProblem(buildSchedule(count, settings), settings, new Date()) : null,
  [when, hasYouTube, firstDate, perDay, shuffle, seed, preferences.youtubeTimes])

  // Keep the queue so it can be picked up again if the app is closed before it finishes.
  useEffect(() => {
    if (!batch) return
    try {
      const text = serializeBatch(batch)
      if (text) localStorage.setItem(PUBLISH_STORAGE_KEY, text)
      else localStorage.removeItem(PUBLISH_STORAGE_KEY)
    } catch { /* storage is unavailable: resuming after a restart will not be offered */ }
  }, [batch])

  /** Puts a queue from last time to work. */
  const carryOn = useCallback((queue: PublishBatch) => {
    files.current.clear()
    gone.current.clear()
    layout.current = queue.units.map(unit => unit.file)
    staged.current = queue.staged
    dispatch({ type: 'restore', batch: queue })
    dispatch({ type: 'postpone', indices: queue.units.map((_, index) => index), now: Date.now() })
    setInterrupted(null)
  }, [])

  // Uploads whose clips are still on disk go on where they were. Nothing is sent twice: the app
  // asks each service about a file it has sent before.
  const pickedUp = useRef(false)
  useEffect(() => {
    if (!leftOver || pickedUp.current) return
    pickedUp.current = true
    void invoke<boolean[]>('youtube_files_exist', { paths: leftOver.units.map(unit => unit.path ?? '') }).then(exists => {
      const left = withoutMissingFiles(leftOver, exists)
      if (!left) {
        try { localStorage.removeItem(PUBLISH_STORAGE_KEY) } catch { /* ignore */ }
        return
      }
      const count = interruptedCount(left)
      const uploads = `${count} upload${count === 1 ? '' : 's'} from last time`
      if (resumesAlone(left, Date.now())) {
        carryOn(left)
        setLeftOverNotice(`Going on with ${uploads}. Open Export to follow or cancel.`)
      } else {
        setInterrupted(left)
        setLeftOverNotice(`${uploads} missed ${count === 1 ? 'its' : 'a'} publish time. Open Export to choose a new one.`)
      }
    }).catch(() => setInterrupted(leftOver))
  }, [leftOver, carryOn])

  // Whenever a file is ready, every account that is free picks it up. Accounts do not wait for each other.
  useEffect(() => {
    if (!batch) return
    for (const index of nextUploads(batch)) {
      if (running.current.has(index)) continue
      const unit = batch.units[index]
      const { path, stream } = unit
      if (!path && !stream) continue
      if (path) files.current.set(unit.file, path)
      const jobId = crypto.randomUUID()
      // Noted before anything else changes, so a render in between cannot start the same upload twice.
      running.current.set(index, jobId)
      dispatch({ type: 'start', index })
      const progress = new Channel<{ sent: number; total: number }>()
      progress.onmessage = ({ sent, total }) => dispatch({ type: 'progress', index, fraction: total > 0 ? sent / total : 0 })
      const request = unit.destination === 'tiktok'
        ? invoke<Published>('tiktok_upload', { accountId: unit.channelId, path: path ?? '', progress, jobId })
        : unit.destination === 'facebook' || unit.destination === 'instagram'
          ? invoke<Published>('meta_upload', {
            accountId: unit.channelId, path: path ?? '', title: unit.title, caption: postCaption(unit.title, unit.description),
            publishAt: unit.publishAt ? Math.floor(Date.parse(unit.publishAt) / 1000) : null, progress, jobId,
          })
          : invoke<Published>('youtube_upload', {
            channelId: unit.channelId, path: path ?? '', metadata: uploadMetadata(batch, index), progress, jobId, stream: stream ?? null,
            known: sent.current.flatMap(item => item.destination === 'youtube' && item.channelId === unit.channelId ? [item.videoId] : []),
          })
      void request.then(
        result => {
          running.current.delete(index)
          dispatch({ type: 'finished', index, videoId: result.videoId, url: result.url })
          remember({
            destination: unit.destination, channelId: unit.channelId, videoId: result.videoId, url: result.url,
            title: unit.title, at: new Date().toISOString(), ...(unit.footage ? { footage: unit.footage } : {}),
          })
          // The service has it, so a copy made only for uploading is no longer needed once every account has it.
          gone.current.add(index)
          settle(unit.file)
        },
        error => {
          running.current.delete(index)
          const failure = uploadFailure(error, unit.destination)
          dispatch({ type: 'failed', index, failure })
          // A canceled upload of a temporary copy: nothing will ever need the file again.
          if (failure.kind === 'canceled') { gone.current.add(index); settle(unit.file) }
        },
      )
    }
  }, [batch, settle, remember])

  const editClip = useCallback((clipId: number, change: ClipEdit) => setEdits(current => changeEdit(current, clipId, change)), [])

  /**
   * Starts a new batch for the files an export is about to make. `clipTitles` are
   * the default titles; anything the person changed for a clip wins over them.
   */
  const begin = useCallback((plan: { clipFootage?: (Footage | null)[]; clipTitles: string[]; clipSuggestions?: string[]; owners: number[]; clipIds: number[]; episodeUrl?: string; episodeProjectId?: string }): boolean => {
    if (!ready || publishBusy(batch)) return false
    const text = plan.clipIds.map((id, index) => resolveClipText(plan.clipTitles[index] ?? '', description, edits[id], plan.clipSuggestions?.[index] ?? ''))
    const dates = scheduling ? buildSchedule(plan.clipIds.length, settings) : []
    if (scheduling && scheduleProblem(dates, settings, new Date())) return false
    files.current.clear()
    gone.current.clear()
    // Uploads are queued file by file, one per chosen account.
    layout.current = plan.owners.flatMap((_, file) => targets.map(() => file))
    staged.current = publishOnly
    dispatch({
      type: 'begin',
      plan: {
        targets, privacy, madeForKids, owners: plan.owners, clipIds: plan.clipIds, staged: publishOnly,
        project: project ?? undefined,
        episodeUrl: plan.episodeUrl,
        episodeProjectId: plan.episodeProjectId,
        clipTitles: text.map(item => item.title), clipDescriptions: text.map(item => item.description),
        clipPublishAt: plan.clipIds.map((_, index) => dates[index] ? publishAtIso(dates[index]) : null),
        clipFootage: plan.clipFootage,
      },
    })
    return true
  }, [batch, project, selectedKeys.join(','), description, edits, madeForKids, privacy, ready, scheduling, publishOnly, firstDate, perDay, shuffle, seed, preferences.youtubeTimes])

  /** Asks before moving videos whose publish time went by. False when the person would rather leave them. */
  const agreeToPostpone = useCallback(async (from: PublishBatch, indices: number[]) => {
    const late = overdueUnits(from, indices, Date.now()).length
    return !late || confirm(`The publish time of ${late === 1 ? 'a video' : `${late} videos`} has passed. Move the schedule to the next free day, at the same time of day?`,
      { title: 'Move the schedule?', okLabel: 'Move and upload', cancelLabel: 'Not now' })
  }, [])

  /** Carries on with the uploads left over from last time. */
  const resume = useCallback(async () => {
    if (!interrupted) return
    const all = interrupted.units.map((_, index) => index)
    if (!await agreeToPostpone(interrupted, all)) return
    carryOn(interrupted)
  }, [interrupted, agreeToPostpone, carryOn])

  /** Gives up on them, and deletes any temporary copies made only for uploading. */
  const discardInterrupted = useCallback(() => {
    if (!interrupted) return
    if (interrupted.staged) {
      new Set(interrupted.units.flatMap(unit => unit.path ? [unit.path] : [])).forEach(path => void invoke('youtube_discard_staged', { path }).catch(() => {}))
    }
    try { localStorage.removeItem(PUBLISH_STORAGE_KEY) } catch { /* ignore */ }
    setInterrupted(null)
  }, [interrupted])

  /** `index` is the exported file. */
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
        if (unit.path) files.current.set(unit.file, unit.path)
        gone.current.add(index)
        settle(unit.file)
      })
    }
    dispatch({ type: 'cancel', indices })
    // Every upload being stopped is told so, whichever account it is going to.
    for (const index of batch.active.filter(item => which.includes(item))) {
      const jobId = running.current.get(index)
      const destination = batch.units[index]?.destination
      const command = destination === 'tiktok' ? 'tiktok_cancel_upload' : destination === 'facebook' || destination === 'instagram' ? 'meta_cancel_upload' : 'youtube_cancel_upload'
      if (jobId) void invoke(command, { jobId }).catch(() => {})
    }
  }, [batch, settle])
  const cancel = useCallback(() => stop(), [stop])
  /** Stops one clip's upload, leaving the others going. */
  const cancelClip = useCallback((clipId: number) => { if (batch) stop(unitsOfClip(batch, clipId)) }, [batch, stop])

  const again = useCallback(async (indices: number[]) => {
    if (!batch || !await agreeToPostpone(batch, indices)) return
    dispatch({ type: 'postpone', indices, now: Date.now() })
    dispatch({ type: 'retry', indices })
  }, [batch, agreeToPostpone])
  /** Tries a clip's failed or canceled files again. */
  const retry = useCallback((clipId: number) => { if (batch) void again(unitsOfClip(batch, clipId)) }, [batch, again])

  /** Tries every failed or canceled upload again, for all clips and accounts at once. */
  const retryAll = useCallback(() => { if (batch) void again(batch.units.map((_, index) => index)) }, [batch, again])

  /** Uploads a new export would replace. */
  const unsent = unsentCount(batch) + unsentCount(interrupted)
  /** Gives up on them, and deletes temporary copies made only for uploading. */
  const dropUnsent = useCallback(() => {
    discardInterrupted()
    if (batch?.staged) new Set(batch.units.flatMap(unit => unit.path && unit.state.status !== 'published' ? [unit.path] : [])).forEach(path => void invoke('youtube_discard_staged', { path }).catch(() => {}))
  }, [batch, discardInterrupted])

  const byClip = useMemo(() => clipPublishStates(batch?.project && batch.project !== project ? null : batch), [batch, project])
  const counts = publishCounts(batch)
  /** How each account's uploads are going, when the batch goes to several. */
  const targetCounts = (batch?.targets ?? []).map(target => ({ key: targetKey(target), counts: publishCountsFor(batch, target) }))
  const accountsOf = (list: readonly PublishTarget[] | undefined) => (list ?? []).flatMap(target => accounts.filter(account => account.key === targetKey(target)))
  /** The accounts the current batch goes to, which may differ from the ones picked for the next export. */
  const batchAccounts = accountsOf(batch?.targets ?? targets)

  return {
    youtube, tiktok, meta, accounts, selectedKeys, hasYouTube, hasTikTok, destinations, configured, streams, batchAccounts, privacy, enabled, ready, description, madeForKids, edits, batch, byClip, counts, targetCounts,
    busy: publishBusy(batch), keepCopy, publishOnly, when, settings, taken,
    duplicatesOf, checkingDuplicates: listing.key !== listingKey, duplicateCheckFailed: listing.failed,
    setEnabled, setKeepCopy, toggleTarget, selectPrivacy, setDescription, setMadeForKids, editClip,
    setWhen, setFirstDate, changePerDay, changeTime, setShuffle, shuffleAgain: () => setSeed(current => current + 1), scheduleIssue,
    interrupted: interrupted ? { count: interruptedCount(interrupted), accounts: accountsOf(interrupted.targets) } : null,
    leftOverNotice, resume, discardInterrupted, unsent, dropUnsent,
    begin, saved, streamReady, exportEnded, reset, cancel, cancelClip, retry, retryAll,
  }
}
