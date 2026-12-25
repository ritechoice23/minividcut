// What the Elements panel holds, found the same way by the person and by the assistant.

import { GRAPHICS } from './edit-graphics.ts'
import { stickers } from './edit-properties.ts'
import { SHAPES } from './edit-doc.ts'

export type ElementEntry = { name: string; tab: 'Graphics' | 'Shapes'; group: string; words: string; parts: readonly string[]; back?: boolean }

export const ELEMENTS: readonly ElementEntry[] = [
  ...GRAPHICS.map(({ name, group, words, parts, back }) => ({ name, tab: 'Graphics' as const, group, words, parts: Object.keys(parts), ...(back && { back }) })),
  ...stickers.map(name => ({ name, tab: 'Graphics' as const, group: 'Travel', words: 'sticker emoji trip', parts: [] })),
  ...SHAPES.map(({ label, family }) => ({ name: label, tab: 'Shapes' as const, group: family, words: 'shape', parts: [] })),
]

const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
/** Every word has to be found somewhere in an element's name, group or other words. */
export function findElements(query: string): ElementEntry[] {
  const wanted = plain(query).split(/\s+/).filter(Boolean).map(word => word.length > 3 ? word.replace(/s$/, '') : word)
  return ELEMENTS.filter(entry => { const all = plain(`${entry.name} ${entry.group} ${entry.words}`); return wanted.every(word => all.includes(word)) })
}
