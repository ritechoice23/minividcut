import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { bindKey, keyOf, keysFor, keysLabel, resetKeys, unbindKey } from './shared/keys'
import type { KeyAction, KeyMap } from './shared/keys'

type Props = {
  title: string
  intro: string
  actions: readonly (KeyAction & { description?: string; keywords?: string })[]
  keys: KeyMap
  onChange: (next: Record<string, string[]>) => void
  query: string
  /** Keys the tab handles itself and no action may take. */
  fixed?: readonly string[]
  /** Reads a key press the way the tab does, when it needs to treat some keys specially. */
  read?: (event: KeyboardEvent['nativeEvent']) => string
}

/** Every action of a tab with its keys. Choose "Add key", press the key you want, and it is saved. */
export function KeysSettings({ title, intro, actions, keys, onChange, query, fixed, read }: Props) {
  const [listening, setListening] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const needle = query.toLowerCase()
  const shown = actions.filter(action => !needle || (action.label + ' ' + action.group + ' ' + (action.keywords ?? '')).toLowerCase().includes(needle))
  const groups = [...new Set(shown.map(action => action.group))]
  const capture = (id: string, event: KeyboardEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') { setListening(null); setNote(''); return }
    const key = (read ?? keyOf)(event.nativeEvent)
    if (!key) return
    const result = bindKey(actions, keys, id, key, fixed)
    if (!result.ok) { setNote(result.reason); return }
    onChange(result.custom)
    setListening(null)
    setNote('')
  }
  if (!shown.length) return null
  return (
    <div className="edit-keys">
      <h3>{title}</h3>
      <p className="edit-hint">{intro}</p>
      {note && <p className="edit-hint" role="alert">{note}</p>}
      {groups.map(group => (
        <section key={group} aria-label={group}>
          <h4>{group}</h4>
          <dl className="shortcut-list">
            {shown.filter(action => action.group === group).map(action => (
              <div key={action.id}>
                <dt>{action.label}</dt>
                <dd>
                  {keysFor(actions, action.id, keys).map(key => (
                    <kbd key={key}>{keysLabel([key])} <button type="button" className="icon-button compact" aria-label={`Remove ${keysLabel([key])} from ${action.label}`} onClick={() => onChange(unbindKey(actions, keys, action.id, key))}><X size={11} aria-hidden="true" /></button></kbd>
                  ))}
                  {listening === action.id
                    ? <input autoFocus readOnly className="key-capture" aria-label={`Press the new key for ${action.label}`} value="Press a key…" onKeyDown={event => capture(action.id, event)} onBlur={() => setListening(null)} />
                    : <button type="button" className="text-button" onClick={() => { setListening(action.id); setNote('') }}>Add key</button>}
                  {keys[action.id] && <button type="button" className="icon-button compact" aria-label={`Reset ${action.label} to its default keys`} title="Reset" onClick={() => onChange(resetKeys(keys, action.id))}><RotateCcw size={12} aria-hidden="true" /></button>}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}
