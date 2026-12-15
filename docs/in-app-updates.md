# In-app updates

MiniVidCut checks GitHub Releases shortly after launch. When a newer signed
version is published, it downloads in the background if enabled in Settings →
Updates. Otherwise a corner card offers **Download update** and **What’s new**.
The title-bar indicator opens and closes the card throughout the update. During
the download it shows the percentage when the package size is known, and the card
adds the downloaded size, speed, and estimated time remaining as available.

Once the update is ready, **Restart now** installs it and reopens MiniVidCut.
**Later** hides the card and the update installs when you close the app. For an
available update, **Skip this version** snoozes that release until a newer one
appears or you check manually from Settings → Updates.

## Why signing is required

Tauri verifies every update with the public key baked into
`src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). Signature checking
cannot be disabled, so an update can only come from someone holding the
matching private key. Update URLs are HTTPS-only in production builds.

## Keys

A keypair has been generated for this project:

- Public key: `~/.tauri/minividcut.key.pub` — already embedded in
  `src-tauri/tauri.conf.json`; safe to share.
- Private key: `~/.tauri/minividcut.key` — **secret**. Keep a secure backup;
  if it is lost, existing installs can no longer be updated.

The private key is not in this repository. To let GitHub Actions sign release
updates, add its **contents** (the whole file, not a path) as a repository
secret named `TAURI_SIGNING_PRIVATE_KEY` under Settings → Secrets and
variables → Actions. The key has no password, so no password secret is needed.

## Publishing an update

Releases are built by the **Release** workflow for Windows, macOS (Apple Silicon and
Intel) and Linux; see `cross-platform-builds.md` for the full procedure and the
secrets it needs. `latest.json` lists every platform
(`windows-x86_64`, `darwin-aarch64`, `darwin-x86_64`, `linux-x86_64`), and the workflow
refuses to create the draft unless every file matches its signature and the manifest.
The manual steps below remain for building a single platform locally. Never replace files
on a release that is already the latest: a copy of the app that checked just
before the swap holds a signature for the old file and fails until restarted.
Upload everything to a draft first, check it, then publish.

1. Bump the version in `package.json`, `src-tauri/tauri.conf.json` and
   `src-tauri/Cargo.toml`, and add the release notes to `CHANGELOG.md`. The
   manifest generator takes notes for the matching version from the changelog.
   Use `--notes` to override them. The in-app card shows up to eight lines.
2. Build with the signing key (see *Building locally*).
3. Check the artifacts:

   ```powershell
   node scripts/verify-update-artifacts.mjs `
     --installer src-tauri/target/release/bundle/nsis/MiniVidCut_X.Y.Z_x64-setup.exe `
     --signature src-tauri/target/release/bundle/nsis/MiniVidCut_X.Y.Z_x64-setup.exe.sig `
     --manifest  src-tauri/target/release/bundle/nsis/latest.json --version X.Y.Z
   ```

   It fails if the installer does not match its signature for the public key in
   `tauri.conf.json`, or if the manifest does not describe that installer.
4. Create the release as a **draft** with the installer, the `.sig` file and
   `latest.json` attached, then publish it. The app reads
   `releases/latest/download/latest.json`, so the published release must be the
   latest one.
5. Download `latest.json` from the published release and compare the installer's
   SHA-256 with the asset digest GitHub shows.

Verify a whole release folder with
`node scripts/verify-update-artifacts.mjs --dir release-assets --manifest release-assets/latest.json --version X.Y.Z`.

The **Build signed Windows installer** workflow re-signs only the Windows installer of an
existing release. It merges its entry into the release's published `latest.json` (macOS and
Linux entries are kept) and refuses to run if it cannot read that file. It can do steps 2 to 4 in CI, but it
needs the Authenticode certificate secrets and `TAURI_SIGNING_PRIVATE_KEY`; if
either is missing it fails early rather than producing an installer users cannot
update from.

## Building locally

`npm run tauri build` needs the private key in the environment (Tauri does not
read `.env` files for this). On PowerShell:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content "$HOME\.tauri\minividcut.key" -Raw
npm run tauri build
```

The signed installer, `.sig` file and a locally generated `latest.json` are
written to `src-tauri/target/release/bundle/nsis/`. `npm run tauri dev` does
not need the key and never checks for updates.

## Testing the flow

To verify the full path, publish a release with a version higher than the
installed app and with `latest.json` attached, then launch the installed app.
With background downloads off, open **What’s new**, then start a download.
Confirm the editor stays usable and the title-bar control still shows progress
after hiding the card. Reopen it from the title bar and check that it shows the
same transfer. Once the download is ready, confirm that selecting **Later**
leaves **Update ready** in the title bar. Test both **Restart now** and installing
on close. A development browser session skips the native update check.

The manifest generator can also be run on its own:

```powershell
node scripts/create-update-manifest.mjs --installer <setup.exe> --signature <setup.exe.sig> --version 1.3.0 --out latest.json
```
