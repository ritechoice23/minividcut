// Sends exported clips to YouTube, TikTok, Facebook and Instagram accounts, a few uploads at a time per account, while later clips are
// still encoding. This file is the pure part: the state of every upload and how
// it changes. The hook in usePublisher.ts does the talking to the app.
//
// An upload "unit" is one exported file going to one account. A clip made of several
// separate pieces exports as several files, and each becomes its own video. Choosing
// several accounts sends every file to each of them, with the same title, description
// and schedule wherever the service supports them.

import type { Destination, Privacy } from './preferences'
import type { UploadFailure } from './youtube'
import { readFootage } from './duplicates.ts'
import type { Footage } from './duplicates'

export type { Destination, Privacy }

// Listed here, in display order, rather than imported from preferences.ts, which this file only takes types from.
const SERVICES: readonly Destination[] = ['youtube', 'tiktok', 'facebook', 'instagram']

export const DESTINATION_NAME: Record<Destination, string> = { youtube: 'YouTube', tiktok: 'TikTok', facebook: 'Facebook', instagram: 'Instagram' }

/** "YouTube", "YouTube and TikTok", "YouTube, TikTok and Instagram": the services in the order they are always listed. */
export function serviceNames(destinations: readonly Destination[]): string {
  const names = SERVICES.filter(destination => destinations.includes(destination)).map(destination => DESTINATION_NAME[destination])
  return names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** Where a published clip is, for the line under it. TikTok clips wait in the drafts; the others are live. */
export function arrivedText(destination: Destination): string {
  return destination === 'tiktok' ? 'in TikTok drafts' : `on ${DESTINATION_NAME[destination]}`
}

/** Instagram stops captions at 2,200 characters. */
const CAPTION_LIMIT = 2200

/**
 * The caption Facebook and Instagram show under a Reel: the title, then the description.
 * A Reel is mostly its caption, so the title leads it.
 */
export function postCaption(title: string, description: string): string {
  return Array.from([title.trim(), description.trim()].filter(Boolean).join('\n\n')).slice(0, CAPTION_LIMIT).join('').trim()
}

/** The saved form of an account: "<destination>:<account id>", e.g. "youtube:<channel id>". */
export const targetKey = (target: { destination: Destination; channelId: string }) => `${target.destination}:${target.channelId}`

export const PRIVACY_OPTIONS: { value: Privacy; label: string; detail: string }[] = [
  { value: 'private', label: 'Private', detail: 'Only you can watch it, until you change it in YouTube Studio.' },
  { value: 'unlisted', label: 'Unlisted', detail: 'Anyone with the link can watch it.' },
  { value: 'public', label: 'Public', detail: 'Anyone can find and watch it.' },
]

/** Why a failed upload is worth sending again without being asked. */
export type RetryLater = 'connection' | 'limit'

export type PublishState =
  | { status: 'waiting' }
  | { status: 'uploading'; fraction: number }
  | { status: 'published'; videoId: string; url: string }
  | { status: 'failed'; error: string; reconnect: boolean; later?: RetryLater }
  | { status: 'canceled' }
  /** The file was never made (the export failed or was canceled), so nothing was uploaded. */
  | { status: 'skipped' }

/** One place clips go: a YouTube channel, a TikTok account, a Facebook Page or an Instagram account. */
export type PublishTarget = { destination: Destination; channelId: string }

export type PublishUnit = {
  title: string; description: string
  /** When it goes public, as UTC, or null to publish as soon as it is uploaded. Only YouTube takes a schedule. */
  publishAt: string | null
  /** Which exported file this sends. Uploads to different accounts share one file. */
  file: number
  destination: Destination
  /** The YouTube channel, TikTok account, Facebook Page or Instagram account this goes to. */
  channelId: string
  path?: string; state: PublishState
  /** Set while the clip is still being made and can already be uploaded as it is written. */
  stream?: string
  /** Which part of which video this is, remembered once uploaded so it is not uploaded twice. */
  footage?: Footage
}

export type PublishBatch = {
  episodeUrl?: string
  episodeProjectId?: string
  /** The project the clips belong to. Clip numbers start again in every project. */
  project?: string
  /** Every account the files go to. */
  targets: PublishTarget[]
  privacy: Privacy
  madeForKids: boolean
  units: PublishUnit[]
  /** The uploads going right now. Different accounts upload at the same time, and one account sends a few of its files side by side. */
  active: number[]
  exportDone: boolean
  /** The files are temporary copies made only to be uploaded, and are deleted once YouTube has them. */
  staged: boolean
  /** Set when an allowance ran out: nothing more is sent there until the person retries. See `pauseKey` for what each hold covers. */
  pauses: Record<string, string>
  /** Which clip (index into clipIds) each unit belongs to. */
  owners: number[]
  clipIds: number[]
}

export type PublishPlan = {
  episodeUrl?: string
  episodeProjectId?: string
  project?: string
  targets: PublishTarget[]
  privacy: Privacy
  madeForKids: boolean
  /** One title per clip, already including any the user changed. */
  clipTitles: string[]
  /** One description per clip: its own, or the one shared by all. */
  clipDescriptions: string[]
  /** When each clip goes public on YouTube (UTC), or null for as soon as it is uploaded. */
  clipPublishAt: (string | null)[]
  /** Where each clip was cut from. */
  clipFootage?: (Footage | null)[]
  staged: boolean
  /** Which clip each exported file belongs to, in export order (one entry per file, not per account). */
  owners: number[]
  clipIds: number[]
}

export type PublishAction =
  | { type: 'begin'; plan: PublishPlan }
  /** `index` is the exported file; every upload of that file gets the path. */
  | { type: 'saved'; index: number; path: string }
  /** The file started being written in a form that can be uploaded as it goes. */
  | { type: 'streamReady'; index: number; id: string }
  | { type: 'exportEnded' }
  /** The publish times of these uploads went by before they were sent. */
  | { type: 'postpone'; indices: number[]; now: number }
  | { type: 'start'; index: number }
  | { type: 'progress'; index: number; fraction: number }
  | { type: 'finished'; index: number; videoId: string; url: string }
  | { type: 'failed'; index: number; failure: UploadFailure }
  /** Without `indices`, everything not yet uploaded; otherwise only those files. */
  | { type: 'cancel'; indices?: number[] }
  | { type: 'retry'; indices: number[] }
  /** Puts back an upload queue that was interrupted, e.g. by closing the app. */
  | { type: 'restore'; batch: PublishBatch }
  | { type: 'reset' }

const TITLE_LIMIT = 100

/** How many files one account sends at the same time. */
export const UPLOADS_PER_ACCOUNT = 3

/**
 * What a limit holds. YouTube's daily allowance belongs to MiniVidCut as a whole, so it holds
 * every channel; TikTok's full inbox and the daily posting limits of Facebook and
 * Instagram belong to one account, so the others carry on.
 */
export const pauseKey = (unit: { destination: Destination; channelId: string }) =>
  unit.destination === 'youtube' ? unit.destination : targetKey(unit)

/** YouTube refuses < and > and line breaks in titles, and counts 100 characters. */
export function cleanTitle(text: string, room = TITLE_LIMIT): string {
  const clean = text.replace(/[<>]/g, '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(clean).slice(0, Math.max(1, room)).join('').trim()
}

/** The most a description may hold. YouTube counts bytes, so accents and other scripts fill it sooner. */
const MAX_DESCRIPTION_BYTES = 5000
/** As much of a description as fits. */
export function fitDescription(text: string): string {
  if (text.length * 3 <= MAX_DESCRIPTION_BYTES) return text
  let bytes = 0
  let end = 0
  for (const letter of text) {
    const code = letter.codePointAt(0)!
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
    if (bytes > MAX_DESCRIPTION_BYTES) break
    end += letter.length
  }
  return text.slice(0, end)
}

export function cleanDescription(text: string): string {
  return fitDescription(text.replace(/[<>]/g, '').trim())
}

/** One title per exported file: the clip's, with "(part 2 of 3)" when a clip made several files. */
export function unitTitles(owners: readonly number[], clipTitles: readonly string[]): string[] {
  const totals = new Map<number, number>()
  owners.forEach(owner => totals.set(owner, (totals.get(owner) ?? 0) + 1))
  const seen = new Map<number, number>()
  return owners.map(owner => {
    const part = (seen.get(owner) ?? 0) + 1
    seen.set(owner, part)
    const total = totals.get(owner) ?? 1
    const base = clipTitles[owner]?.trim() || 'Clip'
    if (total < 2) return cleanTitle(base)
    const suffix = ` (part ${part} of ${total})`
    return `${cleanTitle(base, TITLE_LIMIT - suffix.length)}${suffix}`
  })
}

/** What a person changed for one clip's YouTube video. Empty means "use the default". */
export type ClipEdit = { title?: string; description?: string }

/**
 * The title and description one clip goes up with: its own when the person wrote
 * one, otherwise the default title and the description shared by every clip, and
 * with no shared description the one the assistant wrote for the clip.
 */
export function resolveClipText(defaultTitle: string, sharedDescription: string, edit?: ClipEdit, suggestedDescription = '') {
  const title = edit?.title?.trim() || defaultTitle
  const own = edit?.description?.trim() ?? ''
  return {
    title, description: own || (sharedDescription.trim() ? sharedDescription : suggestedDescription),
    customTitle: Boolean(edit?.title?.trim()) && edit?.title?.trim() !== defaultTitle,
    customDescription: Boolean(own),
  }
}

/** Applies a change to a clip's edit, dropping fields that are empty or back to the default. */
export function changeEdit(edits: Readonly<Record<number, ClipEdit>>, clipId: number, change: ClipEdit): Record<number, ClipEdit> {
  const merged: ClipEdit = { ...edits[clipId], ...change }
  const next: ClipEdit = {}
  if (merged.title?.trim()) next.title = merged.title
  if (merged.description?.trim()) next.description = merged.description
  const { [clipId]: _removed, ...rest } = edits
  return next.title || next.description ? { ...rest, [clipId]: next } : rest
}

/** The default YouTube title for a clip: its own title, or the video's name and its number. */
export function defaultPublishTitle(clip: { title?: string; whole: boolean }, videoName: string, number: number): string {
  if (clip.whole) return videoName.trim() || 'Video'
  return clip.title?.trim() || `${videoName.trim() || 'Clip'} – Clip ${String(number).padStart(2, '0')}`
}

/** Meta uploads are instant only. Never convert a scheduled Reel into an immediate post. */
export function eligibleTargets<T extends { destination: Destination }>(accounts: readonly T[], scheduling: boolean) {
  return accounts.filter(account => !scheduling || (account.destination !== 'facebook' && account.destination !== 'instagram'))
}

export function beginBatch(plan: PublishPlan): PublishBatch {
  const targets = eligibleTargets(plan.targets, plan.clipPublishAt.some(Boolean))
  const titles = unitTitles(plan.owners, plan.clipTitles)
  const units: PublishUnit[] = []
  const owners: number[] = []
  titles.forEach((title, file) => targets.forEach(target => {
    owners.push(plan.owners[file])
    const footage = plan.clipFootage?.[plan.owners[file]]
    units.push({
      ...(footage ? { footage } : {}),
      title, description: cleanDescription(plan.clipDescriptions[plan.owners[file]] ?? ''),
      // Only YouTube uploads carry a publication time.
      publishAt: target.destination === 'youtube' ? plan.clipPublishAt[plan.owners[file]] ?? null : null,
      file, destination: target.destination, channelId: target.channelId, state: { status: 'waiting' },
    })
  }))
  return {
    targets: targets.map(target => ({ ...target })), privacy: plan.privacy, madeForKids: plan.madeForKids,
    ...(plan.episodeUrl ? { episodeUrl: plan.episodeUrl, episodeProjectId: plan.episodeProjectId } : {}),
    ...(plan.project ? { project: plan.project } : {}),
    units, active: [], exportDone: false, staged: plan.staged, pauses: {}, owners, clipIds: [...plan.clipIds],
  }
}

function patch(batch: PublishBatch, index: number, change: Partial<PublishUnit>): PublishBatch {
  if (index < 0 || index >= batch.units.length) return batch
  return { ...batch, units: batch.units.map((unit, at) => at === index ? { ...unit, ...change } : unit) }
}

export function publishReducer(batch: PublishBatch | null, action: PublishAction): PublishBatch | null {
  if (action.type === 'begin') return beginBatch(action.plan)
  if (action.type === 'reset') return null
  if (action.type === 'restore') {
    if (batch && publishBusy(batch)) return batch
    // Resuming is also trying the failed ones again. What the person canceled stays canceled.
    return { ...action.batch, units: action.batch.units.map(unit => unit.path && unit.state.status === 'failed' ? { ...unit, state: { status: 'waiting' } } : unit) }
  }
  if (!batch) return batch
  switch (action.type) {
    case 'saved': {
      // A clip uploaded while it was made learns its file only at the end, so it may be uploading or have failed by then.
      const open = (unit: PublishUnit) => !unit.path && ['waiting', 'uploading', 'failed'].includes(unit.state.status)
      if (!batch.units.some(unit => unit.file === action.index && open(unit))) return batch
      return { ...batch, units: batch.units.map(unit => unit.file === action.index && open(unit) ? { ...unit, path: action.path } : unit) }
    }
    case 'streamReady': {
      const ready = (unit: PublishUnit) => unit.file === action.index && !unit.path && !unit.stream && unit.state.status === 'waiting'
      if (!batch.units.some(ready)) return batch
      return { ...batch, units: batch.units.map(unit => ready(unit) ? { ...unit, stream: action.id } : unit) }
    }
    case 'exportEnded':
      return {
        ...batch, exportDone: true,
        units: batch.units.map(unit => unit.path || unit.state.status !== 'waiting' ? unit : { ...unit, state: { status: 'skipped' } }),
      }
    case 'start': {
      const unit = batch.units[action.index]
      if (!(unit?.path || unit?.stream) || unit.state.status !== 'waiting' || accountBusy(batch, unit, 0)) return batch
      return { ...patch(batch, action.index, { state: { status: 'uploading', fraction: 0 } }), active: [...batch.active, action.index] }
    }
    case 'progress': {
      const state = batch.units[action.index]?.state
      if (!batch.active.includes(action.index) || state?.status !== 'uploading') return batch
      const fraction = Math.min(1, Math.max(state.fraction, Number.isFinite(action.fraction) ? action.fraction : 0))
      return patch(batch, action.index, { state: { status: 'uploading', fraction } })
    }
    case 'finished':
      return { ...patch(batch, action.index, { state: { status: 'published', videoId: action.videoId, url: action.url }, stream: undefined }), active: without(batch.active, action.index) }
    case 'failed': {
      const { failure } = action
      if (failure.kind === 'streamLost') {
        // Reading the clip as it was made stopped working: wait for the finished file instead.
        const lost = batch.units[action.index]
        if (!lost || !['waiting', 'uploading'].includes(lost.state.status)) return batch
        return { ...patch(batch, action.index, { state: { status: 'waiting' }, stream: undefined }), active: without(batch.active, action.index) }
      }
      const state: PublishState = failure.kind === 'canceled' ? { status: 'canceled' }
        : {
          status: 'failed', error: failure.message, reconnect: failure.kind === 'reconnect',
          ...(failure.kind === 'offline' ? { later: 'connection' as const } : failure.kind === 'quota' ? { later: 'limit' as const } : {}),
        }
      // A copy made only for uploading is deleted when its upload is canceled, so it cannot be retried.
      const dropFile = failure.kind === 'canceled' && batch.staged ? { path: undefined } : {}
      const next = { ...patch(batch, action.index, { state, stream: undefined, ...dropFile }), active: without(batch.active, action.index) }
      // Every other upload behind the same limit would hit the same wall, so hold them instead of failing each in turn.
      const hit = batch.units[action.index]
      return failure.kind === 'quota' && hit ? { ...next, pauses: { ...next.pauses, [pauseKey(hit)]: failure.message } } : next
    }
    case 'cancel': {
      const only = action.indices ? new Set(action.indices) : null
      return {
        ...batch,
        // Canceling one clip is not a decision about the daily limit.
        pauses: only ? batch.pauses : {},
        units: batch.units.map((unit, index) => {
          if ((only && !only.has(index)) || unit.state.status !== 'waiting') return unit
          // A kept file can be uploaded later; a temporary one is deleted by the app, so it cannot.
          return { ...unit, path: batch.staged ? undefined : unit.path, stream: undefined, state: { status: 'canceled' } }
        }),
      }
    }
    case 'postpone': return postponeUnits(batch, action.indices, action.now)
    case 'retry': {
      const retry = new Set(action.indices)
      return {
        ...batch,
        // Trying again is the person saying the limit has passed, for the services being retried.
        pauses: Object.fromEntries(Object.entries(batch.pauses).filter(([key]) =>
          !batch.units.some((unit, index) => retry.has(index) && pauseKey(unit) === key))),
        units: batch.units.map((unit, index) => retry.has(index) && unit.path && (unit.state.status === 'failed' || unit.state.status === 'canceled')
          ? { ...unit, state: { status: 'waiting' } } : unit),
      }
    }
  }
}

const without = (list: readonly number[], index: number) => list.filter(item => item !== index)

const sameAccount = (first: PublishUnit, second: PublishUnit) => first.destination === second.destination && first.channelId === second.channelId

/** True once this unit's account is sending as many files as it may (`extra` counts uploads about to start). */
function accountBusy(batch: PublishBatch, unit: PublishUnit, extra: number): boolean {
  const sending = batch.active.filter(index => batch.units[index] && sameAccount(batch.units[index], unit)).length
  return sending + extra >= UPLOADS_PER_ACCOUNT
}

/**
 * Every upload that can start now. Each account sends a few files at a time, and
 * different accounts do not wait for each other: as soon as a file is ready,
 * every account picks it up.
 */
export function nextUploads(batch: PublishBatch | null): number[] {
  if (!batch) return []
  const starting: PublishUnit[] = []
  const picked: number[] = []
  batch.units.forEach((unit, index) => {
    if (!(unit.path || unit.stream) || unit.state.status !== 'waiting' || batch.pauses[pauseKey(unit)]) return
    if (accountBusy(batch, unit, starting.filter(other => sameAccount(other, unit)).length)) return
    starting.push(unit)
    picked.push(index)
  })
  return picked
}

/** The first upload that can start now, or null. */
export function nextUpload(batch: PublishBatch | null): number | null {
  return nextUploads(batch)[0] ?? null
}

/** True while anything is uploading, or still waiting for a clip to finish encoding. */
export function publishBusy(batch: PublishBatch | null): boolean {
  if (!batch) return false
  if (batch.active.length > 0) return true
  // On hold at the daily limit: nothing is happening there, so the person is free to act.
  return batch.units.some(unit => unit.state.status === 'waiting' && !batch.pauses[pauseKey(unit)] && (unit.path || unit.stream || !batch.exportDone))
}

/** What one clip shows: its files' uploads folded into a single status. */
export type ClipPublish =
  | { status: 'waiting' }
  /** `live` is true while a file is uploading although it is still being made. `files` and `filesDone` count exported files, not accounts. */
  | { status: 'uploading'; fraction: number; files: number; filesDone: number; live: boolean }
  | { status: 'published'; places: { destination: Destination; channelId: string; id: string; url: string }[]; files: number; publishAt: string | null }
  | { status: 'failed'; error: string; reconnect: boolean; later?: RetryLater }
  | { status: 'canceled'; retryable: boolean }
  | { status: 'skipped' }

/** The upload units (exported files) that belong to one clip. */
export function unitsOfClip(batch: PublishBatch, clipId: number): number[] {
  const clip = batch.clipIds.indexOf(clipId)
  return clip < 0 ? [] : batch.owners.flatMap((owner, index) => owner === clip ? [index] : [])
}

/** One clip's status, plus how it is going for each account when it goes to several. */
export type ClipPublishInfo = ClipPublish & {
  perTarget?: { destination: Destination; channelId: string; state: ClipPublish }[]
  episode?: { url: string; projectId?: string; studioLinks: string[] }
}

/** Folds the uploads of one clip (all of them, or those for one account) into a single status. */
function foldUnits(batch: PublishBatch, mine: PublishUnit[]): ClipPublish | null {
  const states = mine.map(unit => unit.state)
  if (!states.length) return null
  const failure = states.find(state => state.status === 'failed')
  if (failure && failure.status === 'failed') return failure
  const published = mine.filter(unit => unit.state.status === 'published')
  const uploading = states.some(state => state.status === 'uploading')
  const waiting = mine.filter(unit => unit.state.status === 'waiting')
  const files = new Set(mine.map(unit => unit.file))
  if (uploading || (waiting.length && published.length)) {
    const progress = states.reduce((sum, state) => sum + (state.status === 'published' ? 1 : state.status === 'uploading' ? state.fraction : 0), 0)
    const filesDone = [...files].filter(file => mine.filter(unit => unit.file === file).every(unit => unit.state.status === 'published')).length
    const live = mine.some(unit => unit.state.status === 'uploading' && !unit.path)
    return { status: 'uploading', fraction: progress / states.length, files: files.size, filesDone, live }
  }
  // Held at a daily limit: the clip shows why, with a way to try again.
  const held = waiting.find(unit => batch.pauses[pauseKey(unit)])
  if (held) return { status: 'failed', error: batch.pauses[pauseKey(held)] ?? '', reconnect: false }
  if (waiting.length) return { status: 'waiting' }
  if (published.length === mine.length) {
    // One entry per account, so each can be checked on its own.
    const places: { destination: Destination; channelId: string; id: string; url: string }[] = []
    for (const unit of published) {
      if (unit.state.status === 'published' && !places.some(place => place.destination === unit.destination && place.channelId === unit.channelId)) {
        places.push({ destination: unit.destination, channelId: unit.channelId, id: unit.state.videoId, url: unit.state.url })
      }
    }
    return { status: 'published', places, files: files.size, publishAt: mine.find(unit => unit.publishAt)?.publishAt ?? null }
  }
  if (states.some(state => state.status === 'canceled')) {
    return { status: 'canceled', retryable: mine.some(unit => unit.state.status === 'canceled' && Boolean(unit.path)) }
  }
  return { status: 'skipped' }
}

export function clipPublishStates(batch: PublishBatch | null): Map<number, ClipPublishInfo> {
  const result = new Map<number, ClipPublishInfo>()
  if (!batch) return result
  batch.clipIds.forEach((clipId, clip) => {
    const mine = batch.units.filter((_, index) => batch.owners[index] === clip)
    const overall = foldUnits(batch, mine)
    if (!overall) return
    // Each account has its own progress, so one slow upload does not hide how the others are doing.
    const perTarget = batch.targets.length > 1
      ? batch.targets.flatMap(target => {
        const state = foldUnits(batch, mine.filter(unit => unit.destination === target.destination && unit.channelId === target.channelId))
        return state ? [{ destination: target.destination, channelId: target.channelId, state }] : []
      }) : undefined
    const youtube = mine.filter(unit => unit.destination === 'youtube')
    const episode = batch.episodeUrl && youtube.length ? {
      url: batch.episodeUrl,
      projectId: batch.episodeProjectId,
      studioLinks: youtube.flatMap(({ state }) => state.status === 'published' && /^[\w-]{11}$/.test(state.videoId)
        ? [`https://studio.youtube.com/video/${state.videoId}/edit`] : []),
    } : undefined
    result.set(clipId, { ...overall, ...(perTarget ? { perTarget } : {}), ...(episode ? { episode } : {}) })
  })
  return result
}

/** Counts for the uploads to one account. */
export function publishCountsFor(batch: PublishBatch | null, target: PublishTarget) {
  return publishCounts(batch && { ...batch, units: batch.units.filter(unit => unit.destination === target.destination && unit.channelId === target.channelId) })
}

export function publishCounts(batch: PublishBatch | null) {
  // A file that was never made (its export failed or was canceled) was never going to be uploaded.
  const units = (batch?.units ?? []).filter(unit => unit.state.status !== 'skipped')
  const count = (status: PublishState['status']) => units.filter(unit => unit.state.status === status).length
  // Files held back at a daily limit count as not done, so they are shown with the failures.
  const held = units.filter(unit => unit.state.status === 'waiting' && batch?.pauses[pauseKey(unit)]).length
  return { total: units.length, published: count('published'), failed: count('failed') + held, uploading: count('uploading'), waiting: count('waiting') - held }
}

/** The details sent to YouTube for one file. */
export function uploadMetadata(batch: PublishBatch, index: number) {
  return {
    title: batch.units[index].title,
    description: batch.units[index].description,
    tags: [] as string[],
    // A scheduled video is sent private; YouTube makes it public at its time.
    privacy: batch.units[index].publishAt ? 'private' as const : batch.privacy,
    madeForKids: batch.madeForKids,
    publishAt: batch.units[index].publishAt,
  }
}

// ---------------------------------------------------------------- keeping the queue

/** Where the unfinished queue is kept between runs of the app. */
export const PUBLISH_STORAGE_KEY = 'minividcut.publish-batch'

/** Files that are not yet on YouTube and could still be sent. */
export function unfinishedUnits(batch: PublishBatch | null): number {
  return batch ? batch.units.filter(unit => unit.path && ['waiting', 'uploading', 'failed', 'canceled'].includes(unit.state.status)).length : 0
}

/** The queue as text to keep, or null when nothing is left worth coming back to. */
export function serializeBatch(batch: PublishBatch | null): string | null {
  return batch && unfinishedUnits(batch) > 0 ? JSON.stringify(batch) : null
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max

/** Keep the submitted episode address, including query parameters that identify the video. */
export function episodeLink(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const address = value.trim()
  try {
    const url = new URL(address)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return address
  } catch { /* Drafts and queues may contain invalid saved addresses. */ }
}

/**
 * Reads a kept queue back. Uploads that were going or waiting become "waiting"
 * again; clips that never got a file are dropped.
 * Returns null for anything damaged or with nothing left to resume. Stored text
 * is checked strictly, because it is read back from disk.
 */
export function restorableBatch(raw: string | null): PublishBatch | null {
  if (!raw) return null
  let value: unknown
  try { value = JSON.parse(raw) } catch { return null }
  if (!value || typeof value !== 'object') return null
  const saved = value as Record<string, unknown>
  const units = saved.units
  const owners = saved.owners
  const clipIds = saved.clipIds
  if (!Array.isArray(units) || units.length < 1 || units.length > 2000) return null
  if (!Array.isArray(owners) || owners.length !== units.length || !owners.every(owner => Number.isInteger(owner) && owner >= 0)) return null
  if (!Array.isArray(clipIds) || clipIds.length > 2000 || !clipIds.every(id => Number.isInteger(id))) return null
  // Queues saved before several accounts could be chosen name one account for the whole batch.
  const legacyDestination: Destination = saved.destination === 'tiktok' ? 'tiktok' : 'youtube'
  const legacyChannel = typeof saved.channelId === 'string' && SAFE_ID.test(saved.channelId) ? saved.channelId : null
  if (saved.privacy !== 'private' && saved.privacy !== 'unlisted' && saved.privacy !== 'public') return null
  const restored: PublishUnit[] = []
  for (const [position, entry] of units.entries()) {
    if (!entry || typeof entry !== 'object') return null
    const unit = entry as Record<string, unknown>
    const state = unit.state as Record<string, unknown> | undefined
    if (!text(unit.title, 200) || !text(unit.description, 6000) || !state || typeof state.status !== 'string') return null
    const publishAt = unit.publishAt === null || unit.publishAt === undefined ? null : unit.publishAt
    if (publishAt !== null && !(text(publishAt, 40) && ISO_UTC.test(publishAt))) return null
    const path = typeof unit.path === 'string' && unit.path.length > 0 && unit.path.length <= 1000 ? unit.path : undefined
    const destination = SERVICES.find(item => item === unit.destination) ?? (unit.destination === undefined ? legacyDestination : null)
    const channelId = typeof unit.channelId === 'string' && SAFE_ID.test(unit.channelId) ? unit.channelId : unit.channelId === undefined ? legacyChannel : null
    if (!destination || !channelId) return null
    const file = Number.isInteger(unit.file) && (unit.file as number) >= 0 ? unit.file as number : position
    const footage = readFootage(unit.footage)
    const base = { title: unit.title, description: unit.description, publishAt, path, file, destination, channelId, ...(footage ? { footage } : {}) }
    if (state.status === 'published' && text(state.videoId, 64) && text(state.url, 200)) {
      restored.push({ ...base, state: { status: 'published', videoId: state.videoId, url: state.url } })
    } else if (!path) {
      restored.push({ ...base, state: { status: 'skipped' } })
    } else if (state.status === 'failed' && text(state.error, 400)) {
      const later = state.later === 'connection' || state.later === 'limit' ? { later: state.later as RetryLater } : {}
      restored.push({ ...base, state: { status: 'failed', error: state.error, reconnect: state.reconnect === true, ...later } })
    } else if (state.status === 'canceled') {
      restored.push({ ...base, state: { status: 'canceled' } })
    } else if (state.status === 'waiting' || state.status === 'uploading') {
      restored.push({ ...base, state: { status: 'waiting' } })
    } else {
      restored.push({ ...base, state: { status: 'skipped' } })
    }
  }
  // Older queues may include immediate Instagram posts alongside scheduled videos.
  const scheduling = restored.some(unit => unit.publishAt !== null)
  const targets: PublishTarget[] = []
  for (const unit of restored) {
    if (scheduling && (unit.destination === 'facebook' || unit.destination === 'instagram') && unit.state.status !== 'published') {
      unit.state = { status: 'skipped' }
      continue
    }
    if (!targets.some(target => target.destination === unit.destination && target.channelId === unit.channelId)) targets.push({ destination: unit.destination, channelId: unit.channelId })
  }
  const batch: PublishBatch = {
    targets, privacy: saved.privacy, madeForKids: saved.madeForKids === true,
    units: restored, active: [], exportDone: true, staged: saved.staged === true, pauses: {},
    owners: owners as number[], clipIds: clipIds as number[],
  }
  const episodeUrl = episodeLink(saved.episodeUrl)
  if (episodeUrl) {
    batch.episodeUrl = episodeUrl
    if (typeof saved.episodeProjectId === 'string' && SAFE_ID.test(saved.episodeProjectId)) batch.episodeProjectId = saved.episodeProjectId
  }
  if (typeof saved.project === 'string' && SAFE_ID.test(saved.project)) batch.project = saved.project
  return interruptedCount(batch) > 0 ? batch : null
}

/** Uploads that never arrived though their file is there: held back, failed, or left over from last time. */
export const unsentCount = (batch: PublishBatch | null): number =>
  batch ? batch.units.filter(unit => unit.path && (unit.state.status === 'waiting' || unit.state.status === 'failed')).length : 0

/** YouTube needs a moment to take a video in before it can go public. */
const LEAD_MS = 15 * 60_000
/** Uploads among these that wait for a publish time already gone by, which YouTube refuses. */
export const overdueUnits = (batch: PublishBatch, indices: readonly number[], now: number): number[] => indices.filter(index => {
  const unit = batch.units[index]
  return unit?.path && unit.publishAt && unit.state.status !== 'published' && unit.state.status !== 'uploading' && Date.parse(unit.publishAt) < now + LEAD_MS
})

/** Moves the unsent uploads among these later by whole days, all alike, until none is overdue. Times of day stay. */
export function postponeUnits(batch: PublishBatch, indices: readonly number[], now: number): PublishBatch {
  const late = overdueUnits(batch, indices, now)
  if (!late.length) return batch
  const later = (time: string, days: number) => { const date = new Date(time); date.setDate(date.getDate() + days); return date }
  const earliest = late.map(index => batch.units[index].publishAt!).sort()[0]
  let days = Math.max(1, Math.floor((now - Date.parse(earliest)) / 86_400_000))
  while (later(earliest, days).getTime() < now + LEAD_MS) days++
  const moving = new Set(indices)
  return { ...batch, units: batch.units.map((unit, index) => moving.has(index) && unit.publishAt && unit.state.status !== 'published' && unit.state.status !== 'uploading'
    ? { ...unit, publishAt: later(unit.publishAt, days).toISOString() } : unit) }
}

/** Uploads from last time that were interrupted or failed, and can be resumed. */
export function interruptedCount(batch: PublishBatch | null): number {
  return unsentCount(batch)
}

/** Marks the files that no longer exist as skipped, since there is nothing left to send. */
export function withoutMissingFiles(batch: PublishBatch, exists: readonly boolean[]): PublishBatch | null {
  const units = batch.units.map((unit, index): PublishUnit => unit.path && exists[index] === false
    ? { ...unit, path: undefined, state: unit.state.status === 'published' ? unit.state : { status: 'skipped' } } : unit)
  const next = { ...batch, units }
  return interruptedCount(next) > 0 ? next : null
}
