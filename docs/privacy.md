---
title: MiniVidCut Privacy Policy
---

# MiniVidCut Privacy Policy

_Last updated: 1 January 2027_

MiniVidCut is a free desktop app for turning long videos into short clips. It runs on your own computer. This page explains what it does with your information.

## The short version

- Your videos stay on your PC. Editing, speech recognition, finding the speaker's face, search by picture and the default clip finder run on your computer.
- MiniVidCut has no account system, no ads and no analytics. The developer does not receive your videos, your transcripts or your usage.
- A clip or a live stream leaves your PC only when **you** choose to send it, for example to a YouTube channel, TikTok account, Facebook Page or Instagram account that you connected yourself, or to a stream link you added.

## What is stored on your computer

Edits stores media references, timeline changes, caption text, accepted microphone takes, your chat with the AI and saved style settings locally. Right-click the chat and choose **Clear the chat** to remove it. Reference analysis samples frames locally. A saved reference style keeps its settings without the sampled frames. Keep the original media available to reopen and export an edit.

- **Your project and settings**, such as clips, titles, captions and preferences. These stay in the app's own data folder on your PC.
- **What search by picture knows of your footage**, as numbers that stand for stills of it. No pictures are kept. Clear it in **Settings → AI**.
- **Earlier versions of your projects**, up to five of each, so one that is damaged can be brought back. Deleting a project deletes them too.
- **A short list of errors** the app ran into, for bug reports. It can include file names. It stays on this computer unless you choose **Send a report**, which shows you the text first. You can also copy it in **Settings → About**.
- **Feedback you have not sent yet**, until you send it or clear the text.
- **Sign-in tokens** for the YouTube channels, TikTok accounts, Facebook Pages and Instagram accounts you connect. They are kept in your system’s secure credential store (Windows Credential Manager, the macOS Keychain, or the Linux Secret Service keyring), not in a plain file. MiniVidCut never sees your Google, TikTok or Facebook password, because you sign in on the official Google, TikTok or Facebook page in your browser.
- **Your account's public details** (channel or profile name, picture and ID), so the app can show which account is connected.
- **A list of the clips you have uploaded** (title, link, account and which part of which video), so MiniVidCut can warn you before you upload one twice.
- **Spoken requests are not stored.** When you press the microphone in the AI chat, the sound is held in memory, turned into text on your computer and then let go.
- **The state of each upload** (its address at the platform, title and time), so one that was interrupted goes on where it stopped and is not posted twice.
- **Temporary copies of clips** made only to be uploaded. They are deleted once the platform has received them, or when you cancel.

You can remove all of this: disconnect an account in **Settings**, or uninstall the app.

## Phone camera on Windows

If you choose **Phone camera**, the phone asks for camera permission. It sends video directly to your computer over encrypted WebRTC on your local network. The phone microphone stays off until you tap **Unmute mic** on the phone, which then asks for permission. Its sound goes the same way as the video, straight to your computer, and stops when you mute it. The pairing service never carries video or sound. Stop the camera on the phone or remove the source to disconnect. Changing tabs or hiding the picture keeps the connection open.

The phone downloads the camera page from our website and can cache the page for faster loading. The Cloudflare pairing service handles a random room ID and encrypted connection details, including local network addresses and the computer name. Each pairing lasts up to two minutes. The service uses IP addresses for a ten-minute rate limit. From version 2.3.0, opening **Phone camera** also creates a six-digit code for phones that cannot scan. To do that, the app shares the pairing key with the service, which deletes it after two minutes. Before 2.3.0, this happened only when you asked for the digits. Treat both codes as private.

## When information leaves your computer

