import { ArrowUpFromLine, Film } from 'lucide-react'
import type { EditMeta } from '../edit-doc.ts'
import { durationText, setOf } from '../agent-tools/videos.ts'

/** The videos made from one recording: open any of them, go back to the recording, or export them together. */
export function VideoSet({ list, open, busy, onOpen, onExport }: {
  list: readonly EditMeta[]
  /** The edit that is open now. */
  open: string
  /** True while something is previewed or exported, when leaving this edit would lose it. */
  busy: boolean
  onOpen: (id: string) => void
  onExport?: (ids: string[]) => void
}) {
  const { source, videos } = setOf(localStorage, list, open)
  if (!videos.length) return null
  const row = (meta: EditMeta, note: string) => <li key={meta.id}>
    <button type="button" aria-current={meta.id === open ? 'true' : undefined} disabled={busy || meta.id === open} onClick={() => onOpen(meta.id)}>
      <Film size={14} aria-hidden="true" /><span>{meta.name}</span><small>{note}</small>
    </button>
  </li>
  return <section className="video-set" aria-label="Videos from this recording">
    <header><b>{videos.length === 1 ? '1 video' : `${videos.length} videos`} from this recording</b>
      {onExport && <button type="button" className="button primary small" disabled={busy} onClick={() => onExport(videos.map(video => video.id))}><ArrowUpFromLine size={13} aria-hidden="true" /> {videos.length === 1 ? 'Export it' : 'Export all'}</button>}
    </header>
    <ul>
      {source && row(source, 'The recording')}
      {videos.map(meta => row(meta, durationText(meta.duration)))}
    </ul>
  </section>
}
