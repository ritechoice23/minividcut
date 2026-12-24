// Speaking a request, the part without a screen. The app's side is src-tauri/src/recording/ear.rs.

export type Heard =
  | { event: 'sound'; level: number; seconds: number }
  | { event: 'waiting' }
  | { event: 'silent'; name: string; others: string[] }
  | { event: 'ended'; message: string; kept: boolean }

export type Writing = 'waiting' | 'loading' | 'listening'

export const WRITING_TEXT: Record<Writing, string> = {
  waiting: 'Captions are being made. Your words come right after.',
  loading: 'Getting the speech model ready…',
  listening: 'Writing it down…',
}

/** What to say once it is written down. Nothing when all went well. */
export function dictationText({ words, silent, ended }: { words: string; silent: boolean; ended?: string }): string | undefined {
  if (words) return ended && `${ended} This is what I heard until then.`
  return silent ? 'No sound came from the microphone. Check that it isn’t muted, then try again.' : 'I didn’t catch any words. Try again, closer to the microphone.'
}

/** A voice is mostly quiet as a number. On this scale normal speech reaches the upper half of the meter. */
export const loudness = (level: number): number => level <= 0 ? 0 : Math.min(1, Math.max(0, 1 + Math.log10(level) / 2.5))

/** Puts spoken words after what is already there. `cut` when they did not all fit. */
export function addWords(text: string, words: string, limit: number): { text: string; cut: boolean } {
  const whole = `${text.trimEnd()}${text.trim() ? ' ' : ''}${words}`
  return whole.length <= limit ? { text: whole, cut: false } : { text: whole.slice(0, limit), cut: true }
}

const KEY = 'minividcut.dictation-microphone'
export const rememberedMicrophone = (): string | undefined => {
  try { return localStorage.getItem(KEY) || undefined } catch { return undefined }
}
export const rememberMicrophone = (name: string | undefined) => {
  try { if (name) localStorage.setItem(KEY, name) } catch { /* only a convenience */ }
}
