import assert from 'node:assert/strict'
import test from 'node:test'
import { findWords, replaceInCues } from '../src/replace-words.ts'

const cue = (start, text) => {
  const words = text.split(' ')
  return { start, end: start + words.length, text, words: words.map((word, at) => ({ text: word, start: start + at, end: start + at + 1 })) }
}
const texts = result => result.cues.map(entry => entry.text)

test('a word is written differently everywhere, and what stands around it stays', () => {
  const done = replaceInCues([cue(0, 'Hello jon, how are you?'), cue(10, 'Jon’s here. jonathan too')], 'jon', 'John', { whole: true })
  assert.deepEqual(texts(done), ['Hello John, how are you?', 'Jon’s here. jonathan too'])
  assert.equal(done.count, 1)
  const loose = replaceInCues([cue(10, 'Jon’s here. jonathan too')], 'jon', 'John')
  assert.deepEqual(texts(loose), ['John’s here. Johnathan too'])
  assert.equal(loose.count, 2)
  assert.deepEqual(loose.cues[0].words.map(word => word.start), [10, 11, 12, 13], 'nothing moves in time')
})

test('capital letters count only when asked, and the new words are kept as typed', () => {
  assert.equal(replaceInCues([cue(0, 'Apple apple')], 'apple', 'x', { matchCase: true }).count, 1)
  assert.deepEqual(texts(replaceInCues([cue(0, 'cost ten')], 'ten', '$10 & $&')), ['cost $10 & $&'])
})

test('one word may become several, and several one, within the same stretch of time', () => {
  const more = replaceInCues([cue(0, 'use envkit now')], 'envkit', 'Env Kit').cues[0]
  assert.deepEqual(more.words, [{ text: 'use', start: 0, end: 1 }, { text: 'Env', start: 1, end: 1.5 }, { text: 'Kit', start: 1.5, end: 2 }, { text: 'now', start: 2, end: 3 }])
  const less = replaceInCues([cue(0, 'mini vid cut rocks')], 'mini vid cut', 'MiniVidCut').cues[0]
  assert.deepEqual(less.words[0], { text: 'MiniVidCut', start: 0, end: 3 })
})

test('a phrase is found over punctuation and over two lines', () => {
  const lines = [cue(0, 'we love New'), cue(3, 'York. Yes')]
  const same = replaceInCues(lines, 'new york', 'Old Town')
  assert.deepEqual(texts(same), ['we love Old', 'Town. Yes'])
  const shorter = replaceInCues(lines, 'new york', 'Lagos')
  assert.deepEqual(texts(shorter), ['we love Lagos.', 'Yes'])
  assert.deepEqual(findWords([{ text: 'Well,' }, { text: 'yes' }], 'well yes'), [{ from: 0, to: 1 }])
})

test('only the place at a moment, and a line without word times stays without them', () => {
  const one = replaceInCues([cue(0, 'go go go')], 'go', 'stop', { at: 1.5 })
  assert.deepEqual(texts(one), ['go stop go'])
  const plain = replaceInCues([{ start: 0, end: 2, text: 'hi thre' }], 'thre', 'there').cues[0]
  assert.deepEqual(plain, { start: 0, end: 2, text: 'hi there' })
})

test('replacing with nothing takes the words out, and an empty line goes with them', () => {
  const done = replaceInCues([cue(0, 'Um,'), cue(2, 'um hello')], 'um', '', { whole: true })
  assert.deepEqual(texts(done), ['hello'])
  assert.equal(done.count, 2)
  assert.equal(replaceInCues([cue(0, 'a b')], '  ', 'x').count, 0)
})

test('two places in one word are both written', () => {
  assert.deepEqual(texts(replaceInCues([cue(0, 'say banana now')], 'an', 'AN')), ['say bANANa now'])
})

test('in an edit, one place or every file is corrected, in the language shown', async () => {
  const { replaceWords } = await import('../src/edit-words.ts')
  const { runAction } = await import('../src/edit-actions.ts')
  const media = (id, extra) => ({ id, kind: 'video', name: id, path: id, duration: 9, transcript: [cue(0, 'hi jon jon')], ...extra })
  const doc = { items: [], tracks: [], media: [media('m1'), media('m2', { language: 'French', translations: [{ language: 'French', cues: [cue(0, 'salut jon toi')] }] })], updatedAt: 1 }
  const all = replaceWords(doc, 'jon', 'John')
  assert.equal(all.count, 3)
  assert.equal(all.doc.media[1].transcript[0].text, 'hi jon jon', 'the original is not what is shown')
  assert.equal(all.doc.media[1].translations[0].cues[0].text, 'salut John toi')
  assert.equal(replaceWords(doc, 'jon', 'John', { only: { media: 'm1', at: 2.5 } }).doc.media[0].transcript[0].text, 'hi jon John')
  assert.equal(replaceWords(doc, 'zed', 'x').doc, doc)
  assert.equal(runAction('replace-words', { doc, time: 0, selection: [] }, { find: 'jon', text: 'John' }).doc.media[0].transcript[0].text, 'hi John John')
  assert.throws(() => runAction('replace-words', { doc, time: 0, selection: [] }, { find: 'zed', text: 'x' }), /not in the captions/)
})
