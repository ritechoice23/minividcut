import assert from 'node:assert/strict'
import test from 'node:test'
import { exportPlan, folderName } from '../src/export-plan.ts'

const base = { clips: 6, duration: '3m 07s', format: 'portrait', quality: 'compact', folder: 'C:\\Clips\\Moon', upload: null }

test('a plain export says what is made and where it goes', () => {
  assert.deepEqual(exportPlan(base), {
    headline: '6 clips · 3m 07s', detail: '9:16 vertical · Compact · saved to Moon', action: 'Export 6 clips',
  })
})

test('uploading is part of the sentence and the button, with who can watch', () => {
  const plan = exportPlan({ ...base, clips: 1, upload: { channel: 'Moon Tours', privacy: 'private' } })
  assert.equal(plan.action, 'Export & upload 1 clip')
  assert.equal(plan.detail, '9:16 vertical · Compact · saved to Moon · then uploaded to Moon Tours as private')
  assert.match(exportPlan({ ...base, upload: { channel: '', privacy: 'public' } }).detail, /uploaded to YouTube as public/)
})

test('with no folder set it says you will be asked, and with no clips it asks for a choice', () => {
  assert.match(exportPlan({ ...base, folder: '', format: 'landscape', quality: 'lossless' }).detail, /16:9 · Lossless · you choose where to save/)
  const none = exportPlan({ ...base, clips: 0 })
  assert.equal(none.headline, 'No clips chosen')
  assert.equal(none.action, 'Choose clips to export')
})

test('folder names come from the last part of the path on any slash style', () => {
  assert.equal(folderName('C:\\Clips\\Moon'), 'Moon')
  assert.equal(folderName('C:/Clips/Moon/'), 'Moon')
  assert.equal(folderName('D:\\'), 'D:')
  assert.equal(folderName(''), '')
})
