// What a change did, read from the edit before and after it and never from what was asked.

import { editDuration, mediaById, type EditDocument, type Item } from '../edit-doc.ts'

const sec = (value: number) => `${Math.round(value * 100) / 100}s`
const name = (doc: EditDocument, item: Item) => {
  const what = item.kind === 'text' ? `“${item.text.slice(0, 30)}”` : 'media' in item ? mediaById(doc, item.media)?.name ?? item.media : item.kind === 'shape' ? item.shape : item.effect
  return `${item.id} ${item.kind} ${what} ${sec(item.start)}-${sec(item.start + item.length)}`
}
const some = (list: readonly string[], most = 12) => list.slice(0, most).join('; ') + (list.length > most ? `; and ${list.length - most} more` : '')

export function receipt(before: EditDocument, after: EditDocument): string {
  const lines: string[] = []
  const old = new Map(before.items.map(item => [item.id, item]))
  const now = new Map(after.items.map(item => [item.id, item]))
  const [from, to] = [editDuration(before), editDuration(after)]
  lines.push(Math.abs(from - to) > 0.005 ? `Length ${sec(from)} -> ${sec(to)}.` : `Length stays ${sec(to)}.`)
  const added = after.items.filter(item => !old.has(item.id))
  const removed = before.items.filter(item => !now.has(item.id))
  if (removed.length) lines.push(`Removed: ${some(removed.map(item => name(before, item)))}.`)
  if (added.length) lines.push(`Added: ${some(added.map(item => name(after, item)))}.`)
  const moves = new Map<string, Item[]>()
  const changed: string[] = []
  for (const item of after.items) {
    const was = old.get(item.id)
    if (!was || was === item) continue
    const { start: s0, ...rest0 } = was
    const { start: s1, ...rest1 } = item
    if (JSON.stringify(rest0) === JSON.stringify(rest1)) {
      if (Math.abs(s1 - s0) < 0.0005) continue
      const by = (Math.round((s1 - s0) * 100) / 100).toString()
      moves.set(by, [...(moves.get(by) ?? []), item])
      continue
    }
    const parts = [...new Set([...Object.keys(was), ...Object.keys(item)])].flatMap(key => {
      const [a, b] = [(was as Record<string, unknown>)[key], (item as Record<string, unknown>)[key]]
      if (JSON.stringify(a) === JSON.stringify(b)) return []
      if (key !== 'props') return [`${key} ${short(b)}`]
      const [pa, pb] = [(a ?? {}) as Record<string, unknown>, (b ?? {}) as Record<string, unknown>]
      return [...new Set([...Object.keys(pa), ...Object.keys(pb)])].filter(prop => JSON.stringify(pa[prop]) !== JSON.stringify(pb[prop])).map(prop => `${prop} ${short(pb[prop])}`)
    })
    changed.push(`${item.id} (${parts.join(', ')})`)
  }
  if (changed.length) lines.push(`Changed: ${some(changed)}.`)
  for (const [by, items] of moves) lines.push(`Moved by ${by}s: ${items.length > 3 ? `${items.length} items from ${items[0].id} on` : items.map(item => item.id).join(', ')}.`)
  if (before.format !== after.format) lines.push(`The frame is now ${after.format}.`)
  if (JSON.stringify(before.tracks) !== JSON.stringify(after.tracks)) lines.push(`Tracks: ${after.tracks.map((track, at) => `${at + 1} "${track.name}"${track.muted ? ' muted' : ''}${track.locked ? ' locked' : ''}${track.hidden ? ' hidden' : ''}`).join(', ')}.`)
  if (JSON.stringify(before.markers) !== JSON.stringify(after.markers)) lines.push('Markers changed.')
  if (JSON.stringify(before.master) !== JSON.stringify(after.master)) lines.push(after.master ? `The mix is mastered: ${after.master.loudness} LUFS, even ${after.master.even}, small ${after.master.small}.` : 'The mix is no longer mastered.')
  const cards = (doc: EditDocument) => (doc.moments ?? []).map(({ id, ...rest }) => ({ id, text: JSON.stringify(rest), as: rest.as }))
  const [were, are] = [cards(before), cards(after)]
  const made = are.filter(card => !were.some(old => old.id === card.id)), other = are.filter(card => were.some(old => old.id === card.id && old.text !== card.text)), gone = were.filter(card => !are.some(now => now.id === card.id))
  if (made.length || other.length || gone.length) lines.push(`Cards: ${[made.length && `${made.length} new (${[...new Set(made.map(card => card.as))].join(', ')})`, other.length && `${other.length} changed`, gone.length && `${gone.length} taken away`].filter(Boolean).join(', ')}.`)
  for (const [key, name] of [['breaks', 'Caption lines begun by hand'], ['rows', 'Rows begun by hand']] as const) if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) lines.push(`${name}: ${after[key]?.length ?? 0}.`)
  return lines.join('\n')
}
const short = (value: unknown) => {
  if (value === undefined) return 'cleared'
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > 60 ? `${text.slice(0, 60)}…` : text
}
