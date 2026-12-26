import assert from 'node:assert/strict'
import test from 'node:test'
import { microphones, openMicrophone } from '../src/microphone.ts'

/** The app side, answered by hand. `hear` says something the microphone did. */
function desktop(answers = {}) {
  const asked = []
  let events
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'X11; Linux x86_64' } })
  globalThis.window = { __TAURI_INTERNALS__: {
    transformCallback: callback => { events = callback; return 1 },
    invoke: async (command, args) => { asked.push([command, args?.microphone]); return typeof answers[command] === 'function' ? answers[command]() : answers[command] },
  } }
  let index = 0
  return { asked, hear: message => events({ message, index: index++ }) }
}
const sound = { event: 'sound', level: 0.5, seconds: 1 }
const settle = () => new Promise(resolve => setTimeout(resolve, 5))

test('outside Windows the app records the voiceover, from after the countdown', async () => {
  const app = desktop({ voiceover_finish: () => new Uint8Array([1, 2, 3]).buffer })
  const levels = [], ends = []
  const opening = openMicrophone({ device: 'Desk mic', onLevel: level => levels.push(level), onEnd: end => ends.push(end) })
  app.hear({ event: 'waiting' })
  app.hear(sound)
  const microphone = await opening
  microphone.start()
  microphone.stop()
  microphone.stop()
  await settle()
  assert.deepEqual(app.asked, [['voiceover_open', 'Desk mic'], ['voiceover_start', undefined], ['voiceover_finish', undefined]])
  assert.equal(levels[0], 128)
  assert.equal(ends.length, 1)
  assert.equal(ends[0].take.type, 'audio/wav')
  assert.equal(ends[0].take.size, 3)
})

test('stopping in the countdown keeps nothing, and a microphone pulled out keeps what was said', async () => {
  const app = desktop({ voiceover_finish: () => new Uint8Array([1]).buffer })
  const ends = []
  const open = async () => { const opening = openMicrophone({ onLevel() {}, onEnd: end => ends.push(end) }); app.hear(sound); return opening }
  ;(await open()).stop()
  assert.deepEqual(ends.pop(), { canceled: true })
  assert.deepEqual(app.asked.at(-1), ['voiceover_cancel', undefined])
})

test('a pulled out microphone, a refusal and an empty take are told apart', async () => {
  let app = desktop({ voiceover_finish: () => new Uint8Array([1]).buffer })
  const ends = []
  const listener = { onLevel() {}, onEnd: end => ends.push(end) }
  let opening = openMicrophone(listener)
  app.hear(sound)
  ;(await opening).start()
  app.hear({ event: 'ended', message: 'Gone.', kept: true })
  await settle()
  assert.equal(ends.pop().take.size, 1)

  app = desktop()
  opening = openMicrophone(listener)
  app.hear({ event: 'ended', message: 'No microphone found.', kept: false })
  await assert.rejects(opening, error => error === 'No microphone found.')

  app = desktop({ voiceover_finish: () => new ArrayBuffer(0) })
  opening = openMicrophone(listener)
  app.hear(sound)
  const microphone = await opening
  microphone.start()
  microphone.stop()
  await settle()
  assert.deepEqual(ends.pop(), {})
})

test('microphones are listed by the name the app knows them by', async () => {
  desktop({ recording_inputs: { inputs: [{ name: 'Desk mic', kind: 'microphone' }, { name: 'Webcam', kind: 'camera' }] } })
  assert.deepEqual(await microphones(), [{ value: 'Desk mic', label: 'Desk mic' }])
})
