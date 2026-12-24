// Listens to a recording once while the app is open: how loud it is, and where notes are held.
// Everything that shortens a video asks here first, so that singing is not taken for dead air.

import { invoke } from '@tauri-apps/api/core'
import type { CaptionCue } from './captions'
import { fingerprint } from './edit-cache.ts'
import { isClip, mediaById, type EditDocument, type Media } from './edit-doc.ts'
import { songsIn, type Heard } from './listening.ts'
import { wordsIn } from './tighten.ts'

type File = Pick<Media, 'path' | 'duration' | 'bytes' | 'modified'>
const measured = new Map<string, Promise<Uint8Array | undefined>>()

function once(command: 'sound_steps' | 'sound_notes', file: File, args: Record<string, unknown>): Promise<Uint8Array | undefined> {
  const key = `${command} ${fingerprint(file)}`
  let known = measured.get(key)
  if (!known) {
    known = invoke<ArrayBuffer>(command, { path: file.path, ...args }).then(bytes => new Uint8Array(bytes), () => { measured.delete(key); return undefined })
    if (measured.size >= 48) measured.delete(measured.keys().next().value!)
    measured.set(key, known)
  }
  return known
}

/** Loudness of a file every 20 ms, or nothing when it cannot be measured. */
export const loudnessSteps = (file: File) => once('sound_steps', file, { duration: file.duration })
/** Three bytes for every second of a file: see `songsIn`. */
export const heldNotes = (file: File) => once('sound_notes', file, { start: 0, seconds: Math.min(file.duration, 6 * 3600) })

/** What is known about the sound of a file, or nothing when it cannot be measured. */
export async function hearFile(file: File, cues: readonly CaptionCue[]): Promise<Heard | undefined> {
  const [steps, notes] = await Promise.all([loudnessSteps(file), heldNotes(file)])
  return steps?.length ? { steps, from: 0, songs: notes ? songsIn(notes, wordsIn(cues, { start: 0, end: Infinity })) : [] } : undefined
}

/** The same for every video with known words on the timeline. */
export async function hearEdit(doc: EditDocument): Promise<Map<string, Heard>> {
  const heard = new Map<string, Heard>()
  for (const id of new Set(doc.items.filter(isClip).map(clip => clip.media))) {
    const media = mediaById(doc, id)
    const found = media?.transcript.length ? await hearFile(media, media.transcript) : undefined
    if (found) heard.set(id, found)
  }
  return heard
}
