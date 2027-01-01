import { useState } from 'react'
import { FileUp, Trash2 } from 'lucide-react'
import { isTauri } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { Choice, Slider } from '../ui/controls'
import { openColorFile } from './color-file'
import { hasTable, type TableUse } from './table'

/** A ready-made color file on a grade: which, how strong, and whether it comes before the other settings. */
export function ColorFile({ table, onChange, onDone }: { table?: TableUse; onChange: (table: TableUse | undefined) => void; onDone: () => void }) {
  const [problem, say] = useState('')
  const choose = async () => {
    say('')
    try {
      if (!isTauri()) throw Error('Color files can be added in the desktop app.')
      const path = await open({ title: 'Choose a color file', multiple: false, filters: [{ name: 'Color files', extensions: ['cube'] }] })
      if (typeof path !== 'string') return
      const made = await openColorFile(path)
      onChange({ ...made, ...(table?.amount === undefined ? {} : { amount: table.amount }), ...(table?.first ? { first: true } : {}) })
      onDone()
    } catch (error) { say(error instanceof Error ? error.message : String(error)) }
  }
  return <>
    {table && <>
      <div className="grade-file"><b title={table.name}>{table.name}</b>
        <button type="button" className="icon-button" title="Remove" aria-label={`Remove ${table.name}`} onClick={() => { onChange(undefined); onDone() }}><Trash2 size={13} aria-hidden="true" /></button></div>
      {!hasTable(table) && <p className="edit-hint" role="alert">The colors of this file were not saved with the edit. Choose the file again.</p>}
      <Slider label="Strength" shown={Math.round(table.amount ?? 100) + '%'} min={0} max={100} step={1} value={table.amount ?? 100} onChange={amount => { const { amount: _old, ...rest } = table; onChange(amount === 100 ? rest : { ...rest, amount }) }} onCommit={onDone} />
      <Choice label="Applied" value={table.first ? 'first' : 'last'} options={[{ value: 'last', label: 'After the other settings', detail: 'For a finished look' }, { value: 'first', label: 'Before the other settings', detail: 'For flat footage from a camera' }]}
        onChange={value => { const { first: _old, ...rest } = table; onChange(value === 'first' ? { ...rest, first: true } : rest); onDone() }} />
    </>}
    <button type="button" className="button outline small" onClick={() => void choose()}><FileUp size={13} aria-hidden="true" /> {table ? 'Choose another…' : 'Choose a .cube file…'}</button>
    {problem && <p className="edit-hint" role="alert">{problem}</p>}
  </>
}
