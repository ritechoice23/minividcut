// Find and replace in the words of an edit: the captions people see and the transcript they read.

import type { EditDocument, Media } from './edit-doc.ts'
import { replaceInCues, type FindOptions } from './replace-words.ts'

/** The caption lines shown for a file: the translation in use, or what was heard. */
const shown = (media: Media) => media.translations?.find(entry => entry.language === media.language)

/** `only` is one place: a file, and the second in it where the words are said. `media` limits it to one file. */
export function replaceWords(doc: EditDocument, find: string, replacement: string, options: FindOptions & { only?: { media: string; at: number }; media?: string } = {}): { doc: EditDocument; count: number } {
  const { only, media: wanted = only?.media, ...how } = options
  let count = 0
  const media = doc.media.map(entry => {
    if (wanted && entry.id !== wanted) return entry
    const translation = shown(entry)
    const done = replaceInCues(translation?.cues ?? entry.transcript, find, replacement, { ...how, at: only?.at })
    if (!done.count) return entry
    count += done.count
    // Every language has the same lines, so a line that goes from one goes from all of them.
    const rest = <T,>(cues: readonly T[]) => cues.filter((_, line) => !done.gone.includes(line))
    return {
      ...entry,
      transcript: translation ? rest(entry.transcript) : done.cues,
      ...(entry.translations ? { translations: entry.translations.map(other => ({ ...other, cues: other === translation ? done.cues : rest(other.cues) })) } : {}),
    }
  })
  return count ? { doc: { ...doc, media, updatedAt: Date.now() }, count } : { doc, count }
}
