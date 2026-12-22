<p align="center">
  <img src="./src-tauri/icons/128x128.png" width="80" height="80" alt="MiniVidCut logo" />
</p>

<h1 align="center">MiniVidCut</h1>

<p align="center">A free video editor and screen recorder with local AI that works offline.</p>

<p align="center">
  <a href="https://github.com/ritechoice23/minividcut/releases/latest"><strong>Download</strong></a> ·
  <a href="https://minividcut.zionstack.com">Website</a> ·
  <a href="./docs/index.md">Docs</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/ritechoice23/minividcut/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/ritechoice23/minividcut/releases"><img src="https://shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fritechoice23%2Fminividcut%2Fmain%2Fdocs%2Fdownload-stats.json&query=%24.installerDownloads&style=flat-square&label=installer%20downloads&color=cefa72&labelColor=101010&logo=github" alt="Installer downloads" /></a>
</p>

<p align="center">
  <img src="./docs/thumbnail.png" width="100%" alt="MiniVidCut editing a video: captions and clips beside the player, and the timeline below" />
</p>

MiniVidCut runs on Windows, macOS and Linux. Record your screen, cameras and microphones, edit on a timeline, and turn long videos into captioned shorts. After a one-time download, local AI models run on your computer so you can transcribe videos and find clips offline.

Describe the clips you want, like "the funniest moments under 30 seconds," and **Find Clips** finds them in the transcript. Everything runs on your own computer.

## What you get

- **Clips found for you.** Pick a quick search such as key takeaways, funny moments or tips, or type your own. Each suggestion is ranked, comes with a short reason and sits on the timeline for you to preview.
- **Captions that look right.** Automatic captions, editable word by word, in six looks with your choice of position, size, font and outline. Titles are written from what each clip says.
- **Finished clips in bulk.** Add text, images, shapes, music, an intro or outro, and reframe to fill, fit or follow the speaker. Export every clip at once as 9:16 or 16:9.
- **A recording studio.** Record up to four cameras, windows or displays with your microphones and system audio, in six live layouts. Pair a phone as a camera over Wi-Fi with no app to install.
- **A timeline editor.** Open any video on a timeline to cut and trim it, or open a recording straight from the studio.
- **Private by default.** The local models process your video, audio and transcript on your computer.
- **Optional AI agents.** If you already use Claude Code, Codex or OpenCode, you can choose it in **Settings → AI**. The agent receives your request and relevant text, such as transcript lines and timestamps. Your audio and video stay on your computer.
- **Free and open source.** No MiniVidCut account or watermark. The source code is MIT licensed.

## Install

| System                    | Download                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows 10/11 (x64)       | [MiniVidCut-windows-x64.exe](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-windows-x64.exe)                                                                                                                                                                                                         |
| macOS 11+ (Apple Silicon) | [MiniVidCut-macos-apple-silicon.dmg](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-macos-apple-silicon.dmg)                                                                                                                                                                                         |
| macOS 11+ (Intel)         | [MiniVidCut-macos-intel.dmg](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-macos-intel.dmg)                                                                                                                                                                                                         |
| Linux (x64)               | [AppImage](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-linux-x64.AppImage), [.deb](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-linux-x64.deb) or [.rpm](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-linux-x64.rpm) |

Installed copies update themselves in the background and ask before restarting.

### First run

- **Windows.** The installer is not code-signed yet, so SmartScreen may warn you. Choose **More info → Run anyway**.
- **macOS.** If macOS says the app can't be opened, go to **System Settings → Privacy & Security** and choose **Open Anyway**.
- **Linux.** Video preview needs the GStreamer plugins. The `.deb` and `.rpm` recommend them and the AppImage bundles them. Saved sign-ins use GNOME Keyring or KWallet.

## A closer look

**Find clips.** Search for what you want, set a maximum length, and review suggestions next to the player.

![Find Clips showing three suggested moments with reasons, and their positions on the timeline](docs/screenshots/smart-split.png)

**Style captions.** Choose a look, then adjust placement, size and outline. The preview updates as you go.

![The Style tab with looks, placement, text and outline controls beside a vertical preview](docs/screenshots/caption-style.png)

**Use your own assistant.** Clips and titles are found on your computer by default. If you use Claude Code, Codex or OpenCode, choose it in **Settings → AI** and click **Sign in**. MiniVidCut never sees your sign-in, and usage counts toward your own plan.

![Settings → AI with this device, Claude Code, Codex and OpenCode as choices](docs/screenshots/settings-ai.png)

## "So what's the catch?"

MiniVidCut is free, including offline transcription and clip finding. There are no ads, no analytics and no sale of your data. If you connect an optional AI agent, your provider may charge for usage under your own plan.

## Documentation

- [Recording](./docs/record.md)
- [Editing](./docs/edits.md)
- [Changelog](./CHANGELOG.md)
- [Privacy policy](./PRIVACY.md)
- [Terms of service](./TERMS.md)

## Contributing

Bug reports and small, focused fixes are welcome. For a larger change, open an [issue](https://github.com/ritechoice23/minividcut/issues) first so we can agree on it before you build it.

To build from source you need Node.js and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system:

```bash
npm install
npm run tauri dev
```

The first run downloads the pinned FFmpeg, yt-dlp and speech runtime binaries and checks them against their recorded hashes. [Cross-platform builds](./docs/cross-platform-builds.md) explains how releases are made.

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The MIT License applies **only to the source code**. It grants no rights to the **MiniVidCut** name, logo or application icons.

If you fork, redistribute or build on MiniVidCut:

- **Use your own branding.** Replace the MiniVidCut name, logo and icons in any public fork, build, website, package or app store listing.
- **Make it clear your project is unofficial.** It must not look like it is made or endorsed by MiniVidCut.

Passing off a modified build as the official MiniVidCut is not allowed and will be acted on. See [TRADEMARK.md](./TRADEMARK.md) for the full policy.

---

Built by [↗](https://github.com/ritechoice23) **Daramola Babatunde**.
