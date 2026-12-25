import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_PREFERENCES, exportFileName, fileNameExample, parsePreferences, PREFERENCES_KEY, readEditorGuidance, readPreferences, writeEditorGuidance, writePreferences } from '../src/preferences.ts'

test('editor guidance preferences retain only known hints and a bounded list of commands', () => {
  const preferences = readEditorGuidance({ getItem: () => JSON.stringify({
    seenEditorHints: ['import', 'bad', 'import', 'export'],
    recentCommandIds: ['open', 'bad id', 'open', 'export', 'play', 'caption-all', 'find', 'undo', 'redo'],
  }) })
  assert.deepEqual(preferences.seenEditorHints, ['import', 'export'])
  assert.deepEqual(preferences.recentCommandIds, ['open', 'export', 'play', 'caption-all', 'find', 'undo'])
})

test('dismissed hints and recent commands persist independently of editing preferences', () => {
  const values = new Map([[PREFERENCES_KEY, '{"defaultFormat":"landscape"}']])
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }
  const guidance = { seenEditorHints: ['import'], recentCommandIds: ['open'] }
  writeEditorGuidance(storage, guidance)
  assert.deepEqual(readEditorGuidance(storage), guidance)
  assert.equal(readPreferences(storage).defaultFormat, 'landscape')
})

test('missing or malformed preferences fall back to defaults', () => {
  assert.deepEqual(parsePreferences(null), DEFAULT_PREFERENCES)
  assert.deepEqual(parsePreferences('not json'), DEFAULT_PREFERENCES)
  assert.deepEqual(parsePreferences('[1, 2]'), DEFAULT_PREFERENCES)
})

test('new projects default to vertical shorts with compact quality', () => {
  assert.equal(DEFAULT_PREFERENCES.defaultFormat, 'portrait')
  assert.equal(DEFAULT_PREFERENCES.defaultQuality, 'compact')
  assert.deepEqual(DEFAULT_PREFERENCES.fileNameParts, { video: false, number: false, title: true })
})

test('valid saved values are kept and invalid ones are replaced individually', () => {
  const parsed = parsePreferences(JSON.stringify({
    defaultFormat: 'landscape', defaultQuality: 'ultra', fileNames: 'numbered',
    openFolderAfterExport: true, backgroundUpdates: false,
  }))
  assert.equal(parsed.defaultFormat, 'landscape')
  assert.equal(parsed.defaultQuality, DEFAULT_PREFERENCES.defaultQuality)
  assert.deepEqual(parsed.fileNameParts, { video: true, number: true, title: false })
  assert.equal(parsed.openFolderAfterExport, true)
  assert.equal(parsed.backgroundUpdates, false)
  assert.equal(parsed.snapDefault, DEFAULT_PREFERENCES.snapDefault)
})

test('preferences round-trip through storage and survive unavailable storage', () => {
  const values = new Map()
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  const next = { ...DEFAULT_PREFERENCES, defaultQuality: 'lossless' }
  assert.equal(writePreferences(storage, next), true)
  assert.ok(values.has(PREFERENCES_KEY))
  assert.deepEqual(readPreferences(storage), next)
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.deepEqual(readPreferences(broken), DEFAULT_PREFERENCES)
  assert.equal(writePreferences(broken, next), false)
})

test('clips are found on this device until an assistant is chosen and agreed to', () => {
  assert.equal(DEFAULT_PREFERENCES.aiProvider, 'local')
  assert.deepEqual(DEFAULT_PREFERENCES.aiConsent, { claude: false, codex: false, opencode: false })
  const agreed = parsePreferences(JSON.stringify({ aiProvider: 'codex', aiConsent: { codex: true }, aiQuality: 'best', aiModel: ' openai/gpt-5#high ' }))
  assert.equal(agreed.aiProvider, 'codex')
  // The one "Best" choice of earlier versions becomes more thinking, and OpenCode keeps its model.
  assert.deepEqual(agreed.aiThinking, { claude: 'medium', codex: 'medium', opencode: '' })
  assert.equal(agreed.aiModels.opencode, 'openai/gpt-5#high')
  const chosen = parsePreferences(JSON.stringify({ aiQuality: 'best', aiModels: { claude: '', codex: 'gpt-6-sol' }, aiThinking: { codex: 'high', claude: 'silly' }, aiFrames: { claude: true, codex: 'yes' } }))
  assert.deepEqual(chosen.aiModels, { claude: '', codex: 'gpt-6-sol', opencode: '' })
  assert.deepEqual(chosen.aiThinking, { claude: 'low', codex: 'high', opencode: '' })
  assert.deepEqual(chosen.aiFrames, { claude: true, codex: false, opencode: false })
  // Without saved consent an assistant is never used, even if it was selected.
  assert.equal(parsePreferences(JSON.stringify({ aiProvider: 'claude' })).aiProvider, 'local')
  assert.equal(parsePreferences(JSON.stringify({ aiProvider: 'claude', aiConsent: { claude: 'yes' } })).aiProvider, 'local')
  assert.equal(parsePreferences(JSON.stringify({ aiProvider: 'gpt', aiConsent: 5, aiQuality: 'max', aiModel: '--auto now' })).aiProvider, 'local')
  const invalid = parsePreferences(JSON.stringify({ aiQuality: 'max', aiModel: '--auto now', aiConsent: 5 }))
  assert.deepEqual(invalid.aiModels, DEFAULT_PREFERENCES.aiModels)
  assert.deepEqual(invalid.aiThinking, DEFAULT_PREFERENCES.aiThinking)
  assert.deepEqual(invalid.aiFrames, DEFAULT_PREFERENCES.aiFrames)
  assert.deepEqual(invalid.aiConsent, DEFAULT_PREFERENCES.aiConsent)
})

