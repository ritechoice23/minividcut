import { useEffect, useRef, useSyncExternalStore } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import type { EditDocument } from '../edit-doc.ts'
import { findOutline, makeOutline, missingParts, outlineJob, outlineNeeds, outlineOf, outlineVersion, watchOutlines } from '../edit-outline.ts'

/** Waits this long after the last change, so a clip being dragged longer is not outlined bit by bit. */
const SETTLE_MS = 600

/** Goes up when anything about any outline changes. */
export const useOutlineVersion = () => useSyncExternalStore(watchOutlines, outlineVersion)

/** The work being done for the preview now, by file, so it can be stopped when it is no longer needed. */
const working = new Map<string, AbortController>()
export const stopOutline = (path: string) => working.get(path)?.abort()

/** Makes the outlines an edit needs, as soon as it needs them. */
export function useOutlines(doc: EditDocument) {
  const version = useOutlineVersion()
  const latest = useRef(doc)
  latest.current = doc
  useEffect(() => {
    if (!isTauri()) return
    const timer = setTimeout(() => {
      const needs = outlineNeeds(latest.current)
      for (const [path, job] of working) if (!needs.has(path)) job.abort()
      for (const [path, { spans }] of needs) {
        // One that was canceled or failed waits for the person.
        if (working.has(path) || outlineJob(path)) continue
        const outline = outlineOf(path)
        if (!outline) { void findOutline(path).catch(() => {}); continue }
        if (!outline.model || !missingParts(outline, spans).length) continue
        const job = new AbortController()
        working.set(path, job)
        void makeOutline(path, spans, { signal: job.signal }).catch(() => {}).finally(() => {
          working.delete(path)
        })
      }
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [doc.items, doc.media, version])
  return version
}

/** Says over the picture that the person is still being outlined. */
export function OutlineNote({ doc }: { doc: EditDocument }) {
  useOutlineVersion()
  for (const path of outlineNeeds(doc).keys()) {
    const job = outlineJob(path)
    if (job?.state === 'making') return <div className="outline-note" role="status">
      <span>Outlining the person… {job.percent}%</span>
      {working.has(path) && <button type="button" className="text-button" onClick={() => stopOutline(path)}>Cancel</button>}
    </div>
  }
  return null
}
