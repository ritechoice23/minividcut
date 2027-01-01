import { useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { AudioWaveform } from 'lucide-react'
import type { EditDocument } from '../edit-doc.ts'
import { deviceChecks, LOUDEST, MASTER, QUIETEST, withMaster, type Master, type MasterReport } from '../edit-master.ts'
import { hearMaster, measureMaster, stopMaster, type Device } from '../edit-master-measure.ts'
import { LOUDNESS_OPTIONS } from '../edit-presets.ts'
import { Choice, Slider, Toggle } from '../ui/controls'
import { message } from './edits-format.ts'
import { hush, playSound } from './edit-store.ts'

/** The controls of a master, for an edit and for a style. */
export function MasterFields({ master, onChange, onDone }: { master: Master | undefined; onChange: (master: Master | undefined, key?: string) => void; onDone?: () => void }) {
  const set = (part: Partial<Master>) => onChange({ ...(master ?? MASTER), ...part }, Object.keys(part)[0])
  const options = LOUDNESS_OPTIONS.some(option => option.value === master?.loudness) || !master ? LOUDNESS_OPTIONS : [...LOUDNESS_OPTIONS, { value: master.loudness, label: `${master.loudness} LUFS` }]
  return <>
    <Toggle label="Master the sound" on={!!master} title="Finishes the whole mix in the export, so it plays well on phones, earphones and speakers" onChange={on => onChange(on ? MASTER : undefined)} />
    {master && <>
      <Choice label="Loudness" value={master.loudness} options={options.filter(option => option.value >= QUIETEST && option.value <= LOUDEST)} onChange={loudness => set({ loudness })} />
      <Slider label="Evenness" shown={`${master.even}%`} min={0} max={100} step={5} value={master.even} onChange={even => set({ even })} onCommit={onDone} />
      <Slider label="Small speakers" shown={`${master.small}%`} min={0} max={100} step={5} value={master.small} onChange={small => set({ small })} onCommit={onDone} />
    </>}
  </>
}

const DEVICES: { id: Device; label: string }[] = [{ id: 'speakers', label: 'Full sound' }, { id: 'phone', label: 'Phone' }, { id: 'mono', label: 'One speaker' }]

/** Masters the sound of an edit, lets it be heard as different devices play it, and measures it. */
export function MasterPanel({ doc, time, apply, endRun }: { doc: EditDocument; time: number; apply: (next: EditDocument, label: string, key?: string) => boolean; endRun?: () => void }) {
  const [result, setResult] = useState<{ doc: EditDocument; report: MasterReport }>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  /** Counts the jobs, so that one that was stopped, or left behind, no longer has a say. */
  const turn = useRef(0)
  const stop = () => { turn.current++; stopMaster(); hush(); setBusy('') }
  useEffect(() => () => { turn.current++; hush() }, [doc.id])
  const run = async <T,>(what: string, job: () => Promise<T>, then: (made: T) => unknown) => {
    const mine = ++turn.current
    setBusy(what); setError('')
    try { const made = await job(); if (mine === turn.current) await then(made) } catch (reason) { if (mine === turn.current) setError(message(reason)) } finally { if (mine === turn.current) setBusy('') }
  }
  const fresh = result && (['items', 'tracks', 'media', 'master'] as const).every(key => result.doc[key] === doc[key])
  return <section className="mix-balance master-panel" aria-label="Master">
    <h3 className="shelf-title">Master</h3>
    <MasterFields master={doc.master} onChange={(master, key) => { apply(withMaster(doc, master), master ? 'Master the sound' : 'Turn off mastering', key && 'master' + key); if (!key || key === 'loudness') endRun?.() }} onDone={endRun} />
    {doc.master && isTauri() && <>
      <p className="edit-hint">The player already plays your edit with this master. Hear ten seconds as a device plays them:</p>
      <div className="master-devices">{DEVICES.map(device => <button key={device.id} type="button" className="shelf-chip" disabled={!!busy} title="Plays ten seconds from the playhead" onClick={() => void run(device.id, () => hearMaster(doc, time, device.id), playSound)}>{busy === device.id ? 'Preparing…' : device.label}</button>)}</div>
      <button type="button" className="shelf-chip" disabled={!!busy} onClick={() => void run('check', () => measureMaster(doc), report => setResult({ doc, report }))}><AudioWaveform size={14} aria-hidden="true" /> {busy === 'check' ? 'Measuring…' : 'Check it on every device'}</button>
      {busy && <button type="button" className="text-button" onClick={stop}>Stop</button>}
      {error && <p className="edit-hint" role="alert">{error}</p>}
      {fresh && <ul role="status">{deviceChecks(result.report, doc.master.loudness).map(check => <li key={check.name}><strong>{check.name}</strong> <span>{check.text}</span></li>)}</ul>}
    </>}
  </section>
}
