# MiniVidCut

[![Download for Windows, macOS and Linux](https://img.shields.io/badge/Download-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-cefa72?style=for-the-badge&labelColor=101010)](https://github.com/ritechoice23/minividcut/releases/latest)
[![Installer downloads](https://shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fritechoice23%2Fminividcut%2Fmain%2Fdocs%2Fdownload-stats.json&query=%24.installerDownloads&style=for-the-badge&label=Installer%20downloads&color=cefa72&labelColor=101010&logo=github)](https://github.com/ritechoice23/minividcut/releases)

![MiniVidCut editing a video: captions and clips beside the player, and the timeline below](docs/thumbnail.png)

**Turn long videos into shorts with less editing.**

Describe the clips you want, like “the funniest moments under 30 seconds,” and **Find Clips** finds them in your video’s transcript. Preview each suggestion, add captions and titles, then export vertical or landscape shorts.

## Download

| System | Download |
| --- | --- |
| Windows 10/11 (x64) | [MiniVidCut-windows-x64.exe](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-windows-x64.exe) |
| macOS 11+ (Apple Silicon) | [MiniVidCut-macos-apple-silicon.dmg](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-macos-apple-silicon.dmg) |
| macOS 11+ (Intel) | [MiniVidCut-macos-intel.dmg](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-macos-intel.dmg) |
| Linux (x64) | [AppImage](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-linux-x64.AppImage), [.deb](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-linux-x64.deb) or [.rpm](https://github.com/ritechoice23/minividcut/releases/latest/download/MiniVidCut-linux-x64.rpm) |

Installers are currently unsigned, so Windows SmartScreen may warn on download. Choose **More info → Run anyway**. On a Mac, if macOS says the app can’t be opened, open **System Settings → Privacy & Security** and choose **Open Anyway**. Installed copies update themselves in the background and ask before restarting.

On Linux, video preview needs the system’s GStreamer plugins (the `.deb` and `.rpm` recommend them; the AppImage bundles them). Saved sign-ins use the desktop keyring (GNOME Keyring or KWallet).

## What you can do

- **Find clips by describing them.** Pick a quick search such as key takeaways, funny moments or tips, or type your own. Suggestions are ranked, each with a short reason, and appear on the timeline so you can preview them before adding.
- **Add captions that look right.** Automatic captions, editable word by word, in six looks (Classic, Highlight, Boxed, Word by word, Bold, Serif) with your choice of position, size, font and outline. Apply one look to every clip.
- **Name clips automatically.** Titles are written from what is said in each clip, and you can edit any of them.
- **Finish each clip.** Layer text, images, and shapes on one clip or share them across all clips. Adjust opacity to make a watermark. Import music with volume, start, and fade controls, add an intro or outro, and reframe to fill, fit, or center on the speaker.
- **Export in bulk.** Save every clip in one go as vertical 9:16 or landscape 16:9, at compact, compatible or lossless quality.

## A closer look

**Find clips.** Search by what you want, set a maximum length, and review suggestions next to the player.

![Find Clips showing three suggested moments with reasons, and their positions on the timeline](docs/screenshots/smart-split.png)

**Style captions.** Choose a look, then adjust placement, size and outline. The caption in the preview updates as you go.

![The Style tab with looks, placement, text and outline controls beside a vertical preview](docs/screenshots/caption-style.png)

**Use the AI you already have.** Clips and titles are found on your PC by default. If you already use Claude Code, Codex or OpenCode, choose it in **Settings → AI** and click **Sign in**.

![Settings → AI with this device, Claude Code, Codex and OpenCode as choices](docs/screenshots/settings-ai.png)

## Private by default

Your videos never leave your PC. Speech recognition and the default clip finder run on your computer after a one-time model download. If you choose an assistant in Settings, only the transcript text is sent to it, never your video or audio, and MiniVidCut never sees your sign-in. Usage counts toward your own plan or API key.

---

Built by [↗](https://github.com/ritechoice23) **Daramola Babatunde**. [↗](LICENSE) **FSL-1.1-MIT license**
