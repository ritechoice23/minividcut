# Cross-platform builds and releases

MiniVidCut ships for **Windows (x64)**, **macOS (Apple Silicon and Intel)** and **Linux (x64)**. Every installer is built by GitHub Actions; nothing is built by hand any more.

| Workflow | When it runs | What it does |
| --- | --- | --- |
| `ci.yml` | every push to `main` and every pull request | Type-checks, runs the JavaScript tests, and runs `cargo test` on Windows, Linux, macOS (Apple Silicon) and macOS (Intel) |
| `release.yml` | a pushed tag `v*`, or run by hand | Builds all four installers, signs the updates, writes and verifies `latest.json`, and creates a **draft** release if CI passed for the tagged commit |
| `mirror-build-dependencies.yml` | run by hand, and when `scripts/binaries.lock.json` changes | Copies the pinned third-party downloads to this repository (see below) |
| `sign-windows.yml`, `sign-with-signpath.yml` | by hand | Optional Authenticode signing of an existing release's Windows installer |

## Version numbers

From 2.0 on, each number stops at 9 and then carries over to the one before it:

- A normal release raises the middle number: `2.0`, `2.1`, `2.2` … `2.9`.
- After `2.9` comes `3.0`. There is never a `2.10`.
- A small fix to a release raises the last number, which stops at 9 as well: after `2.4.9` comes `2.5.0`.

The files always hold all three numbers (`2.1.0`, tag `v2.1.0`), because the installers and the updater need them. `node scripts/check-release-version.mjs` refuses a number that breaks this, in CI and in the release.

## Cutting a release

