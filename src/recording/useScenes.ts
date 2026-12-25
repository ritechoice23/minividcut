import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import { latest, recorder } from './client'
import {
  arrange, capacity, cut, defaultFraming, exclude, expand, include, isFull, promote, PRESETS, prune, reframe, reorder, rounded, swap, turnFraming, whole, withPreset,
  type Arrangement, type Framing, type Preset,
} from './layout'
import type { Question } from './parts'
import { reason } from './prompts'
import { addedWindows, emptyScenes, screenIn, withArea, withoutSources, withPicture, withWindows, type Scenes } from './scenes'
import type { StageActions } from './Stage'
import type { Preferences } from './studio'
import { isScreen, type Rect, type Session, type Source, type Tile, type Turn } from './types'
import { isChosenWindow } from './windows'

/**
 * Where each picture goes, for landscape and portrait, and which picture is selected. Every change
 * to the current orientation goes through `commit`, which keeps the previous layout for Undo.
 */
export function useScenes({ sources, portrait, preferences, remember, ask }: {
  sources: Source[] | undefined; portrait: boolean
  preferences: Preferences; remember: (change: Partial<Preferences>) => void
  ask: (question: Question) => void
}) {
  const [scenes, setScenes] = useState<Scenes>(emptyScenes)
  const [selected, setSelected] = useState<string | null>(null)
  const [arranging, setPlacing] = useState(false)
  const [past, setPast] = useState<Arrangement[]>([])
  const side = portrait ? 'portrait' : 'landscape'
  const isScreenId = useCallback((id: string) => isScreen(sources?.find(source => source.id === id)?.kind ?? 'camera'), [sources])
  // A source that was removed leaves both orientations at once.
  const scene = useMemo(() => prune(scenes[side], id => Boolean(sources?.some(source => source.id === id))), [scenes, side, sources])
  const tiles = useMemo(() => arrange(scene, portrait, isScreenId), [scene, portrait, isScreenId])
  const shown = tiles.map(tile => tile.source)
  const framingOf = (id: string) => scene.framing[id] ?? defaultFraming(isScreenId(id))
  const cropped = (id: string) => !isFull(framingOf(id).crop)

  // A chosen window that was closed leaves the layout, which closes up, instead of a blank tile.
  const closedWindows = (sources ?? []).filter(source => isChosenWindow(source) && source.status === 'lost').map(source => source.id).join(' ')
  useEffect(() => {
    if (!closedWindows) return
    setScenes(all => withoutSources(all, closedWindows.split(' ')))
  }, [closedWindows])

  /** Applies one change to the layout and keeps the previous one for Undo. */
  const commit = (next: Arrangement, remembered = true) => {
    if (remembered) setPast(items => [...items.slice(-49), whole(scene)])
    setScenes(all => ({ ...all, [side]: next }))
  }
  // Placing by hand works on the whole layout, never on a source that is shown alone.
  const manual = (change: (tiles: Tile[]) => Tile[]) => {
    const layout = whole(scene)
    commit({ ...layout, manual: change(arrange(layout, portrait, isScreenId)) })
  }
  const back = () => { if (scene.alone) commit(whole(scene), false) }
  const setArranging = useCallback((on: boolean) => {
    if (on) setScenes(all => ({ ...all, [side]: whole(all[side]) }))
    setPlacing(on)
  }, [side])
  /** One click puts a source on screen by itself. Not kept for Undo: it changes nothing in the layout. */
  const showAlone = (id: string) => {
    setPlacing(false)
    setSelected(id)
    const next = cut(scene, id)
    if (next !== scene) commit(next, false)
  }
  /** Shows or hides a source in the current orientation, making room for it when the preset is full. */
  const toggle = (id: string) => {
    if (shown.includes(id)) commit(exclude(scene, id))
    else if (scene.alone) { showAlone(id); return }
    else if (scene.order.includes(id) || tiles.length >= capacity(scene.preset)) commit(promote(scene, id))
    else commit(include(scene, id, portrait, isScreenId))
    setSelected(id)
  }
  /** A region belongs to the source, so both orientations get it. The rest is kept for each. */
  const reframeSource = (id: string, change: Partial<Framing>) => {
    commit(reframe(scene, id, change, isScreenId(id)), 'crop' in change)
    const { crop } = change
    const other = portrait ? 'landscape' : 'portrait'
    if (crop && isScreenId(id)) setPast([])
    if (crop) setScenes(all => ({ ...all, [other]: reframe(all[other], id, { crop, zoom: 1, panX: .5, panY: .5 }, isScreenId(id)) }))
  }
  const choose = (preset: Preset) => {
    const apply = () => {
      commit(withPreset(scene, preset))
      if (preset !== 'solo') remember({ presets: { ...preferences.presets, [side]: preset } })
    }
    if (!scene.manual) { apply(); return }
    ask({
      title: 'Replace your arrangement?', body: 'You placed these pictures by hand. A layout puts them back in its own places. Undo brings yours back.',
      actions: [{ label: 'Keep mine', run: () => {} }, { label: 'Replace', primary: true, run: apply }],
    })
  }
  // From Solo, the way back is to the layout that was last used with several pictures.
  const wide = scene.preset === 'solo' && !scene.manual ? preferences.presets[side] : scene.preset
  const layoutName = scene.manual ? 'My arrangement' : PRESETS.find(item => item.id === wide)!.label
  const expandSource = (id: string) => { setSelected(id); manual(items => expand(items, id)) }

  const actions = {
    choose, alone: showAlone, layout: () => { if (scene.alone) back(); else if (!scene.manual && scene.preset !== wide) choose(wide) },
    swap: () => commit(swap(scene), !scene.alone), select: setSelected, hide: toggle,
    place: (next, first) => commit({ ...whole(scene), manual: next }, first),
    // Placing the picture belongs to the source, and each orientation keeps its own.
    pan: (id, panX, panY, first) => commit(reframe(scene, id, { panX, panY }, isScreenId(id)), first),
    expand: expandSource,
    undo: () => {
      const last = past.at(-1)
      if (!last) return
      setPast(items => items.slice(0, -1))
      commit(last, false)
    },
    reset: () => commit({ ...whole(scene), manual: null }),
    raise: (id, forward) => manual(items => reorder(items, id, forward)),
    round: (id, circle) => manual(items => items.map(tile => tile.source === id ? rounded(tile, circle, portrait) : tile)),
  } satisfies Partial<StageActions>

  return {
    /** A single source fills the frame, in Solo or on its own over another layout. */
    single: Boolean(scene.alone) || (scene.preset === 'solo' && !scene.manual), layoutName, arranging, setArranging,
    selected, setSelected, scene, tiles, shown, isScreenId, framingOf, cropped, canUndo: past.length > 0,
    commit, toggle, reframeSource, actions,
    /** Forgets every earlier layout, after a change Undo could not take back cleanly. */
    forgetUndo: () => setPast([]),
    /** Turns the chosen region along with its picture, in both orientations. */
    turnRegion: (id: string, degrees: Turn) => {
      if (cropped(id)) setPast([])
      setScenes(all => ({ landscape: turnFraming(all.landscape, id, degrees), portrait: turnFraming(all.portrait, id, degrees) }))
    },
    /** Shows what a session that kept going while the window reloaded is drawing. */
    adopt: (next: Scenes, first: string | null) => { setScenes(next); setSelected(first) },
    /** Puts a new picture into both layouts and selects it. */
    addPicture: (next: Session, id: string) => {
      setPast([])
      setScenes(all => withPicture(all, id, screenIn(next), preferences.presets))
      setSelected(id)
    },
    /** Puts windows added in Windows mode into both layouts, in the order they were ticked. */
    addWindows: (next: Session, keys: string[], before: Source[]) => {
      const ids = addedWindows(next, keys, before)
      if (!ids.length) return
      setPast([])
      setScenes(all => withWindows(all, ids, screenIn(next)))
      setSelected(ids[0])
    },
    /** Puts a screen area into both layouts once its region is approved. */
    addArea: (id: string, crop: Rect) => {
      setScenes(all => withArea(all, id, isScreenId, crop))
      setSelected(id)
    },
    drop: (id: string) => setScenes(all => withoutSources(all, [id])),
  }
}

/**
 * Sends the layout to the recording whenever it changes, newest first, and keeps what the recording
 * last confirmed it is drawing. A hidden source stays "Hiding…" until it leaves that.
 */
export function useSceneSync({ ready, tiles, shown, accept, setError, revision }: {
  ready: boolean; tiles: Tile[]; shown: string[]
  accept: (next: Session) => void; setError: (problem: string) => void; revision: RefObject<number>
}) {
  const [applied, setApplied] = useState<string[] | null>(null)
  const hiding = applied ? applied.filter(id => !shown.includes(id)) : []
  const sendScene = useMemo(() => latest(async (next: Tile[]) => {
    try {
      accept(await recorder.scene(++revision.current, next))
      // The recording now draws exactly these, so anything left out of them is gone from the picture.
      setApplied(next.map(tile => tile.source))
    } catch (problem) { setError(reason(problem)) }
  }), [accept, setError, revision])
  const tilesText = JSON.stringify(tiles)
  useEffect(() => { if (ready) void sendScene(JSON.parse(tilesText) as Tile[]) }, [ready, sendScene, tilesText])
  return hiding
}
