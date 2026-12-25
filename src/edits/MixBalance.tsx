import { useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { AudioLines } from 'lucide-react'
import type { EditDocument } from '../edit-doc.ts'
import { balanceMusic, CLOSE, voicesAndMusic, type Balance } from '../edit-balance.ts'
import { measureBalance } from '../edit-balance-measure.ts'
import { clock, message } from './edits-format.ts'

/** Checks that the music leaves room for the voices, shows where it does not, and puts it right. */
export function MixBalance({ doc, apply, seek }: { doc: EditDocument; apply: (next: EditDocument, label: string) => boolean; seek: (time: number) => void }) {
  const [result, setResult] = useState<{ doc: EditDocument; balance: Balance }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!isTauri()) return null
  const { voice, music } = voicesAndMusicOf(doc)
  if (!voice || !music) return null
  const check = async (edit: EditDocument) => {
    setBusy(true)
    setError('')
    try { setResult({ doc: edit, balance: await measureBalance(edit) }) } catch (reason) { setError(message(reason)) } finally { setBusy(false) }
  }
  const balance = result?.balance
  const stale = !!result && result.doc.items !== doc.items
  return <section className="mix-balance" aria-label="Music against voice">
    <button type="button" className="shelf-chip" disabled={busy} onClick={() => void check(doc)}><AudioLines size={14} aria-hidden="true" /> {busy ? 'Measuring…' : stale ? 'Check music and voice again' : 'Check music against voice'}</button>
    {error && <p className="edit-hint" role="alert">{error}</p>}
    {balance && !stale && <div role="status">
      {!balance.parts.length ? <p className="edit-hint">No music plays under speech.</p>
        : !balance.close.length ? <p className="edit-hint">The voice is clear of the music everywhere.</p>
        : <>
          <p className="edit-hint">Music is less than {CLOSE} dB under the voice here:</p>
          <ul>{balance.close.slice(0, 8).map(part => <li key={part.start}><button type="button" className="text-button" onClick={() => seek(part.start)}>{clock(part.start)}</button> <span>{Math.max(0, Math.round(part.gap))} dB apart</span></li>)}</ul>
          {balance.close.length > 8 && <p className="edit-hint">And {balance.close.length - 8} more.</p>}
          <button type="button" className="button small outline" onClick={() => { const next = balanceMusic(doc, balance); if (apply(next, 'Lower music under speech')) void check(next) }}>Lower the music there</button>
        </>}
      {balance.peak > 0 && <p className="edit-hint">The loudest moment is {balance.peak.toFixed(1)} dB too loud. The export holds it back. Turning the loudest sound down keeps it cleaner.</p>}
    </div>}
  </section>
}

/** Whether there is anything to compare. An edit with a missing file cannot be measured. */
function voicesAndMusicOf(doc: EditDocument) {
  try { const { voice, music } = voicesAndMusic(doc); return { voice: voice.length, music: music.length } } catch { return { voice: 0, music: 0 } }
}
