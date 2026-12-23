import type { Bookends } from '../bookends'
import type { Range } from '../clip'
import type { ColorStep } from '../clip-color'
import type { Music } from '../music'

/** One clip as the export command takes it. */
export type PreparedClip = {
  start: number; end: number; title?: string; captionOverlay?: string; designOverlay?: string
  music: (Music & { start?: number }) | null; bookends: Bookends
  segments?: Range[]; rate?: number; color: ColorStep[]
}
