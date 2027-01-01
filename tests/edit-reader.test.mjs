import assert from 'node:assert/strict'
import test from 'node:test'
import { FrameReader } from '../src/edit-reader.ts'

/** Pretend footage: frames at these times, counting how often it is opened and which frames are still held. */
function footage(times) {
  const seen = { opened: [], held: new Set() }
  return {
    seen,
    file: {
      upright: true,
      async *samples(from) {
        seen.opened.push(from)
        // Like the real one, it begins with the frame showing at `from`.
        const first = Math.max(0, times.findLastIndex(time => time <= from))
        for (const timestamp of times.slice(first)) {
          const hold = name => { const key = { name, timestamp }; seen.held.add(key); return () => { seen.held.delete(key) } }
          yield { timestamp, close: hold('sample'), toVideoFrame: () => ({ timestamp, close: hold('frame') }) }
        }
      },
    },
  }
}
const every = (step, count) => Array.from({ length: count }, (_, n) => n * step)

test('frames come in order from one pass over the file', async () => {
  const { file, seen } = footage(every(1 / 30, 60))
  const reader = new FrameReader(file)
  for (let n = 5; n < 40; n++) assert.ok(Math.abs((await reader.at(n / 30)).timestamp - n / 30) < 1e-6, `frame ${n}`)
  assert.equal(seen.opened.length, 1)
  assert.ok(seen.held.size <= 3, 'only the frame shown and the one after it are kept')
  reader.close()
  assert.equal(seen.held.size, 0)
})

test('a frame stays up until the next one starts, and faster footage skips frames', async () => {
  const slow = new FrameReader(footage([0, 0.1, 0.5]).file)
  const shown = []
  for (const time of [0, 0.05, 0.12, 0.4, 0.5, 3]) shown.push((await slow.at(time)).timestamp)
  assert.deepEqual(shown, [0, 0, 0.1, 0.1, 0.5, 0.5])
  const fast = new FrameReader(footage(every(0.25, 20)).file)
  assert.deepEqual([(await fast.at(0)).timestamp, (await fast.at(1)).timestamp, (await fast.at(2)).timestamp], [0, 1, 2])
})

test('footage that starts late shows its first frame, and going back opens it again', async () => {
  const { file, seen } = footage([0.2, 0.3, 0.4])
  const reader = new FrameReader(file)
  assert.equal((await reader.at(0)).timestamp, 0.2)
  assert.equal((await reader.at(0.4)).timestamp, 0.4)
  assert.equal((await reader.at(0.3)).timestamp, 0.3)
  assert.ok(seen.opened.length >= 2)
})

test('footage without a picture is an error, so the export can use another way', async () => {
  await assert.rejects(new FrameReader(footage([]).file).at(0))
})

test('a file that stumbles once is opened again, and given up on the second time', async () => {
  const { Footage } = await import('../src/edit-reader.ts')
  const footage = new Footage()
  assert.equal(footage.distrust('a.mp4'), true)
  assert.equal(footage.distrust('a.mp4'), false)
  assert.equal(footage.distrust('b.mp4'), true, 'another file has its own chance')
  footage.close()
})
test('reverse groups preserve frame order and release held frames',async()=>{
  const {file,seen}=footage(every(1/30,50))
  const reader=new FrameReader(file)
  for(let n=30;n>=0;n--)assert.ok(Math.abs((await reader.reverse(n/30,1/30)).timestamp-n/30)<1e-6)
  reader.close()
  assert.equal(seen.held.size,0)
  assert.ok(seen.opened.length<=6)
})
