// What a Clips export makes: which clips go in the batch, and each one as the export command takes it.
// Running the export (folders, overlays, progress, uploads) stays with the screen that starts it.
import { captionsForKept } from '../captions.ts'
import { clipSegments, keptDuration, validRange, type Clip, type Range } from '../clip.ts'
import type { CaptionTrack } from '../captions.ts'
import type { DesignLayer } from '../design-layers.ts'
import { prepareClipExport } from '../clip-export.ts'
import { clipRate } from '../clip-speed.ts'
import { colorSteps } from '../clip-color.ts'
import { effectiveBookends, type Bookends } from '../bookends.ts'
import { effectiveMusic, type Music } from '../music.ts'
import { exportFileName, type Preferences } from '../preferences.ts'
import type { PreparedClip } from './prepared-clip.ts'

export type ExportBatchInput = {
  /** Every clip in the project; with none, the whole range or edited video is exported. */
  clips: Clip[]
  /** The clips chosen for this export. */
  picked: Clip[]
  /** With no clips, whether the whole range should be exported. */
  includeWhole: boolean
  /** The parts of the video still kept after deletions. */
  keptRanges: Range[]
  /** Footage has been deleted from the video. */
  hasKeptEdit: boolean
  duration: number
  range: Range
  /** Captions on the range as it is shown, and as drafted before deletions. */
  activeCaptions: CaptionTrack | undefined
  rangeCaptions: CaptionTrack | undefined
  design: DesignLayer[] | undefined
}

export type PlannedExport = {
  batch: Clip[]
  /** Clips that were entirely inside deleted video, by title. */
  skipped: string[]
  /** One file made of several ranges joined together, rather than one file per range. */
  joined: (clip: Clip) => boolean
}

/** The clips one export makes, or null when there is nothing valid to make. */
export function planExportBatch(input: ExportBatchInput): PlannedExport | null {
  const { clips, keptRanges, hasKeptEdit, duration } = input
  // A ripple-deleted video is one edited timeline, not a set of separate
  // clips. Export it as a single file containing every kept range.
  const editedClip: Clip = {
    id: 0,
    start: 0,
    end: keptDuration(keptRanges),
    segments: keptRanges.map(part => ({ ...part })),
    title: 'Edited video',
    captions: captionsForKept(input.rangeCaptions, keptRanges),
    design: input.design,
  }
  // Footage deleted from the video is left out of the clips too. A clip with a deletion in the
  // middle closes up into one file, with its captions moved along, like the edited video does.
  const closedUp = new Set<number>()
  const skipped: string[] = []
  const fromClips: Clip[] = input.picked.flatMap(clip => {
    const prepared = prepareClipExport(clip, keptRanges, duration, hasKeptEdit)
    if (!prepared) { skipped.push(clip.title || 'A clip'); return [] }
    if (prepared.joined) closedUp.add(clip.id)
    return [prepared.clip]
  })
  const batch: Clip[] = clips.length ? fromClips
    : input.includeWhole ? [hasKeptEdit ? editedClip : { ...input.range, id: 0, captions: input.activeCaptions, design: input.design }] : []
  if (!batch.length) return null
  if (!batch.every(clip => validRange(clip, duration))) return null
  return { batch, skipped, joined: clip => (hasKeptEdit && !clips.length && clip.id === 0) || closedUp.has(clip.id) }
}

/** The notice for clips left out of an export, or empty when none were. */
export function skippedNotice(skipped: string[]): string {
  if (!skipped.length) return ''
  const one = skipped.length === 1
  return `${skipped.join(', ')} ${one ? 'is' : 'are'} entirely inside deleted video, so ${one ? 'it was' : 'they were'} left out.`
}

export type PrepareContext = {
  clips: Clip[]
  projectMusic: Music | null
  projectBookends: Bookends
  fileNameParts: Preferences['fileNameParts']
  /** The source video's name, without its extension. */
  baseName: string
}

/** One clip as `export_clips` takes it, once its caption and design pictures are made. */
export function prepareExportClip(clip: Clip, overlays: { captionOverlay?: string; designOverlay?: string },
  joined: boolean, context: PrepareContext): PreparedClip {
  const ends = effectiveBookends(context.projectBookends, clip.bookends)
  const music = effectiveMusic(context.projectMusic, clip.music)
  return {
    start: clip.start, end: clip.end,
    title: exportFileName(context.fileNameParts, {
      title: clip.title, video: context.baseName,
      number: Math.max(0, context.clips.findIndex(item => item.id === clip.id)) + 1,
    }),
    ...overlays,
    music: music ?? null,
    bookends: ends,
    segments: joined ? clipSegments(clip).map(part => ({ ...part })) : undefined,
    ...(clipRate(clip) !== 1 ? { rate: clipRate(clip) } : {}), color: colorSteps(clip),
  }
}
