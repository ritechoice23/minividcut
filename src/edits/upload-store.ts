// Sends what is on the list of uploads, one at a time for each account, whatever edit is open and
// whether or not the export window is. The list is kept, so uploads go on after a restart.

import { create } from 'zustand'
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { readHistory, UPLOAD_HISTORY_KEY } from '../duplicates.ts'
import {
  againUploads, changeUpload, EDIT_UPLOADS_KEY, failedState, isBusy, isLate, keepUploads, nextUploads, NO_CHOICE, readUploads, uploadRequest,
  type EditUpload, type PostChoice,
} from '../edit-upload.ts'
import { retryPause } from '../publish-retry.ts'
import { uploadFailure, youtubeMessage } from '../youtube.ts'

const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }

export const useUploads = create<{ list: EditUpload[]; choices: Record<string, PostChoice> }>(() => ({ list: readUploads(read(EDIT_UPLOADS_KEY)), choices: {} }))
const list = () => useUploads.getState().list
const change = (next: EditUpload[], keep = true) => {
  useUploads.setState({ list: next })
  if (keep) try { localStorage.setItem(EDIT_UPLOADS_KEY, keepUploads(next)) } catch { /* no storage: they will not go on after a restart */ }
}
const set = (id: string, patch: Partial<EditUpload>, keep = true) => change(changeUpload(list(), id, patch), keep)

export const choiceOf = (choices: Record<string, PostChoice>, edit: string) => choices[edit] ?? NO_CHOICE
export const choose = (edit: string, patch: Partial<PostChoice>) =>
  useUploads.setState(({ choices }) => ({ choices: { ...choices, [edit]: { ...choiceOf(choices, edit), ...patch } } }))

/** The id each running upload can be stopped by. */
const running = new Map<string, string>()
const pictures = new Set<string>()
const retries = new Map<string, number>()
const timers = new Map<string, number>()

/** Videos of a channel that are known to be others, from both workspaces, so a shared title is not mistaken for this one. */
const knownVideos = (channel: string, but: EditUpload) => [
  ...readHistory(read(UPLOAD_HISTORY_KEY)).filter(item => item.destination === 'youtube' && item.channelId === channel).map(item => item.videoId),
  ...list().flatMap(upload => upload.destination === 'youtube' && upload.account === channel && upload.path !== but.path && upload.state.is === 'posted' ? [upload.state.videoId] : []),
]

function send(upload: EditUpload) {
  if (isLate(upload, Date.now())) { set(upload.id, { state: { is: 'failed', why: 'The time it was to go public has passed, so it was not sent.', late: true } }); return }
  const jobId = crypto.randomUUID()
  running.set(upload.id, jobId)
  set(upload.id, { state: { is: 'sending', fraction: 0 } })
  const progress = new Channel<{ sent: number; total: number }>()
  progress.onmessage = ({ sent, total }) => { if (running.get(upload.id) === jobId) set(upload.id, { state: { is: 'sending', fraction: total > 0 ? Math.min(1, sent / total) : 0 } }, false) }
  const { command, args } = uploadRequest(upload, knownVideos(upload.account, upload))
  void invoke<{ videoId: string; url: string }>(command, { ...args, progress, jobId }).then(
    ({ videoId, url }) => { retries.delete(upload.id); return { is: 'posted' as const, videoId, url } },
    error => failedState(uploadFailure(error, upload.destination)),
  ).then(state => { running.delete(upload.id); set(upload.id, { state }); pump() })
}

function sendPicture(upload: EditUpload) {
  if (upload.state.is !== 'posted' || !upload.picture) return
  const { file } = upload.picture
  pictures.add(upload.id)
  void invoke('youtube_set_thumbnail', { channelId: upload.account, videoId: upload.state.videoId, file }).then(
    () => ({ file, is: 'sent' as const }),
    error => ({ file, is: 'refused' as const, why: error === 'offline' ? 'There was no connection for the thumbnail.' : youtubeMessage(error) }),
  ).then(picture => { pictures.delete(upload.id); set(upload.id, { picture }) })
}

/** Starts whatever can go now, and plans the next try of what failed for a reason that passes. */
function pump() {
  for (const upload of nextUploads(list())) send(upload)
  for (const upload of list()) {
    if (upload.state.is === 'posted' && upload.picture?.is === 'waiting' && !pictures.has(upload.id)) sendPicture(upload)
    const later = upload.state.is === 'failed' ? upload.state.later : undefined
    if (!later) { clearTimeout(timers.get(upload.id)); timers.delete(upload.id); continue }
    if (timers.has(upload.id)) continue
    const tries = retries.get(upload.id) ?? 0
    timers.set(upload.id, window.setTimeout(() => { retries.set(upload.id, tries + 1); again([upload.id]) }, retryPause(later, tries)))
  }
}

export function addUploads(uploads: EditUpload[]) { change([...list(), ...uploads]); pump() }
export function again(ids: string[]) {
  for (const id of ids) { clearTimeout(timers.get(id)); timers.delete(id) }
  change(againUploads(list(), ids)); pump()
}
export function againPicture(id: string) {
  const picture = list().find(upload => upload.id === id)?.picture
  if (picture) { set(id, { picture: { file: picture.file, is: 'waiting' } }); pump() }
}
/** Stops these. One that is just arriving can still arrive, and then says so. */
export function stopUploads(ids: string[]) {
  for (const upload of list().filter(entry => ids.includes(entry.id))) {
    const jobId = running.get(upload.id)
    if (jobId) void invoke(uploadRequest(upload, []).cancel, { jobId }).catch(() => {})
    else if (isBusy(upload) || upload.state.is === 'failed') set(upload.id, { state: { is: 'canceled' } })
  }
  pump()
}

let started = false
/** Goes on with what was left when the app closed. */
export async function startUploads() {
  if (started || !isTauri()) return
  started = true
  window.addEventListener('online', () => again(list().filter(upload => upload.state.is === 'failed' && upload.state.later === 'connection').map(upload => upload.id)))
  const waiting = list().filter(isBusy)
  if (waiting.length) {
    const there = await invoke<boolean[]>('youtube_files_exist', { paths: waiting.map(upload => upload.path) }).catch(() => null)
    waiting.forEach((upload, at) => { if (there && !there[at]) set(upload.id, { state: { is: 'failed', why: 'The video file is no longer there. Post it again to make a new one.', late: true } }) })
  }
  pump()
}
