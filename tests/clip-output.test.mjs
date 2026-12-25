import assert from 'node:assert/strict'
import test from 'node:test'
import { CLIP_PRESET_OPTIONS, clipPresetId, clipPresetOutput, frameSize, outputOptions, STANDARD_OUTPUT } from '../src/clip-output.ts'

test('every clip preset is recognised once chosen, and a change by hand is custom', () => {
  for (const { value } of CLIP_PRESET_OPTIONS.filter(option => option.value !== 'custom')) assert.equal(clipPresetId(clipPresetOutput(value)), value)
  assert.equal(clipPresetId({ ...STANDARD_OUTPUT, clipResolution: 2160 }), 'custom')
  assert.equal(clipPresetOutput('custom'), undefined)
})

test('the export is only told about settings that change something', () => {
  assert.deepEqual(outputOptions(STANDARD_OUTPUT), { height: 1080, loudness: -14 })
  assert.deepEqual(outputOptions({ clipResolution: 720, clipFps: 24, clipLoudness: 0 }), { height: 720, fps: 24 })
})

test('the frame size follows the shape', () => {
  assert.equal(frameSize('portrait', 1080), '1080 × 1920')
  assert.equal(frameSize('landscape', 2160), '3840 × 2160')
})
