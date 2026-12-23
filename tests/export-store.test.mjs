import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

const saved = new Map()
globalThis.localStorage = {
  getItem: key => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, String(value)),
}
const { EXPORT_FOLDER_KEY, exportStore, initialExport, lockedClips, selectBusy, setExportBatch } =
  await import('../src/clips/export-store.ts')

beforeEach(() => { saved.clear(); exportStore.setState(initialExport(), true) })
const get = () => exportStore.getState()
const batch = (running, ids) => ({
  ranges: ids.map(id => ({ id, start: 0, end: 1 })), states: [], weights: [], running,
  options: { format: 'portrait', framing: 'fill', position: { x: 0.5, y: 0.5 }, quality: 'standard' },
})

test('nothing is exporting at first and no clip is locked', () => {
  assert.equal(selectBusy(get()), false)
  assert.equal(lockedClips(get().exportBatch).size, 0)
})

test('a running export locks exactly its clips', () => {
  setExportBatch(batch(true, [2, 5]))
  assert.equal(selectBusy(get()), true)
  assert.deepEqual([...lockedClips(get().exportBatch)].sort(), [2, 5])
})

test('a finished export keeps its results but locks nothing', () => {
  setExportBatch(batch(true, [2]))
  setExportBatch(current => ({ ...current, running: false }))
  assert.equal(selectBusy(get()), false)
  assert.equal(lockedClips(get().exportBatch).size, 0)
  assert.equal(get().exportBatch.ranges.length, 1)
})

test('the export folder chosen last time is used again', () => {
  saved.set(EXPORT_FOLDER_KEY, 'D:/Shorts')
  assert.equal(initialExport().exportFolder, 'D:/Shorts')
})
