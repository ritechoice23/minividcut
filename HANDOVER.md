# Hand-over: MiniVidCut UI polish pass

Repo: `C:\Dev\minividcut` (Tauri 2, React 19 + zustand + Vite, Rust back end). Branch `main`, last release v1.19.0 (commit 0350886 is the website update). Nothing from this pass is committed.

## Goal

Make the UI cleaner and easier to use, with no new features. The lessons come from Claude Code's UI:
- one clear focal point
- status that is visible, persistent and actionable
- readable contrast
- consistent tokens
- everything undoable

The user approved "UI polish pass 1", which covers three things:
1. tokens and contrast
2. prominent status with Undo
3. an Activity panel

## Done so far (uncommitted, UNTESTED: no build, test or browser check has been run)

1. **`src/style.css`**
   - `--dim` raised from `#6b665e` to `#8c867b` (about 5.4:1 on `--bg`; it was about 3.4:1).
   - Bumped 10px text to 11px for the kaino, caption and update rules, via a sed script. About 10 rules still use 10px text (clip-thumbnail `em`, `.export-badge`, `.text-*`, around lines 256, 275, 966–1073 and 1068). Raise them to 11px if nothing breaks.
   - Added status-bar styles after `.status-text.error`:
     - `.timeline-status.is-error` (a boxed, wrapping error)
     - `.status-progress` (a thin progress bar)
     - `.status-action` (an inline Undo/Redo button)
   - Added a `.timeline-status` override of colour and size (`--muted`, 13px). It sits after the original rule at ~line 372, so it wins by order. Merge the two into one rule.
2. **`src/App.tsx`**, the footer near line 3664:
   - The footer now uses `role="alert"` with the `is-error` class when there is a notice.
   - It shows an export progress bar while `busy`.
   - It shows an inline **Undo** button after edits. This covers Remove pauses, Center on speaker, Split and Add clips; it is any non-empty `editStatus` while `canUndo` is true.
   - It shows **Redo** after "Undone."
   - It relies on `future.current`, `canUndo`, `undoEdit` and `redoEdit` (lines ~592–640).
   - `busy`, `summary` and `backgroundStatus` are defined earlier in the component (~line 2582).
   - I did not check that `future` and `canUndo` are in scope at the footer or that the types are right. Run `npx tsc --noEmit` first.

## Remaining

- **Verify what's there.**
  - Run `npx tsc --noEmit`, `npm test` (expected 278 passing) and `npm run build`.
  - Start the `vite` config from `.claude/launch.json` (port 1420) and check these in the Browser pane: the error box, Undo/Redo, the progress bar, and text legibility. Check at heights of 760px and below, because the `@media (max-height: 760px)` block shrinks layouts.
  - The Tauri commands do not exist in the plain browser, so stub or skip them.
- **Merge the "compact" override layer.** The tail of `style.css` is an appended override layer, so rules are declared twice. Define a single type scale (11/12/13/15/18), radii (6/8/12) and surfaces (`--bg`, `--surface`, `--card`) as tokens, then replace the hard-coded values.
- **Activity panel.** One place that lists:
  - exports, uploads, transcription, face finding and Smart Split, each with progress and a cancel button;
  - the sources of those states, which are `loading`, `preview`, `busy`/`summary`, `captionProgress`, `titleProgress`, `momentRunning`/`momentStatus` and `findingSpeaker`. Several of them are combined into `backgroundStatus` (App.tsx ~2582).
  - Suggested shape: a small button in the footer showing a count of active jobs, opening a popover. Build it as a component in a new file, not inline in `App.tsx`, which is already about 3,700 lines.
- **Next-step guidance.** One primary button that follows the state: Import, Transcribe, Split or Tighten, Export. Then quieten the secondary tools.
- **Command palette.** Add recents and shortcut hints on every row. Command entries are in `commands` in `App.tsx` (~line 3050).
- **"What will happen" sentences.** Add them for Tighten, Center and Split, matching the existing pattern in `src/export-plan.ts`.
- **First-run hints**, shown once, stored in `src/preferences.ts`.
- **Release (only if the user asks).**
  - Process: follow `docs/in-app-updates.md`.
  - Changelog: add an entry to `CHANGELOG.md`.
  - Version bump: `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `Cargo.lock` and `tauri.conf.json`.
  - Signing key: `~/.tauri/minividcut.key`, via `TAURI_SIGNING_PRIVATE_KEY`.
  - Draft first, run `node scripts/verify-update-artifacts.mjs`, then publish.
  - Website: refreshes through `website/` (`sync-content.mjs` and `sync-release.mjs`).

## Conventions and gotchas

- Plain CSS in `src/style.css`; no framework or CSS-in-JS. Files use CRLF, so use an editor that preserves line endings.
- Keep changes small and cohesive. Write tests only for logic (`tests/*.test.mjs`, run with `node --test`); UI polish needs a visual check instead.
- Don't commit unless asked. Don't touch `.github/workflows/redeploy-website.yml`: it fails because the `VERCEL_TOKEN` secret is missing, which is known and pre-existing.
- Facebook scheduling, the 29-day cap and Center on speaker on real footage are still unverified (see `CHANGELOG.md` for 1.19.0).
