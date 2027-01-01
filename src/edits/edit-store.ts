import { invoke, isTauri } from '@tauri-apps/api/core'
import { editFileId, mediaById, type EditDocument, type MediaKind } from '../edit-doc.ts'
import { played } from '../edit-time.ts'
import { editStorage } from '../edit-storage.ts'
import type { Props } from '../edit-properties'

/** What the backend's `probe_media` reports about a file. */
export type MediaInfo = { kind: MediaKind; path: string; name: string; duration: number; width: number; height: number; bytes: number; modified: number }

const EDIT_KEY = (id: string) => `minividcut.edit.${id}`

/** Where edits are kept: project files in the desktop app, local storage in a browser. */
export const store = editStorage({
  async write(id, json) {
    if (isTauri()) await invoke('project_save', { id: editFileId(id), json })
    else localStorage.setItem(EDIT_KEY(id), json)
  },
  async read(id: string) {
    const raw = isTauri() ? await invoke<string | null>('project_load', { id: editFileId(id) }) : localStorage.getItem(EDIT_KEY(id))
    return raw
  },
  async remove(id: string) {
    if (isTauri()) await invoke('project_delete', { id: editFileId(id) })
    else localStorage.removeItem(EDIT_KEY(id))
  },
})

/** The ids of every edit kept on this machine, whether or not the list knows of it. */
export const savedEditIds = async () => isTauri()
  ? await invoke<string[]>('edit_ids')
  : Object.keys(localStorage).filter(k => k.startsWith(EDIT_KEY('')) && !k.endsWith('-v2')).map(k => k.slice(EDIT_KEY('').length))

/** Plays a few seconds of an item's sound the way an export would make it, so noise reduction can be heard first. */
let audition: HTMLAudioElement | undefined
export async function hearItem(doc: EditDocument, item: { kind: string; media?: string; start: number; length: number; sourceStart?: number; props?: Props }, time: number, enhance: boolean) {
  const media = item.media ? mediaById(doc, item.media) : undefined
  if (!media) throw Error('The file for this item is missing. Relink it first.')
  const into = Math.min(Math.max(0, time - item.start), Math.max(0, item.length - 0.5))
  const local = (item.sourceStart ?? 0) + played(item.props, into)
  const start = 'loop' in item && item.loop ? local % media.duration : local
  const seconds = Math.min(6, Math.max(0.5, played(item.props, item.length) - played(item.props, into)))
  const bytes = await invoke<ArrayBuffer>('edit_audition', { path: media.path, start, seconds, enhance: enhance && (!!item.props?.enhance || !item.props?.studio), noise: item.props?.noise ?? null, studio: enhance && !!item.props?.studio })
  await playSound(bytes)
}
/** Ends what playSound plays. */
export const hush = () => audition?.pause()
/** Plays a WAV in place of the one before it. */
export async function playSound(bytes: ArrayBuffer) {
  audition?.pause()
  if (audition) URL.revokeObjectURL(audition.src)
  const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
  audition = new Audio(url)
  audition.onended = () => URL.revokeObjectURL(url)
  await audition.play()
}
