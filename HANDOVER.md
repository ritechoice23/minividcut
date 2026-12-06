# MiniVidCut UI polish handover

MiniVidCut 1.20.0 includes the UI polish pass and the follow-up work on editing guidance.

## Implemented

- Consolidated the compact editor styles and applied shared typography, corner radii, and surface tokens. The footer uses 13px text and keeps the compact timeline layout at window heights of 760px and below.
- The timeline footer shows dismissible notices alongside background activity. Its Undo and Redo buttons cover clip and timeline edits, including the crop change from Center on speaker. Replacing the source starts a new edit history.
- The Activity button shows how many jobs are running. The panel shows exports, uploads, caption and timeline transcription, speaker detection, and Smart Split, with progress and cancellation. Import, preview preparation, and clip title generation also show their current stages. Speaker cancellation stops the native FFmpeg process or exits between face-detection samples, depending on the stage.
- The editor highlights Import, Transcribe, Split, Tighten, or Export as the next step. Silent videos can continue to time-based splitting. First-run hints are saved per installation.
- Ctrl K shows recent commands and labels keyboard shortcuts. Tighten, Center on speaker, and Split explain their effect before the edit.

## Verification

- TypeScript and the production frontend build passed. The JavaScript suite passed 283 tests. The Rust suite passed 194 tests, with 16 opt-in tests excluded by the suite defaults.
- Edge checks covered notice dismissal and the Activity empty state at 1280 × 760. At 1100 × 680, checks covered clip and crop Undo/Redo, speaker, export and upload progress, and cancellation of those jobs, timeline transcription and Smart Split using stubbed Tauri commands. The Activity panel and footer also fit at the desktop minimum of 820 × 650.
- Edge checks against the production frontend covered the guided edit sequence, persisted hints, command recents, and time-based splitting for silent video at 820 × 650, with stubbed Tauri commands.
- Live uploads, Facebook scheduling and its 29-day limit, and speaker detection on production footage remain unverified.

## Release process

Release only when requested. Follow `docs/in-app-updates.md`, add an entry to `CHANGELOG.md`, and update versions in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`. Set `TAURI_SIGNING_PRIVATE_KEY` to use the signing key at `~/.tauri/minividcut.key`. Draft the release, then run `node scripts/verify-update-artifacts.mjs` before publishing. The website uses `website/scripts/sync-content.mjs` and `website/scripts/sync-release.mjs`. The website redeploy workflow already requires a missing `VERCEL_TOKEN` secret.
