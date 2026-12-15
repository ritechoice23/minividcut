import assert from 'node:assert/strict'
import test from 'node:test'
import { selectionRange, planTranscriptEdit, transcriptWords } from '../src/transcript-edit.ts'
import { prepareClipExport } from '../src/clip-export.ts'

test('word selection uses actual timings, falls back to whole cues, and handles reversed selection', () => {
  const words = transcriptWords([
    { start: 1, end: 4, text: 'hello there', words: [{ start: 1, end: 2, text: 'hello' }, { start: 3, end: 4, text: 'there' }] },
    { start: 1, end: 2, text: 'duplicate' },
    { start: 6, end: 8, text: 'untimed phrase' },
  ], [{ start: 0, end: 9 }])
  assert.deepEqual(words.map(word => word.text), ['hello', 'there', 'untimed phrase'])
  assert.deepEqual(selectionRange(words, 2, 0), { start: 1, end: 8 })
})

test('removal previews the actual join even when the selection crosses an existing gap', () => {
  const kept = [{ start: 0, end: 8 }, { start: 12, end: 30 }]
  const edit = planTranscriptEdit(kept, { start: 7, end: 16 })
  assert.deepEqual(edit.remove, [{ start: 0, end: 7 }, { start: 16, end: 30 }])
  assert.deepEqual(edit.join, [{ start: 5, end: 7 }, { start: 16, end: 18 }])
  assert.deepEqual(edit.keep, [{ start: 7, end: 8 }, { start: 12, end: 16 }])
  assert.deepEqual(planTranscriptEdit(kept, { start: 0, end: 2 }).join, [{ start: 2, end: 4 }])
  assert.deepEqual(planTranscriptEdit(kept, { start: 0, end: 30 }).remove, [])
  assert.deepEqual(planTranscriptEdit(kept, { start: 9, end: 11 }).join, [])
})

test('a transcript-edited clip exports as one joined file with captions moved past the cut', () => {
  const clip = { id: 1, start: 2, end: 14, transcriptEdited: true, segments: [{ start: 2, end: 5 }, { start: 9, end: 14 }],
    captions: { style: { preset: 'classic' }, cues: [{ start: 10, end: 11, text: 'after' }] } }
  const prepared = prepareClipExport(clip, [{ start: 0, end: 20 }], 20, false)
  assert.equal(prepared.joined, true)
  assert.equal(prepared.clip.end, 8)
  assert.deepEqual(prepared.clip.captions.cues, [{ start: 4, end: 5, text: 'after' }])
  const legacy = { ...clip, transcriptEdited: undefined }
  assert.deepEqual(prepareClipExport(legacy, [], 20, false), { ...prepared, clip: { ...prepared.clip, transcriptEdited: undefined } })
})

test('joined clip export sends only the words left after a project cut to the caption renderer', () => {
  const clip = { id: 1, start: 2, end: 5, captions: { style: { preset: 'classic' }, cues: [
    { start: 2, end: 5, text: 'we um won', words: ['we', 'um', 'won'].map((text, index) => ({
      start: 2 + index, end: 3 + index, text,
    })) },
  ] } }
  const prepared = prepareClipExport(clip, [{ start: 0, end: 3 }, { start: 4, end: 9 }], 9, true)
  assert.equal(prepared.joined, true)
  assert.deepEqual(prepared.clip.captions.cues, [
    { start: 0, end: 1, text: 'we', words: [{ start: 0, end: 1, text: 'we' }] },
    { start: 1, end: 2, text: 'won', words: [{ start: 1, end: 2, text: 'won' }] },
  ])
})
