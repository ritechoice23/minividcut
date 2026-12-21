// Repeatable timing of the Edits document hot paths on a large edit.
// Run: node scripts/edit-perf.mjs   (budgets are the numbers after "budget")
import { performance } from 'node:perf_hooks'
import { newEdit, placeMedia, addMedia, editDuration, trackWords, serializeEdit, parseEdit, splitAt, topVisualAt } from '../src/edit-doc.ts'
import { commitStep, emptyHistory, sameContent } from '../src/edit-history.ts'
import { scenes, validate, matchedTime } from '../src/edit-director.ts'
import { resizeItem } from '../src/edit-precision.ts'

const ITEMS = Number(process.argv[2] ?? 1500)
let doc = newEdit({ id: 'perf', name: 'Perf', now: 1 })
const words = Array.from({ length: 12000 }, (_, i) => ({ text: 'w' + i, start: i * 0.3, end: i * 0.3 + 0.25 }))
const added = addMedia(doc, { kind: 'video', name: 'long.mp4', path: 'long.mp4', width: 1920, height: 1080, duration: 3600, transcript: words })
doc = added.doc
// A realistic cut: many short pieces of one long video, laid end to end.
const seed = placeMedia(doc, added.id, { track: 't1', start: 0 })
const template = seed.doc.items[0]
const PIECE = 2.4
doc = { ...doc, items: Array.from({ length: ITEMS }, (_, i) => ({ ...template, id: 'i' + i, start: i * PIECE, length: PIECE, sourceStart: (i * PIECE * 7) % 3500 })) }
const t = editDuration(doc)

const rows = []
function measure(name, budget, fn, runs = 20) {
  fn()
  const start = performance.now()
  for (let i = 0; i < runs; i++) fn()
  const ms = (performance.now() - start) / runs
  rows.push({ step: name, ms: +ms.toFixed(2), budget, ok: ms <= budget ? 'ok' : 'OVER' })
}
const first = doc.items[0]
measure('trackWords (every clip uncached)', 80, () => trackWords({ ...doc, items: doc.items.map(i => ({ ...i })) }, 't1'), 5)
measure('serialize + parse', 250, () => parseEdit(serializeEdit(doc)), 5)
measure('commitStep (one split)', 16, () => commitStep(emptyHistory(), doc, splitAt(doc, first.id, first.start + first.length / 2)))
measure('sameContent (unchanged)', 8, () => sameContent(doc, { ...doc, updatedAt: 2 }))
measure('scenes()', 8, () => scenes(doc))
measure('topVisualAt', 2, () => topVisualAt(doc, t / 2))
measure('resizeItem (drag frame)', 16, () => resizeItem(doc, first.id, 'out', first.start + first.length * 0.9))
measure('matchedTime', 4, () => matchedTime(doc, doc, t / 2))
console.log(`${doc.items.length} items, ${words.length} words, ${t.toFixed(0)} s`)
console.table(rows)
if (rows.some(r => r.ok === 'OVER')) process.exitCode = 1
