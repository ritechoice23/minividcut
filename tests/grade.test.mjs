import assert from 'node:assert/strict'
import test from 'node:test'
import { bright, colorOf, colorTable, curveTable, readGrade, TABLE } from '../src/grade/grade.ts'
import { gradeFrom } from '../src/grade/words.ts'
import { matchGrade, matchRoom, measure, middleOf } from '../src/grade/match.ts'
import { applyTable } from '../src/grade/render.ts'

const near = (a, b, by = 0.01) => assert.ok(a.every((value, at) => Math.abs(value - b[at]) <= by), `${a} is not near ${b}`)

test('a grade that says nothing changes no color, and the table agrees with it', () => {
  for (const c of [[0, 0, 0], [0.2, 0.5, 0.9], [1, 1, 1], [0.6, 0.4, 0.3]]) near(colorOf({})(c), c, 1e-9)
  const pixels = Uint8ClampedArray.from([10, 120, 250, 255, 0, 0, 0, 255, 255, 255, 255, 128])
  const same = pixels.slice()
  applyTable(pixels, colorTable({}))
  assert.deepEqual(pixels, same)
  assert.equal(colorTable({}).length, TABLE ** 3 * 4)
})
test('each control does what it is called', () => {
  const grey = [0.4, 0.4, 0.4], of = (grade, c = grey) => colorOf(grade)(c)
  assert.ok(bright(of({ exposure: 0.5 })) > 0.5 && bright(of({ exposure: -0.5 })) < 0.35)
  assert.ok(of({ temperature: 40 })[0] > of({ temperature: 40 })[2])
  assert.ok(bright(of({ shadows: 60 }, [0.15, 0.15, 0.15])) > 0.17 && Math.abs(bright(of({ shadows: 60 }, [0.9, 0.9, 0.9])) - 0.9) < 0.02)
  near(of({ saturation: 0 }, [0.8, 0.3, 0.2]), Array(3).fill(bright([0.8, 0.3, 0.2])))
  near(of({ curves: { curve: [[0, 0], [0.4, 0.6], [1, 1]] } }), [0.6, 0.6, 0.6], 0.005)
  const blue = [0.2, 0.3, 0.8]
  near(of({ bands: { reds: { h: 40, s: 40, l: 20 } } }, blue), blue, 1e-6)
  const skin = [0.55, 0.35, 0.27], cloth = [0.2, 0.19, 0.24]
  near(of({ calm: 100 }, skin), skin, 0.02)
  assert.ok(Math.max(...of({ calm: 100 }, cloth)) - Math.min(...of({ calm: 100 }, cloth)) < 0.03)
  near(of({ exposure: 2, amount: 0 }, skin), skin, 1e-9)
})
test('a curve goes through its points and never turns back', () => {
  const table = curveTable([[0, 0], [0.1, 0.4], [0.5, 0.45], [1, 1]])
  assert.ok(Math.abs(table[Math.round(0.5 * 1023)] - 0.45) < 0.002)
  assert.ok(table.every((value, at) => !at || value >= table[at - 1] - 1e-7))
})
test('a saved grade keeps what can be used', () => {
  let left = 0
  assert.deepEqual(readGrade({ exposure: 9, contrast: 10, saturation: 100, nothing: 1, curves: { red: [[0, 0], [0, 1]] }, bands: { reds: { h: 1, s: 2, l: 3 } } }, () => left++), { contrast: 10, bands: { reds: { h: 1, s: 2, l: 3 } } })
  assert.equal(left, 3)
  assert.equal(readGrade({ amount: 50 }), undefined)
})
test('a grade can be written in words and changed a part at a time', () => {
  const grade = gradeFrom('exposure 0.3; curve 0,0 0.5,0.6 1,1; oranges -4 10; light 60 30 90 100 45')
  assert.deepEqual(grade, { exposure: 0.3, curves: { curve: [[0, 0], [0.5, 0.6], [1, 1]] }, bands: { oranges: { h: -4, s: 10, l: 0 } }, light: { x: 60, y: 30, size: 90, inside: 100, outside: 45 } })
  assert.deepEqual(gradeFrom('exposure none; curve none; contrast=5; light none; oranges none', grade), { contrast: 5 })
  assert.deepEqual(gradeFrom('darksaturation 20'), { darkSaturation: 20 })
  for (const wrong of ['exposure 9', 'glow 3', 'contrast', 'curve 0 0 0 1', 'light 1 2']) assert.throws(() => gradeFrom(wrong), /cannot be used/, wrong)
})
/** A frame with a round head before a wall. */
function scene(skin, wall) {
  const w = 120, h = 200, pixels = new Uint8ClampedArray(w * h * 4), alpha = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const head = ((x - 60) / 25) ** 2 + ((y - 70) / 32) ** 2 < 1 || (y > 110 && Math.abs(x - 60) < 50), at = y * w + x
    const shade = 0.75 + 0.5 * x / w
    alpha[at] = head ? 255 : 0
    ;(head ? skin.map(c => c * shade) : wall).forEach((c, n) => { pixels[at * 4 + n] = c * 255 })
    pixels[at * 4 + 3] = 255
  }
  return measure(pixels, w, h, alpha)
}
test('a face filmed in another light comes back to its approved color, and a wall too', () => {
  const approved = scene([0.62, 0.41, 0.34], [0.67, 0.66, 0.63])
  for (const [skin, wall] of [[[0.48, 0.27, 0.13], [0.89, 0.79, 0.52]], [[0.5, 0.36, 0.4], [0.5, 0.55, 0.7]]]) {
    const filmed = scene(skin, wall), grade = matchGrade(filmed, approved)
    near(colorOf(grade)(filmed.skin[1]), approved.skin[1], 0.035)
    near(colorOf(matchRoom(filmed, approved))(filmed.room), approved.room, 0.05)
    assert.deepEqual(readGrade(grade), grade)
  }
  const same = colorOf(matchGrade(approved, approved))(approved.skin[1])
  near(same, approved.skin[1], 0.02)
})
test('a dark face is not lifted past the limit, nor measured where there is none', () => {
  const dark = scene([0.15, 0.1, 0.08], [0.3, 0.3, 0.3]), light = scene([0.9, 0.7, 0.6], [0.9, 0.9, 0.9])
  assert.ok(bright(colorOf(matchGrade(dark, light))(dark.skin[1])) <= bright(dark.skin[1]) * 1.75)
  assert.equal(measure(new Uint8ClampedArray(400).fill(120), 10, 10).skin, undefined)
  assert.deepEqual(middleOf([dark]).skin, dark.skin)
})
test('a verse breaks where it breathes', async () => {
  const { balanceRows, phrases } = await import('../src/styles/rows.ts')
  const words = 'You will succeed in whatever you choose to do, and light will shine on the road ahead of you.'.split(' ').map(text => ({ text, wide: text.length * 46 }))
  const row = balanceRows(words, 20, 900, undefined, true)
  assert.notEqual(row[8], row[9], 'the comma ends a row')
  const said = words.map((word, at) => ({ text: word.text, start: at, end: at + 0.9 }))
  assert.equal(phrases(said, 9).reduce((sum, size) => sum + size, 0), words.length)
  assert.deepEqual(phrases(said, 9).slice(0, 1), [9])
})
