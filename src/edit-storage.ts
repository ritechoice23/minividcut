import { parseEdit, type EditDocument } from './edit-doc.ts'

// Never auto-save a partially recovered file. The permissive parser is also used for imports.
export function openSavedEdit(raw: string | null, id: string) {
  const doc = parseEdit(raw)
  if (!doc || doc.id !== id) return null
  const data = JSON.parse(raw!)
  for (const key of ['items', 'tracks', 'media'] as const) {
    if (data[key].length !== doc[key].length) return null
  }
  if (doc.media.some((media, i) => media.transcript.length !== (data.media[i].transcript?.length ?? 0))) return null
  return doc
}

export function editStorage(io: {
  read(id: string): Promise<string | null>
  write(id: string, json: string): Promise<void>
  remove(id: string): Promise<void>
}) {
  const pending = new Map<string, Promise<unknown>>()
  function run<T>(id: string, action: () => Promise<T>) {
    const previous = pending.get(id) ?? Promise.resolve()
    const task = previous.then(action, action)
    pending.set(id, task)
    const clear = () => { if (pending.get(id) === task) pending.delete(id) }
    task.then(clear, clear)
    return task
  }
  return {
    load: (id: string) => run(id, async () => openSavedEdit(await io.read(id), id)),
    save: (doc: EditDocument) => run(doc.id, async () => {
      const raw = JSON.stringify(doc)
      if (!openSavedEdit(raw, doc.id)) throw new Error('Invalid edit')
      const existing = await io.read(doc.id)
      if (existing) {
        if (!openSavedEdit(existing, doc.id)) throw new Error('Cannot replace an unreadable edit')
        if (JSON.parse(existing).version === 2 && !await io.read(doc.id + '-v2')) await io.write(doc.id + '-v2', existing)
      }
      await io.write(doc.id, raw)
    }),
    remove: (id: string) => run(id, () => io.remove(id)),
  }
}
