// Opens a color file from the computer, for the person and for the assistant.

import { invoke } from '@tauri-apps/api/core'
import { isVisual, type EditDocument } from '../edit-doc.ts'
import { setProps } from '../edit-render.ts'
import { readCube, type TableUse } from './table.ts'

export const openColorFile = async (path: string): Promise<TableUse> => readCube(await invoke<string>('edit_read_cube', { path }), path)

/** Puts a color file on pictures, or takes it away, and leaves the rest of their grade as it is. */
export function withColorFile(doc: EditDocument, ids: readonly string[], table: TableUse | undefined, part: 'grade' | 'roomGrade' = 'grade'): EditDocument {
  return ids.reduce((now, id) => {
    const item = now.items.find(entry => entry.id === id)
    if (!item || !isVisual(item)) throw Error(`${id} is not footage or a picture.`)
    if (part === 'roomGrade' && !['own', 'blur'].includes(item.props?.behind?.with ?? '')) throw Error(`The background of ${id} has no colors of its own yet. Use remove-background with “own” first.`)
    const { table: _old, ...rest } = item.props?.[part] ?? {}
    const grade = { ...rest, ...(table ? { table } : {}) }
    return setProps(now, id, { [part]: Object.keys(grade).some(key => key !== 'amount') ? grade : undefined })
  }, doc)
}
