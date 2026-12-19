import { include, promote, type Arrangement } from './layout.ts'
import type { Source } from './types'

/** A window that could be shared in Windows mode. Nothing is captured until it is ticked. */
export type ShareableWindow = {
  key: string; title: string; app: string; minimized: boolean
  /** A small picture of it as a data URL, or null when the window would not draw itself. */
  picture: string | null
  /** The app's icon as a data URL, for a window with no picture. */
  icon?: string | null
  /** Already in this session. */
  added: boolean
}

/** Picked in Windows mode, so it follows focus. One shared through the system picker never does. */
export const isChosenWindow = (source: Pick<Source, 'kind' | 'deviceId'> | undefined) => source?.kind === 'window' && source.deviceId !== ''

/** The studio shows up to this many pictures, windows and cameras together. */
export const MAX_PICTURES = 4

/**
 * Puts windows chosen together into the frame, the first one ticked in the main place. Two or
 * more windows use main plus small, because a corner inset is too small to read a window.
 */
export function includeWindows(arrangement: Arrangement, ids: string[], portrait: boolean, isScreen: (id: string) => boolean): Arrangement {
  // A screen always goes to the front, so adding them last to first leaves the first in front.
  let next = [...ids].reverse().reduce((scene, id) => include(scene, id, portrait, isScreen), arrangement)
  if (!next.manual && next.order.filter(isScreen).length >= 2 && (next.preset === 'solo' || next.preset === 'pip')) next = { ...next, preset: 'spotlight' }
  return next
}

/**
 * Brings the window that has the keyboard to the main place. A layout set by hand keeps its
 * places: the focused picture trades places with the largest one.
 */
export function follow(arrangement: Arrangement, id: string): Arrangement {
  if (!arrangement.order.includes(id)) return arrangement
  if (!arrangement.manual) return arrangement.order[0] === id ? arrangement : promote(arrangement, id)
  const tiles = arrangement.manual
  const at = tiles.findIndex(tile => tile.source === id)
  if (at < 0) return arrangement
  const area = (index: number) => tiles[index].rect.w * tiles[index].rect.h
  const main = tiles.reduce((best, _, index) => area(index) > area(best) ? index : best, 0)
  if (main === at || area(main) <= area(at)) return arrangement
  const manual = tiles.map((tile, index) => {
    const place = index === at ? tiles[main] : index === main ? tiles[at] : null
    return place ? { ...tile, rect: place.rect, circle: place.circle, border: place.border } : tile
  })
  return { ...arrangement, manual }
}
