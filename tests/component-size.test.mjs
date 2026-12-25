import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// These components are being split up. A limit only ever goes down: move new code into its own
// module, and lower the number when a file shrinks.
const LIMITS = {
  'src/App.tsx': 168,
  'src/clips/ClipsScreen.tsx': 523,
  'src/EditsView.tsx': 365,
  'src/clips/useClipsProject.ts': 296,
  'src/clips/useTimelineEditing.ts': 284,
  'src/recording/RecordView.tsx': 278,
}

for (const [path, limit] of Object.entries(LIMITS)) {
  test(`${path} does not grow past ${limit} lines`, () => {
    const text = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
    const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
    assert.ok(lines <= limit, `${path} has ${lines} lines, over its limit of ${limit}. Put new code in its own module.`)
  })
}
