// Downloads, verifies and lays out everything MiniVidCut bundles besides its
// own code, for one platform: FFmpeg and FFprobe, yt-dlp, Deno and the native
// speech runtime. It replaces the old PowerShell scripts so Windows, macOS and
// Linux all prepare their files the same way, locally and in CI.
//
//   node scripts/prepare-binaries.mjs [--target <rust triple>] [--dest <folder>] [--verify]
//
// Everything is pinned in scripts/binaries.lock.json by SHA-256. A download that
// does not match is rejected. Files are fetched from the project's own mirror
// first (see .github/workflows/mirror-build-dependencies.yml) and from the
// original publisher when the mirror does not have them, because upstream
// projects delete old builds.
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const lockPath = path.join(root, 'scripts', 'binaries.lock.json')

export const TARGETS = ['x86_64-pc-windows-msvc', 'x86_64-unknown-linux-gnu', 'aarch64-apple-darwin', 'x86_64-apple-darwin']

export function hostTarget(platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64') return 'x86_64-pc-windows-msvc'
  if (platform === 'linux' && arch === 'x64') return 'x86_64-unknown-linux-gnu'
  if (platform === 'darwin' && arch === 'arm64') return 'aarch64-apple-darwin'
  if (platform === 'darwin' && arch === 'x64') return 'x86_64-apple-darwin'
  throw new Error(`MiniVidCut is built for Windows x64, Linux x64 and macOS; ${platform}/${arch} is not supported.`)
}

export const isWindowsTarget = target => target.includes('windows')
export const isMacTarget = target => target.includes('apple-darwin')

export function readLock() {
  return JSON.parse(fs.readFileSync(lockPath, 'utf8'))
}

export function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue
    const key = argv[i].slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) args[key] = 'true'
    else {
      args[key] = next
      i += 1
    }
  }
  return args
}

const sha256File = file => {
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(1 << 20)
    for (let read; (read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0;) hash.update(buffer.subarray(0, read))
  } finally {
    fs.closeSync(fd)
  }
  return hash.digest('hex')
}

