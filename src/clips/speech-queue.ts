import { invoke } from '@tauri-apps/api/core'

/**
 * The speech engine transcribes one range at a time. Captions, titles, Find Clips,
 * the timeline transcript and the Edits tab share it through one queue, one short
 * request each, so they take turns instead of refusing to start.
 */
export type SpeechQueue = {
  /** Runs `work` once every earlier request has finished, failed or not. */
  run: <T>(owner: string, work: () => Promise<T>) => Promise<T>
  /** Who is using the engine now, or null. */
  owner: () => string | null
}

export function createSpeechQueue(): SpeechQueue {
  let tail: Promise<unknown> = Promise.resolve()
  let current: string | null = null
  return {
    run<T>(owner: string, work: () => Promise<T>) {
      const turn = tail.then(async () => {
        current = owner
        try { return await work() } finally { current = null }
      })
      tail = turn.catch(() => {})
      return turn
    },
    owner: () => current,
  }
}

/** The app's one speech queue: captions, titles, Find Clips, the timeline transcript and Edits share it. */
export const speech = createSpeechQueue()

/** Runs one speech request in its turn, under the name of the feature asking. */
export function withSpeech<T>(owner: string, work: () => Promise<T>) {
  return speech.run(owner, work)
}

/** Stops the request running now, if it belongs to this feature. */
export function cancelSpeech(owner: string) {
  if (speech.owner() === owner) void invoke('cancel_captions').catch(() => {})
}
