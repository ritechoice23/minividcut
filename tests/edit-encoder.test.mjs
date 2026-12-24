import assert from 'node:assert/strict'
import test from 'node:test'
import { encoderRange, exportBitrate, h264Codec } from '../src/edit-encoder.ts'
import { EXPORT_HEIGHTS, EXPORT_RATES } from '../src/edit-render.ts'

test('every export size and frame rate has an H.264 level that carries it', () => {
  for (const height of EXPORT_HEIGHTS) for (const fps of EXPORT_RATES) {
    const width = (height * 16) / 9
    assert.match(h264Codec({ width, height, fps }) ?? '', /^avc1\.6400/, `${height}p${fps}`)
    assert.equal(h264Codec({ width, height, fps }), h264Codec({ width: height, height: width, fps }), 'a tall video needs the same level')
  }
  assert.equal(h264Codec({ width: 1920, height: 1080, fps: 30 }), 'avc1.640028')
  assert.equal(h264Codec({ width: 1920, height: 1080, fps: 60 }), 'avc1.64002a')
  assert.equal(h264Codec({ width: 3840, height: 2160, fps: 60 }), 'avc1.640034')
  assert.equal(h264Codec({ width: 15360, height: 8640, fps: 60 }), undefined)
})

test('bitrate grows with size and smoothness, by less than the number of pixels does', () => {
  const at = (height, fps) => exportBitrate({ width: (height * 16) / 9, height, fps })
  assert.ok(at(720, 30) < at(1080, 30) && at(1080, 30) < at(1440, 30) && at(1440, 30) < at(2160, 30))
  assert.ok(at(1080, 60) > at(1080, 30) && at(1080, 60) < 2 * at(1080, 30))
  assert.ok(at(2160, 30) < 4 * at(1080, 30))
})

test('an encoder is trusted only when its colour is the HD one', () => {
  assert.equal(encoderRange(252, 55), 'full')
  assert.equal(encoderRange(235, 63), 'video')
  // The older colour matrix, in both ranges, and a black picture.
  assert.equal(encoderRange(255, 76), undefined)
  assert.equal(encoderRange(235, 81), undefined)
  assert.equal(encoderRange(16, 16), undefined)
})
