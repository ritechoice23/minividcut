// Find and replace in the words of an edit: the captions people see and the transcript they read.

import { fixCue, type EditDocument, type Media } from './edit-doc.ts'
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

/** Writes one caption line differently, in the language in use. A line keeps its time; an empty text changes nothing. */
export function writeLine(doc: EditDocument, mediaId: string, line: number, text: string): EditDocument {
  const media = doc.media.find(entry => entry.id === mediaId)
  const translation = media && shown(media)
  const cues = translation?.cues ?? media?.transcript
  const cue = cues?.[line]
  const words = text.replace(/\s+/g, ' ').trim()
  if (!media || !cues || !cue || !words || words === cue.text) return doc
  const written = fixCue({ ...doc, media: [{ ...media, transcript: [cue] }] }, mediaId, cue, words).media[0].transcript[0]
  const next = cues.map((entry, at) => at === line ? written : entry)
  return { ...doc, updatedAt: Date.now(), media: doc.media.map(entry => entry !== media ? entry : translation
    ? { ...entry, translations: entry.translations!.map(other => other === translation ? { ...other, cues: next } : other) }
    : { ...entry, transcript: next }) }
}

/** Takes one line out of the captions, in every language. What was said stays in the sound. */
export function dropLine(doc: EditDocument, mediaId: string, line: number): EditDocument {
  const rest = <T,>(cues: readonly T[]) => cues.filter((_, at) => at !== line)
  if (!doc.media.find(entry => entry.id === mediaId)?.transcript[line]) return doc
  return { ...doc, updatedAt: Date.now(), media: doc.media.map(entry => entry.id !== mediaId ? entry : {
    ...entry, transcript: rest(entry.transcript),
    ...(entry.translations ? { translations: entry.translations.map(other => ({ ...other, cues: rest(other.cues) })) } : {}),
  }) }
}
