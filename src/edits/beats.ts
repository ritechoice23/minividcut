import { invoke } from '@tauri-apps/api/core'
import { mediaById, type EditDocument, type Item } from '../edit-doc.ts'
import { detectBeats } from '../edit-analysis.ts'
import { cached, cacheKey } from '../edit-cache.ts'
import { sourceEnd, timelineAt } from '../edit-time.ts'

/** The beats of a sound on the timeline, in seconds of the edit. Measured once for each file. */
export async function beatsOf(doc: EditDocument, item: Item): Promise<number[]> {
  const media = item.kind === 'audio' ? mediaById(doc, item.media) : undefined
  if (item.kind !== 'audio' || !media) return []
  const found = await cached(localStorage, cacheKey('beats', media), async () => detectBeats(await invoke<number[]>('audio_peaks', { path: media.path, duration: media.duration, count: 4000 }), media.duration))
  return found.filter(at => at >= item.sourceStart && at < sourceEnd(item)).map(at => timelineAt(item, at))
}
