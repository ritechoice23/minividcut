import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { buildUpdateManifest, mergeManifest } from '../scripts/create-update-manifest.mjs'
import { followsNumbering, versionProblems } from '../scripts/check-release-version.mjs'
import {
  findUpdaterAssets, isPublishedAsset, missingManualInstallers, releaseName, REQUIRED_PLATFORMS, stableAliases,
} from '../scripts/release-assets.mjs'
import { checkRelease } from '../scripts/verify-update-artifacts.mjs'

const V = '1.33.0'
const files = [
  `MiniVidCut_${V}_x64-setup.exe`, `MiniVidCut_${V}_x64-setup.exe.sig`,
  `MiniVidCut_${V}_aarch64.app.tar.gz`, `MiniVidCut_${V}_aarch64.app.tar.gz.sig`, `MiniVidCut_${V}_aarch64.dmg`,
  `MiniVidCut_${V}_x64.app.tar.gz`, `MiniVidCut_${V}_x64.app.tar.gz.sig`, `MiniVidCut_${V}_x64.dmg`,
  `MiniVidCut_${V}_amd64.AppImage`, `MiniVidCut_${V}_amd64.AppImage.sig`, `MiniVidCut_${V}_amd64.deb`, `MiniVidCut-${V}-1.x86_64.rpm`,
]

test('every platform the updater serves has exactly one file', () => {
  assert.deepEqual(findUpdaterAssets(files), {
    'windows-x86_64': `MiniVidCut_${V}_x64-setup.exe`,
    'darwin-aarch64': `MiniVidCut_${V}_aarch64.app.tar.gz`,
    'darwin-x86_64': `MiniVidCut_${V}_x64.app.tar.gz`,
    'linux-x86_64': `MiniVidCut_${V}_amd64.AppImage`,
  })
  assert.throws(() => findUpdaterAssets(files.filter(name => !name.includes('aarch64.app'))), /Apple Silicon/)
  assert.deepEqual(missingManualInstallers(files), [])
  assert.deepEqual(missingManualInstallers(files.filter(name => !name.endsWith('.rpm'))), ['RPM package'])
})

test('the two Mac builds get different archive names, and a name that already has a CPU is left alone', () => {
  assert.equal(releaseName('MiniVidCut.app.tar.gz', V, 'aarch64-apple-darwin'), `MiniVidCut_${V}_aarch64.app.tar.gz`)
  assert.equal(releaseName('MiniVidCut.app.tar.gz.sig', V, 'x86_64-apple-darwin'), `MiniVidCut_${V}_x64.app.tar.gz.sig`)
  assert.equal(releaseName(`MiniVidCut_${V}_x64.app.tar.gz`, V, 'x86_64-apple-darwin'), `MiniVidCut_${V}_x64.app.tar.gz`)
  assert.equal(releaseName(`MiniVidCut_${V}_x64-setup.exe`, V, undefined), `MiniVidCut_${V}_x64-setup.exe`)
  assert.throws(() => releaseName('MiniVidCut.app.tar.gz', V, undefined), /which Mac CPU/)
})

test('only installers and their signatures are published', () => {
  for (const name of files) assert.equal(isPublishedAsset(name), true, name)
  assert.equal(isPublishedAsset('MiniVidCut.app.tar.gz'), true)
  assert.equal(isPublishedAsset('MiniVidCut.exe'), false)
  assert.equal(isPublishedAsset(`MiniVidCut_${V}_amd64.deb.sig`), false)
  assert.equal(isPublishedAsset('latest.json'), false)
})

test('stable download names exist for every installer and never collide', () => {
  const aliases = stableAliases(files)
  assert.equal(new Set(aliases.map(alias => alias.to)).size, aliases.length)
  assert.ok(aliases.some(alias => alias.to === 'MiniVidCut-windows-x64.exe'))
  assert.throws(() => stableAliases(files.filter(name => !name.endsWith('.deb'))), /Debian package/)
})

test('one manifest covers every platform, and merging a re-signed Windows build keeps the rest', () => {
  const platforms = Object.fromEntries(REQUIRED_PLATFORMS.map(platform => [platform, { assetName: `${platform}.bin`, signature: `sig-${platform}` }]))
  const manifest = buildUpdateManifest({ platforms, version: V, notes: 'Notes', date: '2026-12-16T00:00:00.000Z' })
  assert.deepEqual(Object.keys(manifest.platforms).sort(), [...REQUIRED_PLATFORMS].sort())
  assert.equal(manifest.platforms['linux-x86_64'].url, `https://github.com/ritechoice23/minividcut/releases/download/v${V}/linux-x86_64.bin`)

  const resigned = buildUpdateManifest({ installerName: 'new-setup.exe', signature: 'new-sig', version: V })
  const merged = mergeManifest(manifest, resigned)
  assert.equal(merged.platforms['windows-x86_64'].signature, 'new-sig')
  assert.equal(merged.platforms['darwin-aarch64'].signature, 'sig-darwin-aarch64')
  assert.equal(merged.notes, 'Notes')
  assert.throws(() => mergeManifest({ ...manifest, version: '1.32.0' }, resigned), /build every platform/)
  assert.throws(() => buildUpdateManifest({ platforms: { 'linux-x86_64': { assetName: 'a', signature: ' ' } }, version: V }), /linux-x86_64/)
})

