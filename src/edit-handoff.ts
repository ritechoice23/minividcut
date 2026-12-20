import { captionsForKept, DEFAULT_CAPTION_STYLE, timedWords, type CaptionCue } from './captions.ts'
import { clipSegments, keptParts, type Clip, type Range } from './clip.ts'
import { addMedia, newEdit, placeMedia, type EditDocument, type EditFormat } from './edit-doc.ts'

/** Use the same ranges for the encoder and the word clock, including ripple deletes. */
export function prepareHandoff(clip: Clip, kept: readonly Range[] | null, duration: number, transcript: CaptionCue[]) {
  const parts = kept ? keptParts(clip, kept, duration) : clipSegments(clip)
  if (!parts.length) return null
  const track = clip.captions ?? { cues: transcript, style: DEFAULT_CAPTION_STYLE }
  // A corrected line may still have the original recognition tokens. Edits reads those tokens directly.
  const cues = (captionsForKept(track, parts)?.cues ?? []).map(cue =>
    cue.words?.length ? { ...cue, words: timedWords(cue) } : cue,
  )
  const { mode, preset } = track.style
  const caption =
    mode === 'word'
      ? 'Word by word'
      : mode === 'highlight'
        ? 'Highlight'
        : preset === 'boxed'
          ? 'Soft box'
          : preset === 'serif'
            ? 'Serif'
            : 'Minimal'
  return { parts, cues, caption }
}

export function editFromShort(
  input: { id: string; name: string; now: number },
  format: EditFormat,
  short: { path: string; duration: number; width: number; height: number },
  selection: NonNullable<ReturnType<typeof prepareHandoff>>,
): EditDocument {
  const doc = newEdit(input)
  const { path, duration, width, height } = short
  const media = addMedia(
    { ...doc, format },
    {
      kind: 'video',
      path,
      duration,
      width,
      height,
      name: doc.name + '.mp4',
      transcript: selection.cues,
    },
  )
  const placed = media && placeMedia(media.doc, media.id, { track: doc.tracks[0].id, start: 0 })
  if (!placed) throw new Error('The short could not be placed on the timeline.')
  if (!selection.cues.length) return placed.doc
  return { ...placed.doc, items: placed.doc.items.map((item) => ({ ...item, props: { caption: selection.caption } })) }
}
