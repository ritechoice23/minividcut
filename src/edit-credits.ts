import type { EditDocument } from './edit-doc.ts'

/** The credit lines for every sound or picture in use that needs one, each once, in the order they first appear. */
export function creditLines(doc: EditDocument): string[] {
  const used = new Set(doc.items.flatMap(item => ('media' in item ? [item.media] : [])))
  const lines: string[] = []
  for (const media of doc.media) if (used.has(media.id) && media.credit && !lines.includes(media.credit)) lines.push(media.credit)
  return lines
}

/** The text saved beside an export and offered for a video description. Empty when nothing needs a credit. */
export function creditsText(doc: EditDocument): string {
  const lines = creditLines(doc)
  return lines.length ? 'Sounds used in “' + doc.name + '”\n\n' + lines.map(line => '• ' + line).join('\n') + '\n' : ''
}
