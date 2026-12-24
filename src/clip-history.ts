import type { Bookends } from './bookends.ts'
import type { CaptionCue, CaptionTrack } from './captions.ts'
import type { Clip, Range } from './clip.ts'
import type { DesignLayer } from './design-layers.ts'
import type { FramePosition, Framing } from './framing.ts'
import type { Music } from './music.ts'
import type { Format } from './preferences.ts'
import type { Mark } from './shared/marks.ts'

export type HeardBatch = { range: Range; cues: CaptionCue[] }

/** One undo step in Clips: the edited state, not playback. */
export type EditSnapshot = {
  range: Range; clips: Clip[]; sections: Range[]; keptRanges: Range[]
  draftCaptions: Record<string, CaptionTrack | undefined>
  draftDesign: DesignLayer[]
  sharedDesign: DesignLayer[]
  marks: Mark[]
  /** Music and intro or outro for the whole project; a clip's own are part of `clips`. */
  projectMusic: Music | null
  projectBookends: Bookends
  selectedDesignId: string | null
  selectedId: number | null; reviewIndex: number | null; reviewClipId: number | null
  /** What the speech engine heard, kept only when the edit changes its wording. */
  heard?: HeardBatch[]
  frame?: { framing: Framing; positions: Record<Format, FramePosition> }
}
