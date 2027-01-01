// Keeps how an edit looks as a style: its settings, copies of its pictures and fonts, and what its
// faces measure, so that a video filmed in other light can be brought back to the same look.

import { isTauri } from '@tauri-apps/api/core'
import { isVisual, type EditDocument } from '../edit-doc.ts'
import type { Recipe } from '../edit-styles.ts'
import { measureLook } from '../grade/sample.ts'
import { styleFromEdit, withFiles } from './from-edit.ts'
import { addStyleFile, keepStyle, presets } from './store.ts'

/** The style of an edit, ready to be looked at and saved. `unmatched` says why it cannot match faces, if so. */
export async function editAsStyle(doc: EditDocument, name: string): Promise<{ recipe: Recipe; unmatched?: string }> {
  const { recipe, files } = styleFromEdit(doc, name)
  let made = recipe, unmatched: string | undefined
  if (files.length) {
    if (!isTauri()) throw Error('This edit uses pictures or fonts of your own, which can be kept in a style in the desktop app.')
    const id = crypto.randomUUID(), names = new Map<string, string>()
    let folder = ''
    for (const file of files) { const added = await addStyleFile(id, file.path); names.set(file.file, added.name); folder = added.path.replace(/[\\/]files[\\/][^\\/]+$/, '') }
    made = { ...withFiles(recipe, names), id, folder }
  }
  try {
    const shots = doc.items.filter(item => isVisual(item) && item.kind === 'clip' && !item.props?.tuck && !item.by?.part.startsWith('fixed:')).sort((a, b) => b.length - a.length)
    const match = await measureLook(doc, shots[0].id)
    if (match.skin) made = { ...made, match }; else unmatched = 'no face was found.'
  } catch { unmatched = 'the faces could not be measured.' }
  return { recipe: made, ...(unmatched ? { unmatched } : {}) }
}
export async function keepEditAsStyle(doc: EditDocument, name: string) {
  const title = name.trim().slice(0, 60)
  if (!title) throw Error('Give the style a name.')
  if (presets().some(style => style.name.toLowerCase() === title.toLowerCase())) throw Error(`There is already a style called ${title}.`)
  const made = await editAsStyle(doc, title)
  return { ...made, recipe: await keepStyle(made.recipe) }
}
