// The person's own styles. In the desktop app each is a folder with its files; in a browser, which
// has no folders, they stay in the window's storage, where every style was kept until 2.9.

import { invoke, isTauri } from '@tauri-apps/api/core'
import { create } from 'zustand'
import { provideStyles, readStyle, styleFiles, writeStyle, type Recipe } from '../edit-styles.ts'
import { styleFile } from './fixed.ts'

export const presetKey = 'minividcut.reference-styles.v1'
/** Set once every style of that storage was found again in the folder. The old copy is never removed. */
const movedKey = 'minividcut.styles.moved.v1'
export const MAX_PRESETS = 100
type Kept = { id: string; folder: string; json: string }
type Io = { list(): Promise<Kept[]>; save(id: string, json: string): Promise<Kept> }
const desktop: Io = { list: () => invoke<Kept[]>('styles_list'), save: (id, json) => invoke<Kept>('style_save', { id, json }) }

/** `undefined` until the folder has been read, and always in a browser. */
const useKept = create<{ list: Recipe[] | undefined; left: Record<string, string[]>; problem: string; saves: number }>(() => ({ list: undefined, left: {}, problem: '', saves: 0 }))

function read(kept: Kept): { recipe: Recipe; left: string[] } | null {
  try {
    const found = readStyle(JSON.parse(kept.json))
    return found && { ...found, recipe: { ...found.recipe, id: kept.id, folder: kept.folder } }
  } catch { return null }
}
/** The styles in the window's storage, newest first. */
export function storedPresets(): Recipe[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(presetKey) ?? '[]')
    return Array.isArray(list) ? list.flatMap((entry): Recipe[] => { const found = readStyle(entry); return found ? [found.recipe] : [] }).slice(0, MAX_PRESETS) : []
  } catch { return [] }
}
export const presets = (): Recipe[] => useKept.getState().list ?? storedPresets()
provideStyles(presets)
/** The same list, kept up to date on screen. */
export function usePresets(): Recipe[] {
  const list = useKept(state => state.list)
  // In a browser the list itself is not kept here, so a save has to say that it happened.
  useKept(state => state.saves)
  return list ?? storedPresets()
}
/** What could not be read in a style, in plain words. */
export const useLeftOut = (id?: string) => useKept(state => id ? state.left[id] : undefined)
export const useStylesProblem = () => useKept(state => state.problem)

/** Moves the styles of the window's storage into the folder, once. A style that is there already is not written again. */
export async function moveStyles(io: Io, storage: Pick<Storage, 'getItem' | 'setItem'>, old: readonly Recipe[], id: () => string): Promise<Kept[]> {
  let kept = await io.list()
  if (storage.getItem(movedKey)) return kept
  const names = () => new Set(kept.flatMap(entry => read(entry)?.recipe.name.toLowerCase() ?? []))
  const here = names()
  // The oldest first, so that the newest ends up on top as before.
  for (const recipe of [...old].reverse()) if (!here.has(recipe.name.toLowerCase())) { await io.save(id(), writeStyle(recipe)); here.add(recipe.name.toLowerCase()) }
  kept = await io.list()
  const found = names()
  // Only what was read back counts as moved. Otherwise the next start tries again.
  if (old.every(recipe => found.has(recipe.name.toLowerCase()))) storage.setItem(movedKey, '1')
  return kept
}

function take(kept: readonly Kept[]) {
  const all = kept.flatMap(entry => { const found = read(entry); return found ? [found] : [] })
  useKept.setState({ list: all.map(entry => entry.recipe), left: Object.fromEntries(all.filter(entry => entry.left.length).map(entry => [entry.recipe.id!, entry.left])), problem: '' })
}
export async function loadStyles(): Promise<void> {
  if (!isTauri()) return
  // Until this succeeds the styles of the window's storage are shown, so none seems lost.
  try { take(await moveStyles(desktop, localStorage, storedPresets(), () => crypto.randomUUID())) } catch (error) { useKept.setState({ problem: `Your styles folder could not be read. ${String(error)}` }) }
}

const write = (list: readonly Recipe[]) => localStorage.setItem(presetKey, JSON.stringify(list.slice(0, MAX_PRESETS).map(recipe => JSON.parse(writeStyle(recipe)))))
/** Keeps a style, in place of the one called `replaces` when it is given. Returns it with where it is kept. */
export async function keepStyle(recipe: Recipe, replaces?: string): Promise<Recipe> {
  const before = replaces === undefined ? undefined : presets().find(entry => entry.name === replaces)
  if (!before && presets().length >= MAX_PRESETS) throw Error(`You have ${MAX_PRESETS} styles of your own. Delete one first.`)
  if (!isTauri()) {
    try { write([recipe, ...storedPresets().filter(entry => entry.name !== replaces)]) } catch { throw Error('The style could not be saved on this computer.') }
    useKept.setState(state => ({ saves: state.saves + 1 }))
    return recipe
  }
  const kept = await desktop.save(before?.id ?? recipe.id ?? crypto.randomUUID(), writeStyle(recipe))
  take(await desktop.list())
  return { ...recipe, id: kept.id, folder: kept.folder }
}
export async function dropStyle(recipe: Recipe): Promise<void> {
  if (isTauri() && recipe.id) { await invoke('style_delete', { id: recipe.id }); take(await desktop.list()); return }
  write(storedPresets().filter(entry => entry.name !== recipe.name))
  useKept.setState(state => ({ saves: state.saves + 1 }))
}
/** A style to change without touching the one it came from, with its own copies of the files. */
export async function copyStyle(recipe: Recipe, name: string): Promise<Recipe> {
  const { id: _id, folder, ...rest } = recipe
  const files = styleFiles(recipe)
  if (!files.length || !folder || !isTauri()) return { ...rest, name }
  const id = crypto.randomUUID()
  let to = ''
  for (const file of files) to = (await addStyleFile(id, styleFile(folder, file))).path.replace(/[\\/]files[\\/][^\\/]+$/, '')
  return { ...rest, name, id, folder: to }
}
/** Copies a file into a style that is kept. Its name there may differ from the one it had. */
export const addStyleFile = (id: string, path: string) => invoke<{ name: string; path: string }>('style_add_file', { id, path })
export const exportStyle = (id: string, path: string) => invoke<void>('style_export', { id, path })
/** Brings in a shared style under a free name. */
export async function importStyle(path: string, taken: (name: string) => boolean): Promise<{ recipe: Recipe; left: string[] }> {
  const kept = await invoke<Kept>('style_import', { path, id: crypto.randomUUID() })
  const found = read(kept)
  if (!found) { await invoke('style_delete', { id: kept.id }).catch(() => {}); throw Error('This style is from a newer version of MiniVidCut, or it is not a style.') }
  let name = found.recipe.name
  for (let copy = 2; taken(name); copy++) name = `${found.recipe.name.slice(0, 54)} ${copy}`
  const recipe = { ...found.recipe, name }
  if (name !== found.recipe.name) await desktop.save(kept.id, writeStyle(recipe))
  take(await desktop.list())
  return { recipe, left: found.left }
}