1. Bump the version in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`, and add a `## X.Y.Z` section to `CHANGELOG.md`. `node scripts/check-release-version.mjs` checks all six agree; CI and the release run it.
2. Merge to `main`, then tag and push: `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. **Release** builds on four runners (about 25 minutes) and creates a draft release with:
   - `MiniVidCut_X.Y.Z_x64-setup.exe` (Windows), `…_aarch64.dmg` and `…_x64.dmg` (macOS), `…_amd64.AppImage`, `…_amd64.deb` and `….x86_64.rpm` (Linux);
   - the update archives and `.sig` files the in-app updater downloads;
   - `latest.json`, which lists every platform;
   - version-free copies (`MiniVidCut-windows-x64.exe`, `MiniVidCut-macos-apple-silicon.dmg`, …) so a link to `releases/latest/download/<name>` never needs editing.
4. The draft is made only if CI passed for the tagged commit. **Release** waits for CI while the installers build, so you can push the commit and the tag together. If it stops at *CI passed*:
   - **the code is at fault:** fix it and release a new commit;
   - **CI failed for another reason, or was cancelled:** re-run CI, wait for it to pass, then choose *Re-run failed jobs* on the release run. The installers are kept;
   - **CI never ran for that commit:** run **CI** from the Actions tab with the tag selected, then do the same.
5. Open the draft, install it on each system you can, then publish. The updater reads `releases/latest/download/latest.json`, so only publish a release you are ready for everyone to receive. Never replace files on a release that is already the latest.

To prove a change builds everywhere without publishing, run **Release** from the Actions tab (*Run workflow*). It builds and verifies everything and uploads the files as workflow artifacts only.

### Secrets

| Secret | Needed | Purpose |
| --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` (+ `_PASSWORD` if the key has one) | **yes** | Signs updates. The build refuses to start without it. See `in-app-updates.md` |
| `MINIVIDCUT_YOUTUBE_CLIENT_ID` / `MINIVIDCUT_YOUTUBE_CLIENT_SECRET` | yes for YouTube | Use a Google Desktop client. Public builds exclude Meta and TikTok credentials pending server-side token exchange. |
| `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` | no | Base64 `.pfx`; signs the Windows installer and app. Without it, Windows SmartScreen warns |
| `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | no | Developer ID signing and notarization. Without them the Mac app is signed ad hoc: people approve it once in **System Settings → Privacy & Security** |

## What is bundled, and where it comes from

`scripts/prepare-binaries.mjs` downloads FFmpeg, FFprobe, yt-dlp, Deno and the native speech runtime for the platform being built, checks each against the SHA-256 in `scripts/binaries.lock.json`, and lays them out in `src-tauri/binaries/`. It runs on its own from `build.rs`, from `tauri dev`/`tauri build`, and in CI with `--verify`, which also runs the tools and checks FFmpeg has the encoders and filters the app uses (libx264, libx265, AAC, `ass`, `loudnorm`, …).

- Windows and Linux FFmpeg: FFmpeg-Builds (GPL). macOS FFmpeg: martin-riedl.de static GPL builds (FFmpeg-Builds has none for macOS).
- Speech runtime: the prebuilt packages from `transcribe.cpp` (CPU and Vulkan on Windows/Linux, Metal on Apple Silicon, CPU on Intel Macs).

**Publishers delete old builds.** The FFmpeg build this project originally pinned had already vanished from GitHub, which would have broken every fresh build. So downloads try this repository's `build-dependencies` release first and the publisher second, always verifying the hash. After editing the lock file, run **Mirror build dependencies** (it also runs automatically when the lock file changes on `main`). The `build-dependencies` release is a prerelease, so it never becomes the "latest" release the updater reads.

To change a bundled tool: edit `scripts/binaries.lock.json` (URL and SHA-256 together), run `node scripts/prepare-binaries.mjs --verify`, update `docs/third-party-notices.txt`, and run the mirror workflow. FFmpeg is GPL: keep the corresponding source for each build available with the release (see `third-party-notices.txt`).

## How the packages find their libraries

The speech runtime is shared libraries:

- **Windows:** DLLs next to the executable (a Tauri resource).
- **Linux:** `.so` files in `/usr/lib/MiniVidCut/` (inside the AppImage, `usr/lib/MiniVidCut/`); the executable carries the run path `$ORIGIN/../lib/MiniVidCut` (set in `build.rs`).
- **macOS:** `.dylib` files in `Contents/Frameworks` (`bundle.macOS.frameworks`; Tauri adds the run path). Apple Silicon includes the Metal backend, so it has its own file, `tauri.macos-aarch64.conf.json`, next to `tauri.macos-x86_64.conf.json`. The release workflow passes the right one with `--config`.

Platform settings live in `tauri.windows.conf.json`, `tauri.linux.conf.json` and `tauri.macos.conf.json`, which Tauri merges over `tauri.conf.json`.

## Building on your own machine

Install Node 24 (22.18 or newer also works), Rust, and on Linux the WebKitGTK build libraries (see the install step in `release.yml`). Then:

```sh
npm ci
npm run tauri dev      # prepares the tools for your platform first
npm run tauri build    # Windows: nsis. Linux: appimage, deb, rpm. macOS: app, dmg
```

On a Mac, a build for the CPU you are on also needs `-- --config src-tauri/tauri.macos-<aarch64|x86_64>.conf.json` so the speech libraries are bundled. `cargo test` works without it. Set `MINIVIDCUT_SKIP_PREPARE=1` to skip the download check (for example offline, once files are in place).

## What differs by platform

| Area | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Saved sign-ins (YouTube, TikTok, Meta) | Credential Manager | Keychain | Secret Service (GNOME Keyring, KWallet) |
| Title/Smart Split engine (downloaded on first use) | llama.cpp Vulkan | Metal (Apple Silicon), CPU (Intel) | Vulkan, falls back to CPU |
| Speech GPU backend | Vulkan | Metal (Apple Silicon only) | Vulkan |
| AI assistant sign-in window | console window | Terminal | first terminal found (`x-terminal-emulator`, GNOME Terminal, Konsole, …) |
| Video preview | WebView2 | WKWebView | WebKitGTK + GStreamer (AppImage bundles it; `.deb`/`.rpm` recommend it) |
| Colour looks, blurs and effects in Edits | the web view's own canvas filters | drawn by `src/canvas-filter.ts`, as WebKit has none | same as macOS |
| Voiceover | recorded in the web view | recorded by the app (`voiceover.rs`) | same as macOS |
| Hardware video encoding | NVENC, Quick Sync, AMF | VideoToolbox | NVENC, Quick Sync, AMF, when the driver is there |
| Stop and mark keys from any app | yes | yes | X11, or a Wayland desktop with the GlobalShortcuts portal |
| Several chosen windows | yes | yes | X11; on Wayland several can be ticked in the desktop's chooser, without following focus |
| Camera exposure, white balance and focus | driver | USB cameras, over USB | driver |
| Edits export encoded in the web view | yes | yes, when a trial works | no, measured no faster |
| Smart background removal | DirectML | Core ML, or the processor | processor |
| Stopping the title engine if the app crashes | job object | not possible; it is stopped on normal exit | kernel parent-death signal |

Not verified on real hardware by the automated checks: GPU speech and title generation on macOS and Linux, drag-and-drop, and the first-run Gatekeeper flow on a Mac. Run through `windows-release-checks.md` on each system before announcing a release.