test('file names combine the chosen parts in a fixed order', () => {
  const clip = { title: ' Moon facts ', number: 3, video: 'Moon Tour' }
  assert.equal(exportFileName({ video: false, number: false, title: true }, clip), 'Moon facts')
  assert.equal(exportFileName({ video: true, number: true, title: false }, clip), 'Moon Tour - 03')
  assert.equal(exportFileName({ video: true, number: true, title: true }, clip), 'Moon Tour - 03 - Moon facts')
  assert.equal(exportFileName({ video: false, number: false, title: true }, { ...clip, title: undefined }), undefined)
  assert.equal(fileNameExample({ video: false, number: true, title: true }), '01 - Lava plains')
})

test('saved file name parts need at least one part', () => {
  const none = parsePreferences(JSON.stringify({ fileNameParts: { video: false, number: false, title: false } }))
  assert.deepEqual(none.fileNameParts, DEFAULT_PREFERENCES.fileNameParts)
})

test('the graphics card is used for on-device AI unless turned off', () => {
  assert.equal(DEFAULT_PREFERENCES.aiUseGpu, true)
  assert.equal(parsePreferences(JSON.stringify({ aiUseGpu: false })).aiUseGpu, false)
  assert.equal(parsePreferences(JSON.stringify({ aiUseGpu: 'no' })).aiUseGpu, true)
})

test('clips are leveled for social apps unless the person turned that off, before or since there was a choice', () => {
  const loudness = saved => parsePreferences(JSON.stringify(saved)).clipLoudness
  assert.equal(parsePreferences(null).clipLoudness, -14)
  assert.equal(loudness({ levelAudio: true }), -14)
  assert.equal(loudness({ levelAudio: false }), 0)
  assert.equal(loudness({ levelAudio: false, clipLoudness: -16 }), -16)
  assert.equal(loudness({ clipLoudness: 0 }), 0)
  assert.equal(loudness({ clipLoudness: 5 }), -14)
})

test('clip size and frame rate are kept, and an unusable one goes back to the standard', () => {
  const kept = parsePreferences(JSON.stringify({ clipResolution: 2160, clipFps: 24 }))
  assert.deepEqual([kept.clipResolution, kept.clipFps], [2160, 24])
  const odd = parsePreferences(JSON.stringify({ clipResolution: 999, clipFps: 25 }))
  assert.deepEqual([odd.clipResolution, odd.clipFps], [1080, 0])
})

test('videos are transcribed automatically unless switched off', () => {
  assert.equal(parsePreferences(null).autoTranscribe, true)
  assert.equal(parsePreferences('{"autoTranscribe":false}').autoTranscribe, false)
  assert.equal(parsePreferences('{"autoTranscribe":"no"}').autoTranscribe, true)
})

test('the assistant sees the edit by default, but gets no picture before the person was told', async () => {
  const { DEFAULT_PREFERENCES, parsePreferences, seesEdit } = await import('../src/preferences.ts')
  const read = saved => parsePreferences(JSON.stringify(saved))
  const off = { claude: false, codex: false, opencode: false }
  // New here, or from before 2.0, when "off" was saved without anyone choosing it.
  for (const start of [DEFAULT_PREFERENCES, read({}), read({ aiFrames: off })]) {
    assert.equal(start.aiFrames.claude, true)
    assert.equal(seesEdit(start, 'claude'), false)
    // Restarting without having seen the notice changes nothing.
    assert.equal(seesEdit(read(start), 'claude'), false)
    assert.equal(seesEdit(read({ ...start, aiFramesTold: true }), 'claude'), true)
    // Turned off stays off.
    assert.equal(seesEdit(read({ ...start, aiFrames: off, aiFramesTold: true }), 'claude'), false)
  }
  // Someone who had picked for each assistant keeps exactly that.
  const picked = read({ aiFrames: { claude: true, codex: false } })
  assert.deepEqual([seesEdit(picked, 'claude'), seesEdit(picked, 'codex')], [true, false])
})