const log = message => console.log(`[binaries] ${message}`)

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...options })
  if (result.error) throw new Error(`Could not run ${command}: ${result.error.message}`)
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status}): ${(result.stderr || result.stdout || '').trim()}`)
  return result.stdout
}

/** Windows' own bsdtar reads zip, tar.gz and tar.xz; a Git-for-Windows tar on PATH cannot read zip. */
const tarProgram = () => (process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar')

export function extract(archive, format, into, members = []) {
  fs.mkdirSync(into, { recursive: true })
  if (format === 'zip' && process.platform === 'linux') run('unzip', ['-q', '-o', archive, ...members, '-d', into])
  else run(tarProgram(), ['-xf', archive, '-C', into, ...members])
}

export async function download(urls, destination, sha256) {
  let lastError
  for (const url of urls) {
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15 * 60_000) })
        if (response.status === 404) throw Object.assign(new Error(`404 for ${url}`), { missing: true })
        if (!response.ok || !response.body) throw new Error(`${response.status} for ${url}`)
        const hash = crypto.createHash('sha256')
        const out = fs.createWriteStream(destination)
        for await (const chunk of response.body) {
          hash.update(chunk)
          if (!out.write(chunk)) await new Promise(resolve => out.once('drain', resolve))
        }
        await new Promise((resolve, reject) => out.end(error => (error ? reject(error) : resolve())))
        const actual = hash.digest('hex')
        if (actual !== sha256) throw new Error(`SHA-256 mismatch for ${url}: expected ${sha256}, got ${actual}`)
        return url
      } catch (error) {
        lastError = error
        if (error.missing || /SHA-256 mismatch/.test(error.message)) break
        if (attempt < 4) await new Promise(resolve => setTimeout(resolve, 2000 * attempt))
      }
    }
    log(`could not use ${url}: ${lastError.message}`)
  }
  throw new Error(`Could not download a verified copy of ${path.basename(destination)}.\n${lastError?.message ?? ''}`)
}

export function sourcesFor(asset, lock) {
  const mirror = process.env.MINIVIDCUT_BINARY_MIRROR ?? lock.mirror
  return [mirror ? `${mirror.replace(/\/$/, '')}/${asset.name}` : null, asset.url].filter(Boolean)
}

async function fetchAsset(asset, lock, folder) {
  const file = path.join(folder, asset.name)
  if (fs.existsSync(file) && sha256File(file) === asset.sha256) return file
  // A folder of already-downloaded files (MINIVIDCUT_BINARY_CACHE) saves the trip, for offline work or a CI cache.
  const cached = process.env.MINIVIDCUT_BINARY_CACHE && path.join(process.env.MINIVIDCUT_BINARY_CACHE, asset.name)
  if (cached && fs.existsSync(cached) && sha256File(cached) === asset.sha256) {
    log(`using cached ${asset.name}`)
    fs.copyFileSync(cached, file)
    return file
  }
  log(`downloading ${asset.name}`)
  const from = await download(sourcesFor(asset, lock), file, asset.sha256)
  log(`verified ${asset.name} (${from.includes(asset.url) ? 'publisher' : 'mirror'})`)
  return file
}

function place(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.copyFileSync(source, destination)
  if (process.platform === 'win32' || /\.(txt|md)$/.test(destination)) return
  fs.chmodSync(destination, 0o755)
  // Apple Silicon refuses to run a program without a valid signature, and a copy can lose one. Tauri signs
  // the sidecars again when it builds the app; this only makes them runnable for the checks before that.
  if (process.platform === 'darwin' && spawnSync('codesign', ['--verify', destination]).status !== 0) {
    spawnSync('codesign', ['--force', '--sign', '-', destination])
  }
}

/** Fetches the plain files and archives listed for a target and puts the wanted files into `dest`. */
async function prepareTools(target, config, lock, dest, staging) {
  const produced = []
  for (const asset of config.assets) {
    const archive = await fetchAsset(asset, lock, staging)
    if (asset.format === 'file') {
      const [output] = Object.values(asset.extract)
      place(archive, path.join(dest, output))
      produced.push(output)
      continue
    }
    const unpacked = path.join(staging, `unpacked-${asset.name}`)
    fs.rmSync(unpacked, { recursive: true, force: true })
    extract(archive, asset.format, unpacked, Object.keys(asset.extract))
    for (const [member, output] of Object.entries(asset.extract)) {
      const found = path.join(unpacked, member)
      if (!fs.existsSync(found)) throw new Error(`${asset.name} is missing ${member}.`)
      place(found, path.join(dest, output))
      produced.push(output)
    }
  }
  return produced
}

// ------------------------------------------------------------ speech runtime

function findMsvcTool(tool) {
  const vswhere = path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  if (!fs.existsSync(vswhere)) throw new Error('Visual Studio build tools were not found.')
  const install = run(vswhere, ['-latest', '-products', '*', '-property', 'installationPath']).trim()
  const base = path.join(install, 'VC', 'Tools', 'MSVC')
  const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) return walk(full)
    return entry.name.toLowerCase() === tool && /Hostx64[\\/]x64[\\/]/.test(full) ? [full] : []
  })
  const [found] = walk(base)
  if (!found) throw new Error(`${tool} was not found in the Visual Studio build tools.`)
  return found
}

const LINK_MANIFEST = { shared: true, lib_dir: 'lib', include_dir: 'include', libraries: ['transcribe'], system_libs: [], frameworks: [], link_flags: [], library_paths: [] }

/** Lays the prebuilt runtime out as the install prefix that transcribe-cpp-sys expects through TRANSCRIBE_DIR. */
export async function prepareSpeech(target, speech, lock, dest, staging) {
  const archive = await fetchAsset(speech, lock, staging)
  const unpacked = path.join(staging, 'speech-unpacked')
  fs.rmSync(unpacked, { recursive: true, force: true })
  extract(archive, 'tar.gz', unpacked)
  const [folder] = fs.readdirSync(unpacked, { withFileTypes: true }).filter(entry => entry.isDirectory())
  if (!folder) throw new Error('The speech runtime archive has an unexpected layout.')
  const source = path.join(unpacked, folder.name)

  const windows = isWindowsTarget(target)
  const libraryName = windows ? 'transcribe.dll' : target.includes('darwin') ? 'libtranscribe.dylib' : 'libtranscribe.so'
  if (!fs.existsSync(path.join(source, libraryName))) throw new Error(`The speech runtime archive has no ${libraryName}.`)

  const prefix = path.join(staging, 'speech-install')
  fs.rmSync(prefix, { recursive: true, force: true })
  const bin = path.join(prefix, 'bin')
  const lib = path.join(prefix, 'lib')
  fs.mkdirSync(bin, { recursive: true })
  fs.mkdirSync(lib, { recursive: true })
  fs.mkdirSync(path.join(prefix, 'include'), { recursive: true })
  const wanted = windows ? /\.dll$/i : /^lib.*\.(so|dylib)$/
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (entry.isFile() && wanted.test(entry.name)) fs.copyFileSync(path.join(source, entry.name), path.join(windows ? bin : lib, entry.name))
  }
  if (fs.existsSync(path.join(source, 'licenses'))) fs.cpSync(path.join(source, 'licenses'), path.join(prefix, 'licenses'), { recursive: true })

  if (windows) {
    // The archive ships only DLLs, so build the import library the linker needs.
    const exports = run(findMsvcTool('dumpbin.exe'), ['/nologo', '/exports', path.join(bin, 'transcribe.dll')])
    const symbols = exports.split(/\r?\n/).flatMap(line => {
      const match = /^\s+\d+\s+[0-9A-F]+\s+[0-9A-F]{8}\s+(\S+)/.exec(line)
      return match ? [match[1]] : []
    })
    if (!symbols.length) throw new Error('Could not read the speech runtime exports.')
    const def = path.join(lib, 'transcribe.def')
    fs.writeFileSync(def, ['EXPORTS', ...symbols].join('\r\n') + '\r\n', 'ascii')
    run(findMsvcTool('lib.exe'), ['/nologo', '/machine:x64', `/def:${def}`, `/out:${path.join(lib, 'transcribe.lib')}`])
  }
  fs.writeFileSync(path.join(lib, 'transcribe-link.json'), JSON.stringify(LINK_MANIFEST))

  const final = path.join(dest, 'speech-native')
  fs.rmSync(final, { recursive: true, force: true })
  fs.mkdirSync(final, { recursive: true })
  fs.cpSync(prefix, path.join(final, 'install'), { recursive: true })
  return 'speech-native/install'
}

// ----------------------------------------------------------------- main flow

export function stampFor(target, config) {
  return crypto.createHash('sha256').update(JSON.stringify([target, config])).digest('hex')
}

export function expectedFiles(target, config) {
  const files = config.assets.flatMap(asset => Object.values(asset.extract))
  const speech = isWindowsTarget(target) ? 'speech-native/install/bin/transcribe.dll' : target.includes('darwin') ? 'speech-native/install/lib/libtranscribe.dylib' : 'speech-native/install/lib/libtranscribe.so'
  return [...files, speech, 'speech-native/install/lib/transcribe-link.json']
}

export async function prepare({ target, dest, force = false }) {
  const lock = readLock()
  const config = lock.targets[target]
  if (!config) throw new Error(`No pinned downloads for ${target}. Supported: ${Object.keys(lock.targets).join(', ')}.`)
  fs.mkdirSync(dest, { recursive: true })

  const stamp = stampFor(target, config)
  const stampFile = path.join(dest, `.prepared-${target}`)
  const complete = !force && fs.existsSync(stampFile) && fs.readFileSync(stampFile, 'utf8').trim() === stamp &&
    expectedFiles(target, config).every(file => fs.existsSync(path.join(dest, file)))
  if (complete) {
    log(`${target} is up to date`)
    return false
  }

  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'minividcut-binaries-'))
  try {
    await prepareTools(target, config, lock, dest, staging)
    await prepareSpeech(target, config.speech, lock, dest, staging)
    fs.writeFileSync(stampFile, `${stamp}\n`)
    log(`${target} is ready`)
    return true
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

/** Runs the downloaded tools and checks FFmpeg has what the app needs. Only possible for the host's own platform. */
export function verify(target, dest) {
  if (target !== hostTarget()) {
    log(`skipping the run check: ${target} binaries cannot run on this machine`)
    return
  }
  const suffix = isWindowsTarget(target) ? '.exe' : ''
  const tool = name => path.join(dest, `${name}-${target}${suffix}`)
  for (const name of ['ffmpeg', 'ffprobe']) {
    const first = run(tool(name), ['-version']).split(/\r?\n/)[0]
    if (!first.startsWith(`${name} version`)) throw new Error(`${name} did not identify itself: ${first}`)
    log(first)
  }
  log(run(tool('yt-dlp'), ['--version']).trim())
  log(run(tool('deno'), ['--version']).split(/\r?\n/)[0])
  const encoders = run(tool('ffmpeg'), ['-hide_banner', '-encoders'])
  const filters = run(tool('ffmpeg'), ['-hide_banner', '-filters'])
  const missing = [
    ...['libx264', 'libx265', 'aac'].filter(name => !new RegExp(`\\s${name}\\s`).test(encoders)).map(name => `encoder ${name}`),
    ...['ass', 'loudnorm', 'scale', 'crop', 'overlay'].filter(name => !new RegExp(`\\s${name}\\s`).test(filters)).map(name => `filter ${name}`),
  ]
  if (missing.length) throw new Error(`The bundled FFmpeg lacks: ${missing.join(', ')}.`)
  log('FFmpeg has the encoders and filters MiniVidCut uses')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const target = args.target ?? hostTarget()
  const dest = path.resolve(args.dest ?? path.join(root, 'src-tauri', 'binaries'))
  await prepare({ target, dest, force: args.force === 'true' })
  if (args.verify === 'true') verify(target, dest)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(`prepare-binaries: ${error.message}`)
    process.exit(1)
  })
}
