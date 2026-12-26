# Windows release verification

Run these checks on a fresh Windows x64 machine using the exact installer
intended for release. Record the installer SHA-256, Windows version, GPU,
driver version, source media, and results.

- In Explorer check the download badge on the setup executable and the plain
  scissors icon on the installed app. Open setup at 100% and 150% scaling.
  Check the displayed version, per-user folder, Browse, keyboard navigation,
  and Cancel. Try a fresh install with the desktop shortcut on and another
  with it off. Verify that an in-app update skips the setup dialog.
- Install without system FFmpeg or developer tools. Check the first launch
  and WebView2 installation if the runtime is missing.
- Open a long phone recording that needs a compatibility preview. Time the
  first playable frame, scrub near the end, then switch files while a preview
  is building and check that the old job stops.
- Create named clips, edit captions and framing, close and reopen, and resume
  the draft. Repeat after moving the source file and locating it again.
- Generate captions with a fresh profile, then disconnect the network and
  generate captions again. Export a portrait clip with those captions.
- Export ten clips in each orientation. Record time to first saved clip,
  total duration, and the encoder reported for each clip. Repeat on a
  CPU-only machine and on supported GPU hardware.
- Cancel after a clip is saved. Play the saved files and check for leftover
  temporary files. Retry into a nearly full test volume and check that
  failed clips leave no partial files.
- Before distributing the installer, make the complete corresponding
  source for the exact bundled FFmpeg build available alongside it. The
  third-party notice identifies the upstream revision and build scripts.

## Phone camera

- Test a standard-user install and an elevated install. For an elevated install, check that the MiniVidCut Phone Camera rule allows inbound UDP for the installed executable on the private profile and local subnet only. Upgrade twice and check for duplicate rules. Uninstall elevated and confirm removal. If a user install cannot write a rule, check that pairing explains private-network access.
- On a trusted network, pair an iPhone in Safari and an Android phone in Chrome. Try QR and six digits, permission denial, expiry, a second scan, lens switching, a call, locking the screen and reconnecting. Repeat on isolated guest Wi-Fi and a hotspot. Confirm guest isolation never falls back to a relay.
- Pair four phones at once and put them in a grid. Check that each is asked only for its own tile's size, that making one fill the frame raises that one alone, and that rearranging the layout mid-take never lowers what is being written. Compare Decode and CPU against one phone filling the frame.
- Record a flash and clap with a local microphone. Check the saved file at 1080p30, 1080p60 and 2160p30. Compare Decode, Compose, Push, memory and CPU against the same scene without a phone. Hide the tile, leave Record, resume, then disconnect during a take. Check for a blank tile and uninterrupted audio.

## Setup dialog checks for contributors

The Windows bundle uses a custom NSIS template based on Tauri CLI 2.12.4.
When upgrading the CLI, compare its stock template with
`src-tauri/installer/installer.nsi` and bring over upstream fixes. Keep the
setup dialog, directory fallback and desktop shortcut choice together.
The NSIS build compiles the WPF helper using the Windows .NET Framework
compiler. The installer embeds the helper and removes it with its temporary files.

After a Windows bundle build, run the following from the project root on an
interactive Windows desktop. The fixture uses the real setup dialog and an
empty installation section. Pass `-MakeNsis` with the compiler path if the
Tauri NSIS cache is in a different location.

```powershell
powershell.exe -NoProfile -File tests/windows-setup.ps1
```

## Desktop recording checks

Run **Settings → About → Recording check** on each installed package. Verify the
five-second MP4 check and repeat with device access enabled. Make a short take with
camera, microphone and a shared window. Pause, resume and check the saved sound and
picture. Close the app and verify that the devices are released.

- **Windows** — verify the screen picker, private network phone pairing and stop shortcut.
- **macOS** — verify first launch, declined and granted permissions, then restart.
  Check that screen capture appears from 12.3 and system audio from 13. Test both
  Intel and Apple Silicon packages. Check that a Retina screen is sharp, that Command-Q asks
  before ending a recording or an export, and that an AI assistant installed with Homebrew is
  found when the app is started from the Dock.
- **Linux** — test X11 and Wayland portal selection and cancellation. Check capture
  with PulseAudio and PipeWire. Without the PipeWire plugin, check that camera and
  microphone capture still work and screen sharing is unavailable. On X11, stop a take with
  Ctrl + Shift + F9 from another app.
- **macOS and Linux** — in Edits, put a colour look, a blur and a soft-edged mask on a clip, export
  it, and compare the file with the preview. Record a voiceover and play it.
