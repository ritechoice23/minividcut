// Posting finished edits. Edits keeps its own list of uploads and what became of them; only the
// connected accounts are shared with Clips. This file is the pure part: what is sent, in which
// order, and what is remembered. edits/upload-store.ts talks to the app.

import type { EditDocument } from './edit-doc.ts'
import { checkPost, postText, type PostProblem } from './edit-post.ts'
import type { Destination, Privacy } from './preferences'
import { postCaption } from './publish.ts'
import type { UploadFailure } from './youtube'

export const EDIT_UPLOADS_KEY = 'minividcut.edit-uploads'
const MOST = 300
const CAPTION = 2200
/** YouTube needs a little time before a video can go public by itself. */
const LEAD = 10 * 60_000

export type Account = { key: string; destination: Destination; id: string; title: string; avatar: string | null }
/** What was picked for one edit. Kept only while the app is open, so nothing goes out because of last week's choice. */
export type PostChoice = { /** Whether the video is posted as well as saved. */ on: boolean; accounts: string[]; who: Privacy | 'timed'; /** Local time, as the date field writes it. */ at: string; kids: boolean; /** The thumbnail to send. */ thumb?: string }
export const NO_CHOICE: PostChoice = { on: false, accounts: [], who: 'private', at: '', kids: false }

export type PostState =
  | { is: 'waiting' }
  | { is: 'sending'; fraction: number }
  | { is: 'posted'; videoId: string; url: string }
  /** `later`: it is sent again by itself. `late`: its publish time went by, so it needs a new one. */
  | { is: 'failed'; why: string; reconnect?: boolean; later?: 'connection' | 'limit'; late?: boolean }
  | { is: 'canceled' }

export type EditUpload = {
  id: string
  /** Everything sent by one press of Post. */
  batch: string
  edit: string
  /** The finished file. */
  path: string
  destination: Destination
  account: string
  accountName: string
  title: string
  description: string
  privacy: Privacy
  kids: boolean
  publishAt: string | null
  picture?: { file: string; is: 'waiting' | 'sent' | 'refused'; why?: string }
  state: PostState
  at: number
}

const publishTime = (choice: PostChoice) => choice.who === 'timed' && choice.at ? new Date(choice.at).getTime() : NaN

/** What stops a post, or is worth a look, for the accounts that were picked. */
export function postProblems(doc: EditDocument, choice: PostChoice, accounts: readonly Account[], now: number): PostProblem[] {
  const to = new Set(accounts.filter(account => choice.accounts.includes(account.key)).map(account => account.destination))
  const found: PostProblem[] = doc.post ? checkPost(doc) : [{ text: 'There is no title yet.', stops: true }]
  // TikTok takes no text, so nothing written here can stop it.
  const problems = to.size === 1 && to.has('tiktok') ? found.map(problem => ({ ...problem, stops: false })) : found
  if (to.has('youtube') && choice.who === 'timed') {
    const at = publishTime(choice)
    if (!Number.isFinite(at)) problems.push({ text: 'Pick the day and time for YouTube.', stops: true })
    else if (at < now + LEAD) problems.push({ text: 'The time for YouTube has to be at least 10 minutes from now.', stops: true })
  }
  if ((to.has('facebook') || to.has('instagram')) && [...`${doc.post?.title ?? ''}\n\n${postText(doc)}`].length > CAPTION) problems.push({ text: 'Facebook and Instagram get the first 2,200 characters of the text. The rest is left out there.', stops: false })
  return problems
}

export function makeUploads(doc: EditDocument, choice: PostChoice, accounts: readonly Account[], made: { path: string; picture?: string; batch: string; now: number }): EditUpload[] {
  const at = publishTime(choice)
  return accounts.filter(account => choice.accounts.includes(account.key)).map((account, index) => {
    const youtube = account.destination === 'youtube'
    return {
      id: `${made.batch}-${index}`, batch: made.batch, edit: doc.id, path: made.path, destination: account.destination, account: account.id, accountName: account.title,
      title: doc.post?.title.trim() ?? '', description: postText(doc),
      privacy: !youtube || choice.who === 'timed' ? 'private' : choice.who, kids: youtube && choice.kids,
      publishAt: youtube && Number.isFinite(at) ? new Date(at).toISOString() : null,
      ...(youtube && made.picture && { picture: { file: made.picture, is: 'waiting' as const } }),
      state: { is: 'waiting' }, at: made.now,
    }
  })
}

/** What the app is asked to do for one upload. */
export function uploadRequest(upload: EditUpload, known: readonly string[]): { command: string; cancel: string; args: Record<string, unknown> } {
  const { account, path, title, description, privacy, kids, publishAt } = upload
  if (upload.destination === 'youtube') return { command: 'youtube_upload', cancel: 'youtube_cancel_upload', args: { channelId: account, path, metadata: { title, description, tags: [], privacy, madeForKids: kids, publishAt }, stream: null, known } }
  if (upload.destination === 'tiktok') return { command: 'tiktok_upload', cancel: 'tiktok_cancel_upload', args: { accountId: account, path } }
  return { command: 'meta_upload', cancel: 'meta_cancel_upload', args: { accountId: account, path, title, caption: postCaption(title, description), publishAt: null } }
}

export const isLate = (upload: EditUpload, now: number) => upload.publishAt !== null && Date.parse(upload.publishAt) <= now
export const isBusy = (upload: EditUpload) => upload.state.is === 'waiting' || upload.state.is === 'sending'
/** Over and done with, so it can be forgotten when the list gets long. */
const isOver = (upload: EditUpload) => upload.state.is === 'posted' || upload.state.is === 'canceled'