| Why | What is sent | To whom |
| --- | --- | --- |
| You pair a phone | Room ID, encrypted connection details, and the pairing key, deleted after two minutes | MiniVidCut pairing service on Cloudflare |
| You publish a clip | The exported video, its title, description, publishing options and, from Edits, the thumbnail you chose for YouTube | YouTube (Google), TikTok, or Facebook and Instagram (Meta), for the account you connected |
| You go live | The picture and sound of your studio while the stream is on. For a YouTube channel you connected, also the title, description, who can watch, and whether it is made for kids | Each service you switched on |
| You connect an account | A standard sign-in request, and your account's name and picture are read back | Google, TikTok or Meta (Facebook) |
| First use of a speech or clip-finding model, or you download a model for background removal or search by picture | A one-time download of the model file to your PC. No personal data is sent | The model's download host |
| Checking for app updates | A request for the latest release | GitHub |
| You send a problem report or feature request | The text in the report, which you can read and change first, and, unless you untick it, the app version and the name of your system. It becomes a public GitHub issue without your name. The service uses your IP address for a one-hour limit and never adds it to the issue. If you choose to finish on GitHub instead, the text goes straight there | MiniVidCut feedback service on Cloudflare, and GitHub |
| You, or an assistant at your request, search the free music and sound-effect library | The search words, and which track to download | Kaino (kaino.dev) |
| You choose an AI assistant (Claude Code, Codex or OpenCode) in Settings | Your request and relevant text such as transcript lines, timing, selection context, translation language or sticker description. In Edits this includes file names, timeline details, measurements of the sound and picture as numbers, the names of your own edit styles, and the notes it keeps about your taste (stored on this computer). Audio is never sent. In Edits, small still pictures of the edit and the files in it are also sent when the assistant asks to look, up to 48 for each request. This is on by default. The app tells you before the first picture is sent, and you can turn it off there or at any time with **Let it see your edit** in Settings → AI. Your video files are never sent. On Windows, if you turn on **Let it see this window**, the assistant can also take a picture of the MiniVidCut window when you ask about something on screen. File, project and account names in the window can show in it. Other apps and the rest of your screen never do. This is off by default. | The assistant you chose, under your own plan or key |

Nothing else is sent anywhere.

## YouTube API Services

MiniVidCut uses YouTube API Services to upload videos to channels you connect, and to go live on them if you allow it. By using this feature you agree to be bound by the [YouTube Terms of Service](https://www.youtube.com/t/terms). Google's handling of your data is described in the [Google Privacy Policy](https://policies.google.com/privacy). MiniVidCut uses your Google authorization only to upload videos and the thumbnails you choose for them to the channel you connect, to show its name and picture, and to read the list of its videos (titles, lengths, dates, file sizes and scheduled times) so it can warn you about a time that is already taken or a video you may already have uploaded, and find out whether an interrupted upload arrived. That list is not saved. It does not share that information with anyone else.

**Going live.** This needs a separate permission, which MiniVidCut asks for only when you choose **Allow live**. Google describes it as managing your YouTube account. MiniVidCut uses it only to create the live streams you start, check their status, end them, and remove a stream that never began. It does not use it to change or delete your videos, comments or playlists.

**How Google data is protected.** Your Google sign-in tokens are kept in your system's secure credential store (Windows Credential Manager, the macOS Keychain, or the Linux Secret Service keyring), which protects them with your computer account. They are never written to a plain file, a log or a problem report. All requests to Google use encrypted HTTPS connections, and live video is sent to YouTube over an encrypted connection when YouTube offers one. MiniVidCut has no server that receives Google data, so the developer cannot see it.

**How long Google data is kept, and how to delete it.**

- Sign-in tokens, and the channel's name, handle, picture and ID, are kept on your computer until you disconnect the channel in **Settings**. Disconnecting deletes them and asks Google to cancel the access.
- The list of videos read from your channel is used once and not saved.
- The title, description and audience you set for a live stream are kept until you remove that destination in the **Live** tab. The ID of a stream is kept until the stream has ended.
- The list of clips you uploaded (title, link and account) stays in the app's data folder on your computer, so the warning about duplicates keeps working. Deleting that folder removes it.
- Disconnect your channels before you uninstall, so that their sign-ins are removed from the credential store too.
- The developer holds no copy of your Google data, so there is nothing for us to delete.

You can also cancel MiniVidCut's access at any time at <https://security.google.com/settings/security/permissions>.

## TikTok

MiniVidCut uses TikTok's Login Kit and Content Posting API to show the name and picture of the TikTok account you connect and to send videos you choose to that account, as drafts in TikTok's inbox or as posts. It does not collect anything else from your account and does not share it. You can remove access at any time in TikTok under **Settings and privacy → Security & permissions → Apps and websites**, or by disconnecting the account in the app.

## Facebook and Instagram

MiniVidCut uses Facebook Login and Meta's Graph API to list the Facebook Pages you choose to share, and the Instagram Business or Creator accounts linked to them, to show their names and pictures, and to publish videos you choose to them as Reels. It asks only for the permissions that needs: seeing your Pages, and posting to your Pages and linked Instagram accounts. It does not read your messages, friends, followers, posts or insights, does not collect anything else from your accounts, and does not share them. The Page sign-in is kept only on your PC, in the Windows Credential Manager. MiniVidCut has no server and keeps no copy of your data, so there is nothing for us to delete; disconnecting an account in the app removes its sign-in from your PC. You can also remove access at any time in Facebook under **Settings → Business Integrations**.

## Children

MiniVidCut is not directed at children and does not knowingly collect information from them.

## Changes

If this policy changes, the updated version will be posted here with a new date.

## Contact

Questions or requests: open an issue at <https://github.com/ritechoice23/minividcut/issues>.
