// Files and sounds an assistant may bring into an edit: the app's own logo, the free music library,
// and a fresh listen to a recording.

import { Channel, invoke } from '@tauri-apps/api/core'
import type { CaptionCue } from '../captions.ts'
import { withSpeech } from '../clips/speech-queue.ts'
import type { Media } from '../edit-doc.ts'
import type { HandoffFile } from '../edit-handoff.ts'
import type { BrandFiles, FoundTrack } from './extras.ts'
import type { SoundKind } from './worker.ts'

const probe = (path: string) => invoke<HandoffFile>('probe_media', { path })
const collectionOf = (kind: SoundKind) => kind === 'effect' ? 'sfx' : 'music'

export async function brandFiles(): Promise<BrandFiles> {
  const { logo, backdrop } = await invoke<{ logo: string; backdrop: string }>('brand_files')
  const [mark, plain] = await Promise.all([probe(logo), probe(backdrop)])
  return { logo: { ...mark, name: 'MiniVidCut logo.png' }, backdrop: { ...plain, name: 'Dark backdrop.png' } }
}

export async function findMusic(words: string, kind: SoundKind, page: number): Promise<{ tracks: FoundTrack[]; more: boolean }> {
  const found = await invoke<{ tracks: FoundTrack[]; nextPage: number | null }>('search_kaino', { query: words, page, collection: collectionOf(kind), genre: null, progress: new Channel() })
  return { tracks: found.tracks, more: found.nextPage !== null }
}

export async function getMusic(id: string, kind: SoundKind): Promise<HandoffFile> {
  const collection = collectionOf(kind)
  const track = await invoke<FoundTrack>('download_kaino', { id, collection, progress: new Channel() })
  const path = await invoke<string>('open_music', { track: { kind: 'kaino', id: track.id, name: track.title, collection } })
  return { ...await probe(path), name: track.title }
}

export async function relisten(file: Media, start: number, seconds: number): Promise<string> {
  const cues = await withSpeech('edits', () => invoke<CaptionCue[]>('listen_again', { path: file.path, duration: file.duration, range: { start, end: Math.min(file.duration, start + seconds) } }))
  return cues.map(cue => cue.text.trim()).join(' ')
}
