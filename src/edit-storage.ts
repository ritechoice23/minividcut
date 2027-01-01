import { EDIT_VERSION, parseEdit, parseEditReport, serializeEdit, type EditDocument } from './edit-doc.ts'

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

/**
 * Like openSavedEdit, but reports how many saved items would be skipped, so a failed
 * open can say exactly what is wrong instead of a generic "unable to read".
 * Loading stays strict (partial docs are never auto-saved over the original).
 */
export function openSavedEditReport(raw: string | null, id: string): { doc: EditDocument | null; dropped: number; newer: boolean } {
  const doc = openSavedEdit(raw, id)
  if (doc) return { doc, dropped: 0, newer: false }
  const report = parseEditReport(raw)
  if (report.doc?.id === id) return { doc: report.doc, dropped: report.dropped, newer: false }
  // A file written by a later version of the app is left alone, and the person is told why.
  let version: unknown
  try { version = raw ? JSON.parse(raw)?.version : undefined } catch { /* not JSON: nothing to say about versions */ }
  return { doc: null, dropped: 0, newer: typeof version === 'number' && version > EDIT_VERSION }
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
    inspect: (id: string) => run(id, async () => openSavedEditReport(await io.read(id), id)),
    save: (doc: EditDocument) => run(doc.id, async () => {
      const raw = serializeEdit(doc)
      if (!openSavedEdit(raw, doc.id)) throw new Error('Invalid edit')
      const existing = await io.read(doc.id)
      if (existing) {
        if (!openSavedEdit(existing, doc.id)) throw new Error('Cannot replace an unreadable edit')
        if (JSON.parse(existing).version === 2 && !await io.read(doc.id + '-v2')) await io.write(doc.id + '-v2', existing)
      }
      await io.write(doc.id, raw)
    }),
    /** When everything asked for so far is done. A failed save was reported to whoever asked for it. */
    settled: async (id: string) => { await pending.get(id)?.catch(() => {}) },
    remove: (id: string) => run(id, () => io.remove(id)),
  }
}
