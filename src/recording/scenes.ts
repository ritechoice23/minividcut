import { emptyArrangement, exclude, include, includeArea, type Arrangement, type Preset } from './layout.ts'
import { includeWindows } from './windows.ts'
import { isPicture, isScreen } from './types.ts'
import type { Rect, Session, Source, Tile } from './types'

/** Landscape and portrait each keep their own arrangement of the same sources. */
export type Scenes = { landscape: Arrangement; portrait: Arrangement }

export const emptyScenes = (): Scenes => ({ landscape: emptyArrangement(), portrait: emptyArrangement() })

/** Whether a source in this session is a screen. A source that is not there counts as a camera. */
export const screenIn = (session: Pick<Session, 'sources'>) => (id: string) => isScreen(session.sources.find(source => source.id === id)?.kind ?? 'camera')

/**
 * When the window was reloaded while the session kept going, the layouts that show what it is
 * drawing, and the picture to select. Null when there is nothing to take over.
 */
export function adoptedScenes(current: Session): { scenes: Scenes; selected: string | null } | null {
  const adopted = current.sources.some(source => isPicture(source.kind)) || current.phase !== 'setup'
  if (!adopted) return null
  const tiles = current.scene.tiles
  const shown = tiles.map(tile => tile.source)
  const framing = Object.fromEntries(tiles.map(({ source, crop, zoom, panX, panY, fit, mirror }) => [source, { crop, zoom, panX, panY, fit, mirror }]))
  const restored = { ...emptyArrangement(), order: shown, framing }
  return {
    scenes: {
      landscape: { ...restored, manual: !current.output.portrait && tiles.length ? tiles : null },
      portrait: { ...restored, manual: current.output.portrait && tiles.length ? tiles : null },
    },
    selected: shown[0] ?? null,
  }
}

/** Puts a new picture into both layouts, each with its own preferred preset. */
export const withPicture = (all: Scenes, id: string, screen: (id: string) => boolean, presets: { landscape: Preset; portrait: Preset }): Scenes => ({
  landscape: include(all.landscape, id, false, screen, presets.landscape),
  portrait: include(all.portrait, id, true, screen, presets.portrait),
})

/** Puts windows chosen in Windows mode into both layouts, in the order they were ticked. */
export const withWindows = (all: Scenes, ids: string[], screen: (id: string) => boolean): Scenes => ({
  landscape: includeWindows(all.landscape, ids, false, screen), portrait: includeWindows(all.portrait, ids, true, screen),
})

/** Puts a screen area into both layouts with the region that was approved for it. */
export const withArea = (all: Scenes, id: string, screen: (id: string) => boolean, crop: Rect): Scenes => ({
  landscape: includeArea(all.landscape, id, false, screen, crop),
  portrait: includeArea(all.portrait, id, true, screen, crop),
})

/** A source that leaves, leaves both orientations. */
export const withoutSources = (all: Scenes, ids: string[]): Scenes => ({ landscape: ids.reduce(exclude, all.landscape), portrait: ids.reduce(exclude, all.portrait) })

/** The sources a reply added for windows ticked in Windows mode, in the order they were ticked. */
export const addedWindows = (next: Session, keys: string[], before: Pick<Source, 'id'>[]) => keys
  .map(key => next.sources.find(source => source.deviceId === key && !before.some(old => old.id === source.id))?.id)
  .filter((id): id is string => Boolean(id))

/** The shape of a tile as width over height in output pixels, or null when the source is not shown. */
export function tileSpace(tiles: Tile[], id: string, portrait: boolean) {
  const tile = tiles.find(item => item.source === id)
  return tile ? tile.rect.w * (portrait ? 9 : 16) / (tile.rect.h * (portrait ? 16 : 9)) : null
}
