import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAss, parseSrt, parseSubtitles, toAss, toSrt } from '../src/subtitles.ts'

test('SubRip files are read, tidied and put in order', () => {
  const input = '\uFEFF2\r\n00:00:04,000 --> 00:00:06,500\r\n<i>Second</i> line\r\nwraps\r\n\r\n1\r\n00:00:01,000 --> 00:00:02,250\r\n{\\an8}Hello &amp; welcome\r\n\r\n3\r\n00:00:07,000 --> 00:00:06,000\r\nbackwards\r\n\r\nnot a cue at all\r\n'
  assert.deepEqual(parseSrt(input), [
    { start: 1, end: 2.25, text: 'Hello & welcome' },
    { start: 4, end: 6.5, text: 'Second line wraps' },
  ])
})

test('WebVTT timing without hours, with settings, and notes are handled', () => {
  const input = 'WEBVTT\n\nNOTE a comment\nthat spans lines\n\n00:01.500 --> 00:03.000 align:start position:0%\nHi there\n\n1:00:00.000 --> 1:00:01.000\nAn hour in\n'
  assert.deepEqual(parseSubtitles('a.vtt', input), [{ start: 1.5, end: 3, text: 'Hi there' }, { start: 3600, end: 3601, text: 'An hour in' }])
})

test('ASS dialogue keeps commas in the text and drops styling codes', () => {
  const input = '[Script Info]\nTitle: x\n\n[V4+ Styles]\nFormat: Name\nStyle: Default\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\b1}Well, hello{\\b0}\\Nthere, friend\nComment: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,ignored\nDialogue: 0,0:00:05.00,0:00:04.00,Default,,0,0,0,,backwards\n'
  assert.deepEqual(parseSubtitles('s.ass', input), [{ start: 1, end: 2.5, text: 'Well, hello there, friend' }])
  assert.deepEqual(parseSubtitles('noext', input), parseAss(input), 'a script header is recognised without the extension')
})

test('what is written can be read back', () => {
  const cues = [{ start: 0.5, end: 1.75, text: 'One' }, { start: 3661.123, end: 3662, text: 'Two\nlines' }]
  assert.deepEqual(parseSrt(toSrt(cues)).map(c => [c.start, c.end]), [[0.5, 1.75], [3661.123, 3662]])
  const ass = toAss(cues, 'landscape')
  assert.match(ass, /PlayResX: 1920/)
  assert.match(ass, /Dialogue: 0,1:01:01.12,1:01:02.00,Default,,0,0,0,,Two\\Nlines/)
  assert.deepEqual(parseAss(ass).map(c => [c.start, c.end, c.text]), [[0.5, 1.75, 'One'], [3661.12, 3662, 'Two lines']])
  assert.match(toAss([{ start: 0, end: 1, text: '{evil}' }]), /,,evil\n/)
})

test('junk and huge files give no cues instead of an error', () => {
  assert.deepEqual(parseSrt(''), [])
  assert.deepEqual(parseSrt('\u0000\u0001 binary \n-->\n'), [])
  const many = Array.from({ length: 5000 }, (_, i) => `${i + 1}\n00:00:${String(i % 60).padStart(2, '0')},000 --> 00:00:${String(i % 60).padStart(2, '0')},500\nx${i}\n`).join('\n')
  assert.equal(parseSrt(many).length, 4000)
})
