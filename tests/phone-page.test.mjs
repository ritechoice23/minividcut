import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as phone from '../website/app/phone/choices.ts'
import { checkOffer } from '../website/app/phone/pairing.ts'

const ask = { width: 1920, height: 1080, fps: 30, bitrate: 10_000_000, most: 2160, limit: 2160, hold: 'landscape' }

test('a phone sends the most it can, the size it was set to, or what the recording needs', () => {
  assert.equal(phone.shortFor('best', ask), 2160)
  assert.equal(phone.shortFor('match', ask), 1080)
  assert.equal(phone.shortFor(1440, ask), 1440)
  // Neither the phone nor the computer is pushed past what it can keep up with.
  assert.equal(phone.shortFor('best', ask, 1440), 1440)
  assert.equal(phone.shortFor(2160, { ...ask, limit: 1080 }), 1080)
  // An older app does not say how much it can take, so it gets what it asks for.
  assert.equal(phone.shortFor('best', { width: 1080, height: 1920, fps: 30, bitrate: 1 }), 1080)
})

test('a phone starts at 720p, and a smaller camera shows the size it has', () => {
  assert.equal(phone.START, 720)
  assert.equal(phone.shortFor(phone.START, ask), 720)
  // Its size stays the same while hidden, so showing it again is sharp at once.
  assert.equal(phone.shortFor(phone.START, { ...ask, width: 640, height: 360, most: 360 }), 720)
  assert.equal(phone.shown(720, [1080, 720, 480]), 720)
  assert.equal(phone.shown(720, [480]), 480)
  assert.equal(phone.shown(1080, [720, 480]), 720)
  assert.equal(phone.shown(720, []), 720)
  assert.equal(phone.shown('best', [480]), 'best')
})

test('only sizes the camera has are offered, and a small camera is still welcome', () => {
  assert.deepEqual(phone.sizesFor(2160), [2160, 1440, 1080, 720, 480])
  assert.deepEqual(phone.sizesFor(1080), [1080, 720, 480])
  assert.deepEqual(phone.sizesFor(360), [360])
  assert.deepEqual(phone.sizesFor(undefined), [1080, 720, 480])
  assert.deepEqual([2160, 1080, 720, 480].map(phone.lower), [1440, 720, 720, 480])
  assert.equal(phone.bitrateFor(1080, 30), 10_000_000)
  assert.equal(phone.bitrateFor(2160, 60), 24_000_000)
})

test('a sideways phone is only turned here when its own screen did not turn', () => {
  assert.equal(phone.tiltFor(0, 9.8, 0, false), 0)
  // On its left side with the screen locked. The two cameras look opposite ways.
  assert.equal(phone.tiltFor(9.8, 0, 0, false), 3)
  assert.equal(phone.tiltFor(9.8, 0, 0, true), 1)
  assert.equal(phone.tiltFor(-9.8, 0, 0, false), 1)
  // The same phone with a screen that turned along.
  assert.equal(phone.tiltFor(9.8, 0, 90, false), 0)
  assert.equal(phone.tiltFor(-9.8, 0, 270, true), 0)
  // Flat on a table, or half way, says nothing.
  assert.equal(phone.tiltFor(1, 1, 0, false), null)
  assert.equal(phone.tiltFor(7, 6.8, 0, false), null)
})

test('the phone says when turning it would fill the picture', () => {
  assert.match(phone.holdHint('landscape', 1080, 1920, 0), /sideways/)
  assert.equal(phone.holdHint('landscape', 1080, 1920, 1), '')
  assert.match(phone.holdHint('portrait', 1920, 1080, 0), /upright/)
  assert.equal(phone.holdHint('', 1920, 1080, 0), '')
  assert.equal(phone.holdHint(undefined, 0, 0, 0), '')
})

test('sound is only accepted when it was asked for', () => {
  const picture = 'm=video 9 UDP/TLS/RTP/SAVPF 114\r\na=recvonly\r\na=rtpmap:114 H264/90000\r\na=candidate:1 1 udp 1 192.168.1.5 5000 typ host\r\n'
  const sound = 'm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=recvonly\r\na=rtpmap:111 opus/48000/2\r\n'
  checkOffer('v=0\r\n' + picture)
  checkOffer('v=0\r\n' + picture + sound, true)
  assert.throws(() => checkOffer('v=0\r\n' + picture + sound))
  assert.throws(() => checkOffer('v=0\r\n' + picture, true))
  assert.throws(() => checkOffer('v=0\r\n' + picture + sound.replace('recvonly', 'sendrecv'), true))
})

test('the site lets its own phone page ask for the camera and the microphone', () => {
  const { headers } = JSON.parse(readFileSync(new URL('../website/vercel.json', import.meta.url), 'utf8'))
  const rule = headers.flatMap(entry => entry.headers).find(header => header.key === 'Permissions-Policy').value
  assert.match(rule, /camera=\(self\)/)
  assert.match(rule, /microphone=\(self\)/)
})
