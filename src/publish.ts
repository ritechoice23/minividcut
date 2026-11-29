// Sends exported clips to YouTube, one file at a time, while later clips are
// still encoding. This file is the pure part: the state of every upload and how
// it changes. The hook in usePublisher.ts does the talking to the app.
//
// An upload "unit" is one exported file. A clip made of several separate pieces
// exports as several files, and each becomes its own video.

import type { Destination, Privacy } from './preferences'
import type { UploadFailure } from './youtube'

export type { Destination, Privacy }

export const PRIVACY_OPTIONS: { value: Privacy; label: string; detail: string }[] = [
  { value: 'private', label: 'Private', detail: 'Only you can watch it, until you change it in YouTube Studio.' },
  { value: 'unlisted', label: 'Unlisted', detail: 'Anyone with the link can watch it.' },
  { value: 'public', label: 'Public', detail: 'Anyone can find and watch it.' },
]

export type PublishState =
  | { status: 'waiting' }
  | { status: 'uploading'; fraction: number }
  | { status: 'published'; videoId: string; url: string }
  | { status: 'failed'; error: string; reconnect: boolean }
  | { status: 'canceled' }
  /** The file was never made (the export failed or was canceled), so nothing was uploaded. */
  | { status: 'skipped' }

export type PublishUnit = {
  title: string; description: string
  /** When it goes public, as UTC, or null to publish as soon as it is uploaded. */
  publishAt: string | null
  path?: string; state: PublishState
  /** Set while the clip is still being made and can already be uploaded as it is written. */
  stream?: string
}

export type PublishBatch = {
  /** Where the files go. Older saved queues have none, and were YouTube. */
  destination: Destination
  /** The YouTube channel or TikTok account. */
  channelId: string
  privacy: Privacy
  madeForKids: boolean
  units: PublishUnit[]
  /** The unit uploading now. Uploads never overlap. */
  active: number | null
  exportDone: boolean
  /** The files are temporary copies made only to be uploaded, and are deleted once YouTube has them. */
  staged: boolean
  /** Set when YouTube's daily allowance ran out: nothing more is sent until the person retries. */
  pause: string | null
  /** Which clip (index into clipIds) each unit belongs to. */
  owners: number[]
  clipIds: number[]
}

export type PublishPlan = {
  destination: Destination
  channelId: string
  privacy: Privacy
  madeForKids: boolean
  /** One title per clip, already including any the user changed. */
  clipTitles: string[]
  /** One description per clip: its own, or the one shared by all. */
  clipDescriptions: string[]
  /** When each clip goes public (UTC), or null for as soon as it is uploaded. */
  clipPublishAt: (string | null)[]
  staged: boolean
  /** Which clip each exported file belongs to, in export order. */
  owners: number[]
  clipIds: number[]
}

export type PublishAction =
  | { type: 'begin'; plan: PublishPlan }
  | { type: 'saved'; index: number; path: string }
  /** The clip started being written in a form that can be uploaded as it goes. */
  | { type: 'streamReady'; index: number; id: string }
  | { type: 'exportEnded' }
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

