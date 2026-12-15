---
title: "Free AI Video Editor for Mac, Linux and Windows: MiniVidCut"
description: "MiniVidCut, the free open-source AI video clipper, now runs on macOS, Linux and Windows. Pick the right download and turn a long recording into captioned shorts."
publishedAt: "2026-12-15"
category: "Announcements"
featured: true
cover: "/blog/minividcut-macos-linux.png"
coverAlt: "Three desktop screens joined by a continuous audio waveform"
---

Until now, if you recorded a podcast on a Mac and wanted to cut it into shorts with MiniVidCut, you needed access to a Windows machine. You can leave the recording right where it is.

**MiniVidCut is now available for macOS and Linux, alongside Windows (version 1.33.0 and later).** All three versions are free and open source. You can find highlights, correct captions and export a batch of clips without an account or a watermark.

[↗](/download/) **Download MiniVidCut for your computer**

## Which download do I need?

There are six files on the download page. You only need one.

**Mac.** Open the Apple menu and choose About This Mac. If you see a Chip entry with an Apple M-series name, choose the Apple Silicon DMG. If the Processor entry says Intel, choose the Intel DMG. Both builds require macOS 11 or later. Open the disk image and drag MiniVidCut into Applications.

**Linux.** All three packages are for x64 systems. Choose the DEB package for Ubuntu or Debian, or RPM for Fedora. If you’d prefer to run a single file, download the AppImage, allow it to run as a program in its file properties and open it.

The AppImage includes the GStreamer plugins used for video preview. The DEB and RPM builds use your system’s plugins, so include the recommended packages when installing.

**Windows.** The x64 installer is for Windows 10 and 11. If you already have MiniVidCut installed, you can keep using its built-in updater.

## Make your first clip

Start with a recording you know well. For a podcast, pick an answer you remember liking but couldn’t put a timestamp on. Open the video and accept the speech model download when prompted. You’ll need an internet connection for that first download.

Once the transcript is ready, open **Find Clips**. Give it a detail you remember. For example, if your guest talked about opening a bakery, try this.

> Find the story about the first customer who bought bread before the shop was open. Keep it under 45 seconds.

Play the suggested passage. Does the listener know why the customer was there so early? If the story starts halfway through, move the beginning back a sentence. If the guest repeats the punchline, end on the first telling.

Choose a vertical 9:16 frame for a Short, check the speaker is in view and turn on captions. Correct the bakery’s name before exporting. Once you like the result, you can apply the same caption style to the rest of the clips from that episode.

## What stays on your computer?

The default speech recognition and clip finder run locally after setup. If you choose an external AI assistant in Settings, it can receive the transcript text. Leave the on-device option selected if you want the conversation to stay local.

If something goes wrong on your Mac or Linux machine, [↗](https://github.com/ritechoice23/minividcut/issues) **report it on GitHub**. Include your operating system version, the package you downloaded and what happened when you opened the video. A detail like “the audio plays but the preview stays black on Fedora with the RPM” gives us a useful place to start.
