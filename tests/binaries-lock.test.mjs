import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { expectedFiles, hostTarget, readLock, sourcesFor, stampFor, TARGETS } from '../scripts/prepare-binaries.mjs'

const lock = readLock()
const REQUIRED_OUTPUTS = ['ffmpeg', 'ffprobe', 'yt-dlp', 'deno']

test('every supported platform pins the tools the app launches by name', () => {
  assert.deepEqual(Object.keys(lock.targets).sort(), [...TARGETS].sort())
  for (const [target, config] of Object.entries(lock.targets)) {
    const outputs = config.assets.flatMap(asset => Object.values(asset.extract))
    const suffix = target.includes('windows') ? '.exe' : ''
    for (const tool of REQUIRED_OUTPUTS) assert.ok(outputs.includes(`${tool}-${target}${suffix}`), `${target} has no ${tool}`)
    for (const license of ['ffmpeg-COPYING.txt', 'deno-LICENSE.txt']) assert.ok(outputs.includes(license), `${target} has no ${license}`)
  }
})

test('every download is pinned by a SHA-256 and a name that is the same wherever the file is the same', () => {
  const seen = new Map()
  for (const config of Object.values(lock.targets)) {
    for (const asset of [...config.assets, config.speech]) {
      assert.match(asset.sha256, /^[0-9a-f]{64}$/, asset.name)
      assert.match(asset.url, /^https:\/\//, asset.name)
      assert.ok(!/[\\/]/.test(asset.name), `${asset.name} must be a plain file name so it can be mirrored`)
      assert.equal(seen.get(asset.name) ?? asset.sha256, asset.sha256, `${asset.name} is listed with two different checksums`)
      seen.set(asset.name, asset.sha256)
    }
  }
})

test('the files bundled into the installers are the files the build config expects', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'))
  for (const tool of config.bundle.externalBin) {
    const name = tool.split('/').pop()
    for (const [target, entry] of Object.entries(lock.targets)) {
      const suffix = target.includes('windows') ? '.exe' : ''
      assert.ok(expectedFiles(target, entry).includes(`${name}-${target}${suffix}`), `${target} would not provide ${tool}`)
    }
  }
  for (const source of Object.keys(config.bundle.resources).filter(key => key.startsWith('binaries/') && !key.includes('*'))) {
    const relative = source.replace(/^binaries\//, '')
    for (const [target, entry] of Object.entries(lock.targets)) {
      assert.ok(expectedFiles(target, entry).includes(relative) || relative.startsWith('speech-native/install/licenses/'), `${target} would not provide ${source}`)
    }
  }
})

test('the macOS bundle lists exactly the speech libraries each Mac build ships', () => {
  for (const [target, file] of [['aarch64-apple-darwin', 'tauri.macos-aarch64.conf.json'], ['x86_64-apple-darwin', 'tauri.macos-x86_64.conf.json']]) {
    const frameworks = JSON.parse(fs.readFileSync(new URL(`../src-tauri/${file}`, import.meta.url), 'utf8')).bundle.macOS.frameworks
    assert.ok(frameworks.every(name => name.endsWith('.dylib')))
    assert.ok(frameworks.some(name => name.endsWith('/libtranscribe.dylib')))
    assert.equal(frameworks.some(name => name.endsWith('/libggml-metal.dylib')), target === 'aarch64-apple-darwin', 'only Apple Silicon has the Metal backend')
  }
})

test('downloads try the project mirror first and the publisher second', () => {
  const asset = lock.targets['x86_64-pc-windows-msvc'].speech
  const [mirror, publisher] = sourcesFor(asset, lock)
  assert.equal(mirror, `${lock.mirror}/${asset.name}`)
  assert.equal(publisher, asset.url)
  assert.deepEqual(sourcesFor(asset, { ...lock, mirror: undefined }), [asset.url])
})

test('a changed pin invalidates what was already downloaded', () => {
  const config = lock.targets['x86_64-unknown-linux-gnu']
  assert.equal(stampFor('t', config), stampFor('t', structuredClone(config)))
  const changed = structuredClone(config)
  changed.assets[0].sha256 = '0'.repeat(64)
  assert.notEqual(stampFor('t', config), stampFor('t', changed))
})

test('platforms are recognised, and unsupported ones are refused', () => {
  assert.equal(hostTarget('win32', 'x64'), 'x86_64-pc-windows-msvc')
  assert.equal(hostTarget('linux', 'x64'), 'x86_64-unknown-linux-gnu')
  assert.equal(hostTarget('darwin', 'arm64'), 'aarch64-apple-darwin')
  assert.equal(hostTarget('darwin', 'x64'), 'x86_64-apple-darwin')
  assert.throws(() => hostTarget('linux', 'arm64'), /not supported/)
})
