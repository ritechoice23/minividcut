import { captionsForKept, DEFAULT_CAPTION_STYLE, timedWords, type CaptionCue } from './captions.ts'
import { clipSegments, keptParts, type Clip, type Range } from './clip.ts'
import {
  addMedia,
  newEdit,
  placeMedia,
  freshId,
  type EditDocument,
  type EditFormat,
  type Media,
  type Transition,
} from './edit-doc.ts'
import { buildCompositionPlan, type PlanLayer } from './sequence-plan.ts'
import { DEFAULT_FADE_SECONDS, type Music } from './music.ts'
import type { Bookends } from './bookends.ts'
import type { DesignLayer } from './design-layers.ts'
import { readColor } from './clip-color.ts'
import { clipRate } from './clip-speed.ts'
import { setProps } from './edit-render.ts'
import { setLook } from './edit-workspace.ts'

export type HandoffFile = Omit<Media, 'transcript' | 'id'>
type Extras = {
  design: DesignLayer[]
  bookends: Bookends
  files: Map<string, HandoffFile>
  music?: { file: HandoffFile; mix: Music }
}

/** Carries the clip's colour onto its footage, where Edits shows the same look and sliders. */
export function withClipColor(doc: EditDocument, clip: Clip): EditDocument {
  const color = readColor(clip.color)
  const footage = doc.items[0]
  if (!color || footage?.kind !== 'clip') return doc
  const { look = '', ...adjust } = color
  return setProps(setLook(doc, footage.id, look), footage.id, adjust)
}

/** Resolve references up front so a missing file never silently produces a partial edit. */
export async function resolveExtras(
  source: string,
  design: DesignLayer[],
  bookends: Bookends,
  music: Music | null,
  probe: (path: string) => Promise<HandoffFile>,
  openMusic: (music: Music) => Promise<string>,
): Promise<Extras> {
  const files = new Map<string, HandoffFile>()
  for (const end of [bookends.intro, bookends.outro]) {
    if (!end || files.has(end.path)) continue
    if (end.path === source) throw Error('Choose a separate intro or outro file before opening this short in Edits.')
    try {
      const file = await probe(end.path)
      if (file.kind === 'audio' || !(file.duration > 0)) throw Error()
      files.set(end.path, { ...file, name: end.name || file.name })
    } catch {
      throw Error('Reconnect “' + end.name + '” in Clips before opening this short in Edits.')
    }
  }
  if (!music) return { design, bookends, files }
  try {
    const file = await probe(await openMusic(music))
    if (file.kind !== 'audio' || !(file.duration > 0)) throw Error()
    const name = music.track.kind === 'library' ? file.name : music.track.name
    return { design, bookends, files, music: { file: { ...file, name }, mix: music } }
  } catch {
    throw Error('Reconnect or download the music in Clips before opening this short in Edits.')
  }
}

function transition(layer: PlanLayer | null): Transition | undefined {
  return layer?.overlap ? { kind: layer.transition === 'slide' ? 'push' : 'crossfade', length: layer.overlap } : undefined
}