/** The next to send: one at a time for each account, in the order they were asked for. */
export function nextUploads(list: readonly EditUpload[]): EditUpload[] {
  const taken = new Set(list.filter(upload => upload.state.is === 'sending').map(upload => `${upload.destination}:${upload.account}`))
  return list.filter(upload => {
    const key = `${upload.destination}:${upload.account}`
    if (upload.state.is !== 'waiting' || taken.has(key)) return false
    taken.add(key)
    return true
  })
}

export function failedState(failure: UploadFailure): PostState {
  if (failure.kind === 'canceled') return { is: 'canceled' }
  if (failure.kind === 'streamLost') return { is: 'failed', why: 'The video could not be read. Try again.' }
  if (failure.kind === 'reconnect') return { is: 'failed', why: 'The sign-in for this account stopped working. Connect it again, then try again.', reconnect: true }
  return { is: 'failed', why: failure.message, ...(failure.kind === 'offline' && { later: 'connection' as const }), ...(failure.kind === 'quota' && { later: 'limit' as const }) }
}

export const changeUpload = (list: readonly EditUpload[], id: string, change: Partial<EditUpload>) => list.map(upload => upload.id === id ? { ...upload, ...change } : upload)

/** Tries the failed and stopped ones again. What was posted is left alone, and so is one whose time went by. */
export const againUploads = (list: readonly EditUpload[], ids: readonly string[]) => list.map(upload =>
  ids.includes(upload.id) && (upload.state.is === 'canceled' || (upload.state.is === 'failed' && !upload.state.late)) ? { ...upload, state: { is: 'waiting' as const } } : upload)

/** The newest post of an edit. */
export function lastBatch(list: readonly EditUpload[], edit: string): EditUpload[] {
  const newest = [...list].reverse().find(upload => upload.edit === edit)
  return newest ? list.filter(upload => upload.batch === newest.batch) : []
}
/** When and where an edit was posted to an account before. */
export const postedBefore = (list: readonly EditUpload[], edit: string, account: Account) =>
  [...list].reverse().find(upload => upload.edit === edit && upload.destination === account.destination && upload.account === account.id && upload.state.is === 'posted')

/** How far all uploads that are under way have come, or nothing when none are. */
export function uploadPercent(list: readonly EditUpload[]): number | null {
  const batches = new Set(list.filter(isBusy).map(upload => upload.batch))
  if (!batches.size) return null
  const mine = list.filter(upload => batches.has(upload.batch))
  return Math.floor(100 * mine.reduce((sum, { state }) => sum + (state.is === 'sending' ? state.fraction : state.is === 'waiting' ? 0 : 1), 0) / mine.length)
}

const short = (value: unknown, most: number): value is string => typeof value === 'string' && value.length <= most
const PLACES = ['youtube', 'tiktok', 'facebook', 'instagram']

function readState(value: unknown): PostState | undefined {
  const state = (value ?? {}) as Record<string, unknown>
  // One that was being sent when the app closed goes on; the app asks the service what it already has.
  if (state.is === 'waiting' || state.is === 'sending') return { is: 'waiting' }
  if (state.is === 'canceled') return { is: 'canceled' }
  if (state.is === 'posted' && short(state.videoId, 64) && short(state.url, 300)) return { is: 'posted', videoId: state.videoId, url: state.url }
  if (state.is === 'failed' && short(state.why, 600)) return { is: 'failed', why: state.why, ...(state.reconnect === true && { reconnect: true }), ...((state.later === 'connection' || state.later === 'limit') && { later: state.later }), ...(state.late === true && { late: true }) }
  return undefined
}

export function readUploads(raw: string | null): EditUpload[] {
  let list: unknown
  try { list = JSON.parse(raw ?? '') } catch { return [] }
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  return list.flatMap((entry): EditUpload[] => {
    const it = (entry ?? {}) as Record<string, unknown>
    const state = readState(it.state)
    if (!state || !short(it.id, 80) || seen.has(it.id) || !short(it.batch, 64) || !short(it.edit, 64) || !short(it.path, 1000) || !PLACES.includes(it.destination as string) || !short(it.account, 64)) return []
    if (!short(it.accountName, 300) || !short(it.title, 300) || !short(it.description, 6000) || !['private', 'unlisted', 'public'].includes(it.privacy as string) || typeof it.at !== 'number') return []
    // A time that cannot be read must never turn into posting at once.
    if (it.publishAt !== null && !(short(it.publishAt, 40) && Number.isFinite(Date.parse(it.publishAt)))) return []
    seen.add(it.id)
    const picture = it.picture as Record<string, unknown> | undefined
    return [{
      id: it.id, batch: it.batch, edit: it.edit, path: it.path, destination: it.destination as Destination, account: it.account, accountName: it.accountName, title: it.title, description: it.description,
      privacy: it.privacy as Privacy, kids: it.kids === true, publishAt: it.publishAt as string | null, state, at: it.at,
      ...(picture && short(picture.file, 80) && ['waiting', 'sent', 'refused'].includes(picture.is as string) && { picture: { file: picture.file, is: picture.is as 'waiting' | 'sent' | 'refused', ...(short(picture.why, 400) && { why: picture.why }) } }),
    }]
  })
}

/** The list as it is kept. When it is long, the oldest that are over are dropped first. */
export function keepUploads(list: readonly EditUpload[]): string {
  let extra = list.length - MOST
  return JSON.stringify(extra > 0 ? list.filter(upload => !(isOver(upload) && extra-- > 0)) : list)
}
