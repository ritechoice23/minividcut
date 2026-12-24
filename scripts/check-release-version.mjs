// Fails when the version files disagree with each other, with the release tag, or with the changelog.
// A mismatch ships installers named for one version that report another, and updates then loop forever.
//
//   node scripts/check-release-version.mjs [--tag v1.33.0]

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function cargoVersion(toml) {
  return /^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(toml)?.[1]
}

export function hasChangelogEntry(changelog, version) {
  return changelog.split(/^##[ \t]+/m).slice(1).some(section => section.split(/\s+/, 1)[0] === version)
}

/**
 * Versions count like an odometer: after X.9 comes the next whole number, never X.10. The last
 * number does the same. Releases before 2.0 did not follow this.
 */
export function followsNumbering(version) {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '')?.slice(1).map(Number)
  return Boolean(parts) && (parts[0] < 2 || (parts[1] <= 9 && parts[2] <= 9))
}

/** `files` holds the text of package.json, tauri.conf.json, Cargo.toml and CHANGELOG.md. */
export function lockVersion(lock) {
  return /\[\[package\]\]\s*name = "minividcut"\s*version = "([^"]+)"/.exec(lock)?.[1]
}

export function versionProblems({ packageJson, packageLock, tauriConf, cargoToml, cargoLock, changelog }, tag) {
  const versions = {
    'package.json': JSON.parse(packageJson).version,
    'src-tauri/tauri.conf.json': JSON.parse(tauriConf).version,
    'src-tauri/Cargo.toml': cargoVersion(cargoToml),
    'package-lock.json': JSON.parse(packageLock).version,
    'src-tauri/Cargo.lock': lockVersion(cargoLock),
  }
  const problems = []
  const [first] = Object.values(versions)
  for (const [file, version] of Object.entries(versions)) {
    if (!version) problems.push(`${file} has no version.`)
    else if (version !== first) problems.push(`${file} says ${version} but package.json says ${first}.`)
  }
  if (tag && tag.replace(/^v/, '') !== first) problems.push(`The tag ${tag} does not match version ${first}.`)
  if (first && !followsNumbering(first)) problems.push(`${first} breaks the numbering: after X.9 comes the next whole number (2.9 → 3.0), and after X.Y.9 comes X.Y+1.`)
  if (first && !hasChangelogEntry(changelog, first)) problems.push(`CHANGELOG.md has no "## ${first}" section; the update card would show generic notes.`)
  return problems
}

function main() {
  const tagIndex = process.argv.indexOf('--tag')
  const tag = tagIndex > -1 ? process.argv[tagIndex + 1] : undefined
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  const problems = versionProblems(
    { packageJson: read('package.json'), packageLock: read('package-lock.json'), cargoLock: read('src-tauri/Cargo.lock'), tauriConf: read('src-tauri/tauri.conf.json'), cargoToml: read('src-tauri/Cargo.toml'), changelog: read('CHANGELOG.md') },
    tag,
  )
  if (problems.length) {
    for (const problem of problems) console.error(`✖ ${problem}`)
    process.exit(1)
  }
  console.log('✔ The version files, the changelog and the tag agree.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