/** Use the same ranges for the encoder and the word clock, including ripple deletes. */
export function prepareHandoff(clip: Clip, kept: readonly Range[] | null, duration: number, transcript: CaptionCue[]) {
  const parts = kept ? keptParts(clip, kept, duration) : clipSegments(clip)
  if (!parts.length) return null
  const track = clip.captions ?? { cues: transcript, style: DEFAULT_CAPTION_STYLE }
  // A corrected line may still have the original recognition tokens. Edits reads those tokens directly.
  const cues = (captionsForKept(track, parts)?.cues ?? []).map((cue) =>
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
  return { parts, cues, caption, rate: clipRate(clip) }
}

export function editFromShort(
  input: { id: string; name: string; now: number },
  format: EditFormat,
  short: { path: string; duration: number; width: number; height: number },
  selection: NonNullable<ReturnType<typeof prepareHandoff>>,
  extras: Extras = { design: [], bookends: {}, files: new Map() },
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
  const footage = placed.doc.items[0]
  if (footage.kind !== 'clip') throw Error('Expected a video.')
  // The file holds the footage at normal speed. Its speed is set on the timeline, where it can still be changed.
  const { rate } = selection
  const main = { ...footage, length: footage.length / rate }
  const plan = buildCompositionPlan({
    path,
    format,
    range: { start: 0, end: main.length },
    framing: 'fit',
    position: { x: 50, y: 50 },
    bookends: extras.bookends,
    music: null,
    musicPath: '',
    muted: false,
    media: Object.fromEntries(
      [...extras.files].map(([key, file]) => [key, { image: file.kind === 'image', duration: file.duration }]),
    ),
  })
  const start = plan.main.start
  const intro = plan.intro?.overlap ?? 0
  const outro = plan.outro?.overlap ?? 0
  const props = {
    ...(rate !== 1 ? { rate } : {}),
    ...(selection.cues.length ? { caption: selection.caption } : {}),
    ...(intro ? { fadeIn: intro } : {}),
    ...(outro ? { fadeOut: outro } : {}),
  }
  let next: EditDocument = {
    ...placed.doc,
    items: [
      {
        ...main,
        start,
        ...(Object.keys(props).length ? { props } : {}),
        ...(intro ? { transition: transition(plan.intro) } : {}),
        ...(extras.design.length
          ? { design: extras.design.map((layer, index) => ({ ...layer, id: 'layer-' + index })) }
          : {}),
      },
    ],
  }
  // Overlapping bookends need distinct tracks so both pictures and both sounds keep playing.
  for (const [name, layer] of [
    ['Intro', plan.intro],
    ['Outro', plan.outro],
  ] as const) {
    if (!layer) continue
    const file = extras.files.get(layer.path)!
    const added = addMedia(next, file)
    if (!added) throw Error('Could not add the ' + name.toLowerCase())
    const first = name === 'Intro'
    const track = { id: first ? 't2' : 't3', name }
    const frame = format === 'portrait' ? 9 / 16 : 16 / 9
    const ratio = file.width / file.height / frame
    const position = layer.position ?? { x: 50, y: 50 }
    const props = {
      fit: true,
      x: (position.x - 50) * (1 - Math.min(1, ratio)),
      y: (position.y - 50) * (1 - Math.min(1, 1 / ratio)),
      ...(first ? { fadeOut: intro } : { fadeIn: outro }),
    }
    const base = {
      id: freshId(next),
      media: added.id,
      track: track.id,
      start: layer.start,
      length: layer.length,
      effects: [],
      props,
      ...(!first && outro ? { transition: transition(layer) } : {}),
    }
    next = {
      ...added.doc,
      tracks: first ? [track, ...next.tracks] : [...next.tracks, track],
      items: [...next.items, layer.image ? { ...base, kind: 'image' } : { ...base, kind: 'clip', sourceStart: 0 }],
    }
  }
  if (extras.music) {
    const { file, mix } = extras.music
    const added = addMedia(next, file)
    if (!added) throw Error('Could not add the music.')
    const fade = mix.fade ? Math.min(DEFAULT_FADE_SECONDS, main.length / 3) : 0
    const gain = mix.volume > 0 ? Math.max(-60, Math.min(0, 20 * Math.log10(mix.volume / 100))) : -60
    // A clip's own sound also occupies its audio row. Keep music selectable and independently mutable.
    const musicTrack = { id: 't4', name: 'Music' }
    next = {
      ...added.doc,
      tracks: next.tracks.flatMap(track => track.id === main.track ? [musicTrack, track] : [track]),
      items: [
        ...next.items,
        {
          kind: 'audio',
          id: freshId(next),
          track: musicTrack.id,
          media: added.id,
          start,
          length: main.length,
          sourceStart: Math.max(0, mix.start ?? 0) % file.duration,
          loop: true,
          props: { gain, fadeIn: fade, fadeOut: fade },
        },
      ],
    }
  }
  return next
}
