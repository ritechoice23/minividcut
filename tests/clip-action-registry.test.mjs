import assert from 'node:assert/strict'
import test from 'node:test'

const { clipActions, registerClipActions } = await import('../src/clips/action-registry.ts')

test('a shared action always calls the version registered last', () => {
  const calls = []
  registerClipActions({ togglePanel: panel => calls.push(['first', panel]) })
  const togglePanel = clipActions.togglePanel
  registerClipActions({ togglePanel: panel => calls.push(['second', panel]) })
  togglePanel('captions')
  assert.deepEqual(calls, [['second', 'captions']])
})

test('what clipActions hands out stays the same between draws', () => {
  registerClipActions({ goHome: () => {} })
  assert.equal(clipActions.goHome, clipActions.goHome)
})

test('arguments and the result pass through', async () => {
  registerClipActions({ ck: id => `key for ${id}`, chooseExportFolder: async () => {} })
  assert.equal(clipActions.ck('add-clip'), 'key for add-clip')
  assert.equal(await clipActions.chooseExportFolder(), undefined)
})

test('an action used before its hook runs says so', () => {
  assert.throws(() => clipActions.listenToVideo(), /listenToVideo is not ready yet/)
})