// A throwaway key pair that signs in the same format as `tauri signer`.
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
const keyId = Buffer.from('0a7737c4abe72542', 'hex')
const b64 = buffer => buffer.toString('base64')
const pubkey = b64(Buffer.from(`untrusted comment: minisign public key\n${b64(Buffer.concat([Buffer.from('Ed'), keyId, publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)]))}\n`))
const sign = data => b64(Buffer.from(`untrusted comment: signature\n${b64(Buffer.concat([Buffer.from('ED'), keyId, crypto.sign(null, crypto.createHash('blake2b512').update(data).digest(), privateKey)]))}\ntrusted comment: x\nglobal\n`))

function release() {
  const contents = new Map()
  const names = []
  const platforms = {}
  const assets = findUpdaterAssets(files)
  for (const [platform, name] of Object.entries(assets)) {
    const data = Buffer.from(`bytes of ${name}`)
    contents.set(name, data)
    contents.set(`${name}.sig`, Buffer.from(sign(data)))
    names.push(name, `${name}.sig`)
    platforms[platform] = { assetName: name, signature: sign(data) }
  }
  const manifest = buildUpdateManifest({ platforms, version: V, date: '2026-12-16T00:00:00.000Z' })
  return { names, read: name => contents.get(name), manifest, contents }
}

test('a complete, correctly signed release passes verification', () => {
  const { names, read, manifest } = release()
  assert.deepEqual(checkRelease({ names, read, manifest, pubkey, version: V }), [])
})

test('verification catches a swapped file, a missing signature, a stray platform and a wrong version', () => {
  const { names, read, manifest, contents } = release()
  contents.set(`MiniVidCut_${V}_amd64.AppImage`, Buffer.from('replaced after signing'))
  assert.match(checkRelease({ names, read, manifest, pubkey, version: V }).join('\n'), /linux-x86_64 installer does not match its signature/)

  const unsigned = names.filter(name => name !== `MiniVidCut_${V}_x64.app.tar.gz.sig`)
  assert.match(checkRelease({ names: unsigned, read, manifest, pubkey, version: V }).join('\n'), /x64\.app\.tar\.gz has no .*\.sig/)

  const extra = { ...manifest, platforms: { ...manifest.platforms, 'linux-aarch64': manifest.platforms['linux-x86_64'] } }
  assert.match(checkRelease({ names, read, manifest: extra, pubkey, version: V }).join('\n'), /linux-aarch64, which this release does not build/)
  assert.match(checkRelease({ names, read, manifest, pubkey, version: '9.9.9' }).join('\n'), /expected 9\.9\.9/)
})

test('version files, lock files, changelog and tag must agree', () => {
  const inputs = {
    packageJson: '{"version":"1.33.0"}', packageLock: '{"version":"1.33.0"}',
    tauriConf: '{"version":"1.33.0"}', cargoToml: '[package]\nname = "x"\nversion = "1.33.0"\n',
    cargoLock: '[[package]]\nname = "minividcut"\nversion = "1.33.0"\n', changelog: '# Changelog\n\n## 1.33.0 — 2026-12-16\n\n- Notes\n',
  }
  assert.deepEqual(versionProblems(inputs, 'v1.33.0'), [])
  assert.match(versionProblems({ ...inputs, cargoLock: inputs.cargoLock.replace('1.33.0', '1.32.0') }).join('\n'), /Cargo\.lock says 1\.32\.0/)
  assert.match(versionProblems(inputs, 'v1.34.0').join('\n'), /does not match/)
  assert.match(versionProblems({ ...inputs, changelog: '# Changelog\n' }).join('\n'), /no "## 1\.33\.0"/)
})

test('after 2.9 comes 3.0, never 2.10', () => {
  for (const version of ['1.50.0', '2.0.0', '2.9.0', '2.9.9', '3.0.0', '10.0.0']) assert.ok(followsNumbering(version), version)
  for (const version of ['2.10.0', '2.0.10', '3.11.2', '2.0', 'v2.0.0', '', undefined]) assert.ok(!followsNumbering(version), String(version))
})
