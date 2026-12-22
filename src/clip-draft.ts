import { normalizeClip, validRange } from './clip.ts'
import type { Clip, Range } from './clip.ts'
import { clipReviewStatus } from './clip-review.ts'
import { normalizeDesignLayers } from './design-layers.ts'
import type { DesignLayer } from './design-layers.ts'
import type { TextOverlay } from './text-overlay.ts'
import type { CaptionCue, CaptionStyle, CaptionTrack } from './captions.ts'
import type { FramePosition, Framing } from './framing.ts'
import type { Format, Quality } from './preferences.ts'
import type { Music } from './music.ts'
import type { Bookends } from './bookends.ts'

export type VideoInfo = { path: string; name: string; duration: number; width: number; height: number; bytes: number; linked?: boolean; partial?: boolean; episodeUrl?: string; episodeProjectId?: string }

/** A Clips project as saved to localStorage and to the project's own file. */
export type Draft = {
  version: 2; /** The project this draft belongs to. */ projectId?: string; source: VideoInfo; range: Range; clips: Clip[]; sections: Range[]
  playhead?: number
  reviewClipId?: number | null
  keptRanges?: Range[]
  transcript?: { range: Range; cues: CaptionCue[] }[]
  format: Format; quality: Quality; framing: Framing; positions: Record<Format, FramePosition>
  captions: Record<string, CaptionTrack | undefined>; captionStyle: CaptionStyle | null
  design?: DesignLayer[]
  sharedDesign?: DesignLayer[]
  texts?: TextOverlay[]
  /** @deprecated v1.1.0 single-overlay draft format, read only for migration. */
  text?: TextOverlay | null
  music?: Music | null
  bookends?: Bookends
}

/**
 * Reads a saved draft. Unknown fields are kept as they are, so a field added later
 * survives a save made by an older build. Returns null for anything unreadable.
 */
export function parseDraft(raw: string | null): Draft | null {
  try {
    const saved = JSON.parse(raw ?? 'null')
    if ((saved?.version !== 1 && saved?.version !== 2) || typeof saved?.source?.path !== 'string') return null
    const length = saved.source.duration
    const clips = Array.isArray(saved.clips)
      ? saved.clips.map((clip: Clip) => {
        const normalized = Number.isFinite(length) ? normalizeClip(clip, length) : clip
        if (!normalized) return null
        const { text, texts, ...rest } = normalized
        return { ...rest, reviewStatus: clipReviewStatus(rest.reviewStatus), design: normalizeDesignLayers(normalized.design, texts ?? text) }
      }).filter(Boolean)
      : []
    const keptRanges = Array.isArray(saved.keptRanges) && saved.keptRanges.length
      && saved.keptRanges.every((part: Range) => validRange(part, length))
      ? saved.keptRanges
      : [{ start: 0, end: length }]
    return { ...saved, version: 2, clips, keptRanges }
  } catch {
    return null
  }
}
