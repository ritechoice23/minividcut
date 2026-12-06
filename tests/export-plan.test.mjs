import assert from 'node:assert/strict'
import test from 'node:test'
import { exportPlan, folderName } from '../src/export-plan.ts'

const base = { clips: 6, duration: '3m 07s', format: 'portrait', quality: 'compact', folder: 'C:\\Clips\\Moon', upload: null }
const up = (over = {}) => ({ channel: 'Moon Tours', privacy: 'private', schedule: '', ...over })

test('a plain export says what is made and where it goes', () => {
  assert.deepEqual(exportPlan(base), {
    headline: '6 clips · 3m 07s', detail: '9:16 vertical · Compact · saved to Moon', action: 'Export 6 clips',
  })
})

test('saving and uploading says both, with who can watch', () => {
  const plan = exportPlan({ ...base, clips: 1, upload: up() })
  assert.equal(plan.action, 'Export & upload 1 clip')
  assert.equal(plan.detail, '9:16 vertical · Compact · saved to Moon · then uploaded to Moon Tours as private')
  assert.match(exportPlan({ ...base, upload: up({ channel: '', privacy: 'public' }) }).detail, /uploaded to YouTube as public/)
})

test('upload only is called Publish and says that no copy is kept', () => {
  const plan = exportPlan({ ...base, folder: null, upload: up({ privacy: 'unlisted' }) })
  assert.equal(plan.action, 'Publish 6 clips')
  assert.equal(plan.detail, '9:16 vertical · Compact · uploaded to Moon Tours as unlisted · no copy kept on this PC')
})

test('a schedule replaces "who can watch" with when they go public, and renames the button', () => {
  const when = '1 per day from Tue 1 Dec to Sun 20 Dec, at 18:00'
  const both = exportPlan({ ...base, upload: up({ schedule: when }) })
  assert.equal(both.action, 'Export & schedule 6 clips')
  assert.equal(both.detail, `9:16 vertical · Compact · saved to Moon · then uploaded to Moon Tours, ${when}`)
  const only = exportPlan({ ...base, folder: null, upload: up({ schedule: when }) })
  assert.equal(only.action, 'Schedule 6 clips')
  assert.match(only.detail, /uploaded to Moon Tours, 1 per day .* · no copy kept on this PC$/)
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

test('a scheduled Facebook Reel says when it goes public', () => {
  const plan = exportPlan({
    clips: 2, duration: '1m 00s', format: 'portrait', quality: 'compact', folder: null,
    upload: { channel: 'My Page', destination: 'facebook', privacy: 'private', schedule: '1 per day from Tue 1 Dec' },
  })
  assert.equal(plan.detail, '9:16 vertical · Compact · uploaded to My Page as a Reel, 1 per day from Tue 1 Dec · no copy kept on this PC')
  assert.equal(plan.action, 'Schedule 2 clips')
})