/** YouTube refuses < and > and line breaks in titles, and counts 100 characters. */
export function cleanTitle(text: string, room = TITLE_LIMIT): string {
  const clean = text.replace(/[<>]/g, '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(clean).slice(0, Math.max(1, room)).join('').trim()
}

export function cleanDescription(text: string): string {
  return text.replace(/[<>]/g, '').trim()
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
 * one, otherwise the default title and the description shared by every clip.
 */
export function resolveClipText(defaultTitle: string, sharedDescription: string, edit?: ClipEdit) {
  const title = edit?.title?.trim() || defaultTitle
  const own = edit?.description?.trim() ?? ''
  return {
    title, description: own || sharedDescription,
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

export function beginBatch(plan: PublishPlan): PublishBatch {
  const titles = unitTitles(plan.owners, plan.clipTitles)
  return {
    destination: plan.destination, channelId: plan.channelId, privacy: plan.privacy, madeForKids: plan.madeForKids,
    units: titles.map((title, index) => ({
      title, description: cleanDescription(plan.clipDescriptions[plan.owners[index]] ?? ''),
      publishAt: plan.clipPublishAt[plan.owners[index]] ?? null, state: { status: 'waiting' },
    })),
    active: null, exportDone: false, staged: plan.staged, pause: null, owners: [...plan.owners], clipIds: [...plan.clipIds],
  }
}

function patch(batch: PublishBatch, index: number, change: Partial<PublishUnit>): PublishBatch {
  if (index < 0 || index >= batch.units.length) return batch
  return { ...batch, units: batch.units.map((unit, at) => at === index ? { ...unit, ...change } : unit) }
}

export function publishReducer(batch: PublishBatch | null, action: PublishAction): PublishBatch | null {
  if (action.type === 'begin') return beginBatch(action.plan)
  if (action.type === 'reset') return null
  if (action.type === 'restore') return batch && publishBusy(batch) ? batch : action.batch
  if (!batch) return batch
  switch (action.type) {
    case 'saved': {
      const unit = batch.units[action.index]
      // A clip uploaded while it was made learns its file only at the end, so it may be uploading or have failed by then.
      const open = unit && ['waiting', 'uploading', 'failed'].includes(unit.state.status)
      return unit && open && !unit.path ? patch(batch, action.index, { path: action.path }) : batch
    }
    case 'streamReady': {
      const unit = batch.units[action.index]
      return unit && !unit.path && !unit.stream && unit.state.status === 'waiting' ? patch(batch, action.index, { stream: action.id }) : batch
    }
    case 'exportEnded':
      return {
        ...batch, exportDone: true,
        units: batch.units.map(unit => unit.path || unit.state.status !== 'waiting' ? unit : { ...unit, state: { status: 'skipped' } }),
      }
    case 'start': {
      const unit = batch.units[action.index]
      if (batch.active !== null || !(unit?.path || unit?.stream) || unit.state.status !== 'waiting') return batch
      return { ...patch(batch, action.index, { state: { status: 'uploading', fraction: 0 } }), active: action.index }
    }
    case 'progress': {
      const state = batch.units[action.index]?.state
      if (batch.active !== action.index || state?.status !== 'uploading') return batch
      const fraction = Math.min(1, Math.max(state.fraction, Number.isFinite(action.fraction) ? action.fraction : 0))
      return patch(batch, action.index, { state: { status: 'uploading', fraction } })
    }
    case 'finished':
      return { ...patch(batch, action.index, { state: { status: 'published', videoId: action.videoId, url: action.url }, stream: undefined }), active: null }
    case 'failed': {
      const { failure } = action
      if (failure.kind === 'streamLost') {
        // Reading the clip as it was made stopped working: wait for the finished file instead.
        const lost = batch.units[action.index]
        if (!lost || !['waiting', 'uploading'].includes(lost.state.status)) return batch
        return { ...patch(batch, action.index, { state: { status: 'waiting' }, stream: undefined }), active: batch.active === action.index ? null : batch.active }
      }
      const state: PublishState = failure.kind === 'canceled' ? { status: 'canceled' }
        : { status: 'failed', error: failure.message, reconnect: failure.kind === 'reconnect' }
      // A copy made only for uploading is deleted when its upload is canceled, so it cannot be retried.
      const dropFile = failure.kind === 'canceled' && batch.staged ? { path: undefined } : {}
      const next = { ...patch(batch, action.index, { state, stream: undefined, ...dropFile }), active: batch.active === action.index ? null : batch.active }
      // Every other upload would hit the same wall, so hold them instead of failing each in turn.
      return failure.kind === 'quota' ? { ...next, pause: failure.message } : next
    }
    case 'cancel': {
      const only = action.indices ? new Set(action.indices) : null
      return {
        ...batch,
        // Canceling one clip is not a decision about the daily limit.
        pause: only ? batch.pause : null,
        units: batch.units.map((unit, index) => {
          if ((only && !only.has(index)) || unit.state.status !== 'waiting') return unit
          // A kept file can be uploaded later; a temporary one is deleted by the app, so it cannot.
          return { ...unit, path: batch.staged ? undefined : unit.path, stream: undefined, state: { status: 'canceled' } }
        }),
      }
    }
    case 'retry': {
      const retry = new Set(action.indices)
      return {
        ...batch,
        // Trying again is the person saying the limit has passed.
        pause: null,
        units: batch.units.map((unit, index) => retry.has(index) && unit.path && (unit.state.status === 'failed' || unit.state.status === 'canceled')
          ? { ...unit, state: { status: 'waiting' } } : unit),
      }
    }
  }
}

/** The next file to upload, or null while one is going up or nothing is ready. */
export function nextUpload(batch: PublishBatch | null): number | null {
  if (!batch || batch.active !== null || batch.pause) return null
  const index = batch.units.findIndex(unit => (unit.path || unit.stream) && unit.state.status === 'waiting')
  return index < 0 ? null : index
}

/** True while anything is uploading, or still waiting for a clip to finish encoding. */
export function publishBusy(batch: PublishBatch | null): boolean {
  if (!batch) return false
  if (batch.active !== null) return true
  // On hold at the daily limit: nothing is happening, so the person is free to act.
  return !batch.pause && batch.units.some(unit => unit.state.status === 'waiting' && (unit.path || unit.stream || !batch.exportDone))
}

/** What one clip shows: its files' uploads folded into a single status. */
export type ClipPublish =
  | { status: 'waiting' }
  /** `live` is true while a file is uploading although it is still being made. */
  | { status: 'uploading'; fraction: number; done: number; total: number; live: boolean }
  | { status: 'published'; url: string; count: number; publishAt: string | null }
  | { status: 'failed'; error: string; reconnect: boolean }
  | { status: 'canceled'; retryable: boolean }
  | { status: 'skipped' }

/** The upload units (exported files) that belong to one clip. */
export function unitsOfClip(batch: PublishBatch, clipId: number): number[] {
  const clip = batch.clipIds.indexOf(clipId)
  return clip < 0 ? [] : batch.owners.flatMap((owner, index) => owner === clip ? [index] : [])
}

export function clipPublishStates(batch: PublishBatch | null): Map<number, ClipPublish> {
  const result = new Map<number, ClipPublish>()
  if (!batch) return result
  batch.clipIds.forEach((clipId, clip) => {
    const states = batch.units.filter((_, index) => batch.owners[index] === clip).map(unit => unit.state)
    if (!states.length) return
    const failure = states.find(state => state.status === 'failed')
    if (failure && failure.status === 'failed') return void result.set(clipId, failure)
    const published = states.filter(state => state.status === 'published')
    const uploading = states.some(state => state.status === 'uploading')
    const waiting = states.some(state => state.status === 'waiting')
    if (uploading || (waiting && published.length)) {
      const progress = states.reduce((sum, state) => sum + (state.status === 'published' ? 1 : state.status === 'uploading' ? state.fraction : 0), 0)
      const live = batch.units.some((unit, index) => batch.owners[index] === clip && unit.state.status === 'uploading' && !unit.path)
      return void result.set(clipId, { status: 'uploading', fraction: progress / states.length, done: published.length, total: states.length, live })
    }
    // Held at the daily limit: the clip shows why, with a way to try again.
    if (waiting && batch.pause) return void result.set(clipId, { status: 'failed', error: batch.pause, reconnect: false })
    if (waiting) return void result.set(clipId, { status: 'waiting' })
    if (published.length === states.length) {
      const first = published[0]
      const firstUnit = batch.units.find((_, index) => batch.owners[index] === clip)
      return void result.set(clipId, {
        status: 'published', url: first.status === 'published' ? first.url : '', count: published.length, publishAt: firstUnit?.publishAt ?? null,
      })
    }
    if (states.some(state => state.status === 'canceled')) {
      const retryable = batch.units.some((unit, index) => batch.owners[index] === clip && unit.state.status === 'canceled' && Boolean(unit.path))
      return void result.set(clipId, { status: 'canceled', retryable })
    }
    result.set(clipId, { status: 'skipped' })
  })
  return result
}

export function publishCounts(batch: PublishBatch | null) {
  // A file that was never made (its export failed or was canceled) was never going to be uploaded.
  const units = (batch?.units ?? []).filter(unit => unit.state.status !== 'skipped')
  const count = (status: PublishState['status']) => units.filter(unit => unit.state.status === status).length
  // Files held back at the daily limit count as not done, so they are shown with the failures.
  const held = batch?.pause ? count('waiting') : 0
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

/**
 * Reads a kept queue back. Uploads that were going or waiting become "waiting"
 * again, to be resumed on request; clips that never got a file are dropped.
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
  if (!text(saved.channelId, 64) || !SAFE_ID.test(saved.channelId)) return null
  if (saved.privacy !== 'private' && saved.privacy !== 'unlisted' && saved.privacy !== 'public') return null
  const restored: PublishUnit[] = []
  for (const entry of units) {
    if (!entry || typeof entry !== 'object') return null
    const unit = entry as Record<string, unknown>
    const state = unit.state as Record<string, unknown> | undefined
    if (!text(unit.title, 200) || !text(unit.description, 6000) || !state || typeof state.status !== 'string') return null
    const publishAt = unit.publishAt === null || unit.publishAt === undefined ? null : unit.publishAt
    if (publishAt !== null && !(text(publishAt, 40) && ISO_UTC.test(publishAt))) return null
    const path = typeof unit.path === 'string' && unit.path.length > 0 && unit.path.length <= 1000 ? unit.path : undefined
    const base = { title: unit.title, description: unit.description, publishAt, path }
    if (state.status === 'published' && text(state.videoId, 64) && text(state.url, 200)) {
      restored.push({ ...base, state: { status: 'published', videoId: state.videoId, url: state.url } })
    } else if (!path) {
      restored.push({ ...base, state: { status: 'skipped' } })
    } else if (state.status === 'failed' && text(state.error, 400)) {
      restored.push({ ...base, state: { status: 'failed', error: state.error, reconnect: state.reconnect === true } })
    } else if (state.status === 'canceled') {
      restored.push({ ...base, state: { status: 'canceled' } })
    } else if (state.status === 'waiting' || state.status === 'uploading') {
      restored.push({ ...base, state: { status: 'waiting' } })
    } else {
      restored.push({ ...base, state: { status: 'skipped' } })
    }
  }
  const batch: PublishBatch = {
    destination: saved.destination === 'tiktok' ? 'tiktok' : 'youtube',
    channelId: saved.channelId, privacy: saved.privacy, madeForKids: saved.madeForKids === true,
    units: restored, active: null, exportDone: true, staged: saved.staged === true, pause: null,
    owners: owners as number[], clipIds: clipIds as number[],
  }
  return interruptedCount(batch) > 0 ? batch : null
}

/** Uploads that were interrupted and are waiting to be resumed. */
export function interruptedCount(batch: PublishBatch | null): number {
  return batch ? batch.units.filter(unit => unit.path && unit.state.status === 'waiting').length : 0
}

/** Marks the files that no longer exist as skipped, since there is nothing left to send. */
export function withoutMissingFiles(batch: PublishBatch, exists: readonly boolean[]): PublishBatch | null {
  const units = batch.units.map((unit, index): PublishUnit => unit.path && exists[index] === false
    ? { ...unit, path: undefined, state: unit.state.status === 'published' ? unit.state : { status: 'skipped' } } : unit)
  const next = { ...batch, units }
  return interruptedCount(next) > 0 ? next : null
}
