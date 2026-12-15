// Downloads every pinned third-party file from its publisher, checks it against the SHA-256 in
// scripts/binaries.lock.json, and leaves it in a folder ready to upload to the project's own
// "build-dependencies" release. Publishers delete old builds (the FFmpeg build this project first
// pinned is already gone), so a release can only be rebuilt later from files kept here.
//
//   node scripts/mirror-binaries.mjs --out mirror
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { download, parseArgs, readLock } from './prepare-binaries.mjs'

export function uniqueAssets(lock) {
  const assets = new Map()
  for (const config of Object.values(lock.targets)) {
    for (const asset of [...config.assets, config.speech]) assets.set(asset.name, asset)
  }
  return [...assets.values()]
}

async function main() {
  const { out = 'mirror' } = parseArgs(process.argv.slice(2))
  fs.mkdirSync(out, { recursive: true })
  for (const asset of uniqueAssets(readLock())) {
    // Always from the publisher: copying the mirror onto itself would hide a bad upload.
    await download([asset.url], path.join(out, asset.name), asset.sha256)
    console.log(`verified ${asset.name}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.message)
    process.exit(1)
  })
}
