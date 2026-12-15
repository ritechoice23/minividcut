# Facebook and Instagram publishing

MiniVidCut publishes Reels to Facebook Pages and Instagram accounts through
Meta's Graph API. Like YouTube and TikTok, it needs an app registered with the
provider, and its credentials are supplied when MiniVidCut is **built**. Without
them the app still builds and runs, and Settings → Facebook & Instagram says
publishing isn't set up in this build.

> This project cannot create the Meta app for you. You need a Meta developer
> account at <https://developers.facebook.com/>.

## How it works

- One Facebook sign-in (in the person's browser) lists the Pages they chose to
  share and the Instagram Business or Creator account linked to each. Every Page
  and every Instagram account becomes its own place to publish.
- Page access tokens from a long-lived sign-in do not expire, so one is kept per
  Page in the system credential store (Windows Credential Manager, macOS Keychain or Linux keyring). The user token is thrown away after the
  Pages are listed.
- Facebook uses the Page's `video_reels` upload, and Instagram uses a resumable
  Reels container. In both the file goes from the PC straight to Meta. There is
  no server in between. Both publish straight away (no drafts) and take the title
  and description as the caption. Neither takes a schedule here.
- The code is in `src-tauri/src/meta/` and the interface in `src/meta.ts`,
  `src/useMeta.ts` and `src/MetaSetup.tsx`.

## Registering the app

1. Create an app of type **Business** (or **Other** → **Business**) and add the
   **Facebook Login for Business** or **Facebook Login** product.
2. Under Facebook Login → Settings, add this to **Valid OAuth Redirect URIs**:
   `https://minividcut.zionstack.com/meta/callback/` (note the trailing slash).
   The page behind it (`website/app/meta/callback`) hands the answer to the app
   on `http://127.0.0.1:53684`. A live app needs an `https` redirect, so this
   relay is what makes sign-in work for everyone. Keep **Strict Mode** on.
   To use a different address, set `MINIVIDCUT_META_REDIRECT_URI` at build time.
3. Add the Instagram product if Meta asks for it, and make sure the test
   Instagram account is a **Business or Creator** account linked to a Page.
4. Request these permissions (they are what `SCOPES` in `meta/oauth.rs` asks for):
   `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`,
   `instagram_basic`, `instagram_content_publish`.

## Building with the credentials

Add these to `src-tauri/.cargo/config.toml` (git-ignored, next to the YouTube and
TikTok ones), from the app's **Settings → Basic**:

```toml
MINIVIDCUT_META_APP_ID = "…"
MINIVIDCUT_META_APP_SECRET = "…"
# Only if the redirect is not the default above:
# MINIVIDCUT_META_REDIRECT_URI = "http://localhost:53684/meta/callback"
```

As with the Google and TikTok secrets, the secret ends up inside the shipped
program, so treat it as not confidential and never reuse it elsewhere.

## Development mode versus live

- **Development mode** (no review needed): only people with a role on the app
  (admin, developer, tester) can sign in, and they can publish to Pages and
  Instagram accounts they manage. This is enough to try everything yourself.
  `http://localhost` redirects are allowed in this mode only.
- **Live mode** needs **Business Verification** and **App Review** for each
  permission above, with a screencast of the flow, before anyone else can use it.
  The privacy policy (`PRIVACY.md`, also on the website) already describes
  this integration. Meta also asks for data-deletion instructions: the app keeps
  nothing on a server, and the policy says so.

## Limits to know about

- Reels published through the API are rate limited per account per day (Meta's
  docs currently say 30 for Facebook Pages and 100 for Instagram). The app turns
  Meta's "limit reached" answers into a hold on that one account.
- A Reel has to meet Meta's length and format rules. The app passes Meta's own
  error message on when a clip is refused.
- Scheduling Reels is not offered. Meta's documentation for it is inconsistent,
  so check it against the live API before adding it.

## Trying it against the real services

1. Build with the credentials, run the app, and connect in Settings.
2. Publish a short vertical clip to one Page and one Instagram account.
3. Check the Reel appears, then disconnect and confirm the account disappears
   and Settings → Facebook & Instagram shows nothing connected.
