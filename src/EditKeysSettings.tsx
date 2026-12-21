import { useState } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { ACTIONS, keyOf, keysLabel, type KeyMap } from './edit-actions'
import { bindKey, keysFor, resetKeys, unbindKey } from './edit-keymap'

/** Every editor action with its keys. Choose "Add key", press the key you want, and it is saved. */
export function EditKeysSettings({ keys, onChange, query }: { keys: KeyMap; onChange: (next: Record<string, string[]>) => void; query: string }) {
  const [listening, setListening] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const shown = ACTIONS.filter(action => !query || (action.label + ' ' + action.group + ' ' + (action.keywords ?? '')).toLowerCase().includes(query.toLowerCase()))
  const groups = [...new Set(shown.map(action => action.group))]
  const capture = (id: string, event: React.KeyboardEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') { setListening(null); setNote(''); return }
    const key = keyOf(event.nativeEvent)
    if (!key) return
    const result = bindKey(keys, id, key)
    if (!result.ok) { setNote(result.reason); return }
    onChange(result.custom)
    setListening(null)
    setNote('')
  }
  return (
    <div className="edit-keys">
      <h3>Editor shortcuts</h3>
      <p className="edit-hint">Every button in the editor is an action, and each can have up to three keys. Press Escape to cancel.</p>
      {note && <p className="edit-hint" role="alert">{note}</p>}
      {groups.map(group => (
        <section key={group} aria-label={group}>
          <h4>{group}</h4>
          <dl className="shortcut-list">
            {shown.filter(action => action.group === group).map(action => (
              <div key={action.id}>
                <dt>{action.label}</dt>
                <dd>
                  {keysFor(action.id, keys).map(key => (
                    <kbd key={key}>{keysLabel([key])} <button type="button" className="icon-button compact" aria-label={`Remove ${keysLabel([key])} from ${action.label}`} onClick={() => onChange(unbindKey(keys, action.id, key))}><X size={11} aria-hidden="true" /></button></kbd>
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
