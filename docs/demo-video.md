# Review demo videos (Google and TikTok)

Both reviews ask for a screen recording of the real app. Record one run of
the steps below, with sound off or with your voice explaining what you click.
Keep it under 4 minutes. Use `scripts/record-demo.ps1` to record and shrink it.

Before you start:
- Use the **Sandbox** build for TikTok (the keys in `src-tauri/.cargo/config.toml`), and add your TikTok account as a Target User in the TikTok developer portal.
- Close other windows and notifications. Show the whole screen so the browser address bar is visible during sign-in.
- Disconnect the YouTube channel and TikTok account in Settings first, so the sign-in is shown from the beginning.

## Part 1: YouTube (for Google's OAuth verification)

1. Open MiniVidCut and say what it does: it cuts long videos into short clips on your PC.
2. Open **Settings → YouTube** and click **Connect a channel**.
3. In the browser, **pause on the Google consent screen** and keep the address bar in view (the client ID is in the URL). Show that it asks for "Upload videos to your YouTube account" and "View your YouTube account", then approve.
4. Back in the app, show the connected channel name and picture.
5. Open a video, make a clip, open **Export**, tick **Publish to YouTube**, choose the channel and **Private**, and click **Publish**.
6. Show the upload progress, then open YouTube Studio and show the new private video.
7. In **Settings → YouTube**, click **Disconnect** to show the user stays in control.

## Part 2: TikTok (for TikTok's app review)

1. Open **Settings → TikTok** and click **Connect an account**.
2. In the browser, show TikTok's own sign-in and permission page (keep the address bar in view), then approve.
3. Back in the app, show the connected account name and picture.
4. Open **Export**, tick **Publish**, choose **TikTok**, pick the account, and click **Publish**.
5. Show the upload progress and the "In your TikTok drafts" status.
6. Open the TikTok app or tiktok.com and show the draft in your inbox. Say that the person adds the caption and posts it themselves.
7. In **Settings → TikTok**, click **Disconnect**.

## What the reviewers look for

- Google: the consent screen with the app name and the exact scopes, and each scope being used on screen (upload, and reading the channel's name and picture).
- TikTok: Login Kit (`user.info.basic`) shown by the name and picture, and the Content Posting API (`video.upload`) shown by the draft arriving. Remove any product or scope you do not show.
- Do not edit the video to skip steps or fake results.
