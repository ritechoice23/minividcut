// Pointing at things in a request: “@talk.mp4”, “@shot 3”. The words stay readable in the box;
// what each one means is worked out from the edit when the request is sent.

import { isText, mediaById, type EditDocument } from './edit-doc.ts'
import { sceneList } from './edit-actions.ts'

export type Mention = { name: string; hint: string; means: string }
const MAX_SHOWN = 8
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

/** Everything in the edit that can be pointed at, under names no two things share. */
export function mentions(doc: EditDocument): Mention[] {
  const all: Mention[] = [
    ...doc.media.map(media => ({ name: media.name, hint: `${media.kind}, ${clock(media.duration)}`, means: `the file ${media.id}` })),
    ...sceneList(doc).map((item, at) => ({ name: `shot ${at + 1}`, hint: `${clock(item.start)} ${mediaById(doc, item.media)?.name ?? ''}`.trim(), means: `the item ${item.id}` })),
    ...doc.items.filter(isText).map(item => ({ name: `text ${item.text.replace(/\s+/g, ' ').trim().slice(0, 24)}`, hint: clock(item.start), means: `the item ${item.id}` })),
    ...(doc.markers ?? []).map(marker => ({ name: `marker ${marker.label || clock(marker.at)}`, hint: clock(marker.at), means: `the marker ${marker.id} at ${marker.at.toFixed(1)}s` })),
  ]
  const taken = new Map<string, number>()
  return all.map(entry => {
    const key = entry.name.toLowerCase()
    const times = (taken.get(key) ?? 0) + 1
    taken.set(key, times)
    return times === 1 ? entry : { ...entry, name: `${entry.name} (${times})` }
  })
}

/** What is being typed after an “@”, or null when nothing is being pointed at. */
export function mentionQuery(text: string, caret: number): { from: number; query: string } | null {
  const before = text.slice(0, caret)
  const from = before.lastIndexOf('@')
  if (from < 0 || (from > 0 && !/\s/.test(before[from - 1]))) return null
  const query = before.slice(from + 1)
  return query.length > 60 || query.includes('\n') ? null : { from, query }
}

export function mentionMatches(doc: EditDocument, query: string): Mention[] {
  const wanted = query.toLowerCase()
  const all = mentions(doc)
  // A finished name followed by more words is no longer being typed.
  if (all.some(entry => wanted.startsWith(`${entry.name.toLowerCase()} `))) return []
  return all.filter(entry => entry.name.toLowerCase().includes(wanted)).slice(0, MAX_SHOWN)
}

/** One line saying what each “@name” in a request means, for the assistant. */
export function explainMentions(doc: EditDocument, request: string): string {
  let left = request.toLowerCase()
  const found: string[] = []
  // Longest first, so “@shot 12” is not read as “@shot 1”.
  for (const entry of mentions(doc).sort((a, b) => b.name.length - a.name.length)) {
    const name = `@${entry.name.toLowerCase()}`
    if (!left.includes(name)) continue
    left = left.split(name).join(' ')
    found.push(`“@${entry.name}” is ${entry.means}`)
  }
  return found.length ? `${found.join('; ')}.` : ''
}
