import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const view = readFileSync(new URL('../src/EditsView.tsx', import.meta.url), 'utf8')

test('the editor is one workspace: no mode switch, the chat and the inspector are always there', () => {
  assert.ok(!/Manual edit|AI edit<\/button>|switchMode|setManual/.test(view), 'no AI/Manual mode switch')
  assert.match(view, /className="edit-inspect"/)
  assert.match(view, /role="toolbar" aria-label="Edit tools"/)
  assert.match(view, /<EditAssistant /)
})
