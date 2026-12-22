import { ACTIONS, type KeyMap } from './edit-actions'
import { KeysSettings } from './KeysSettings'

/** Every editor action with its keys. Choose "Add key", press the key you want, and it is saved. */
export function EditKeysSettings({ keys, onChange, query }: { keys: KeyMap; onChange: (next: Record<string, string[]>) => void; query: string }) {
  return <KeysSettings title="Editor shortcuts" intro="Every button in the editor is an action, and each can have up to three keys. Press Escape to cancel."
    actions={ACTIONS} keys={keys} onChange={onChange} query={query} />
}
