// Single source of truth for everything the site says about the product.

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://minividcut.zionstack.com").replace(/\/$/, "");
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

import release from "./release.json";

// Version, date, size and installer link come from lib/release.json, which
// scripts/sync-release.mjs refreshes from the latest GitHub release on every build.
export const VERSION: string = release.version;
export const RELEASED: string = release.released;
export const ISSUES_URL = "https://github.com/ritechoice23/minividcut/issues";
export const SOURCE_URL = "https://github.com/ritechoice23/minividcut";
export const AUTHOR = "Daramola Babatunde";
export const AUTHOR_URL = "https://github.com/ritechoice23";

/** The public address of a site path such as "/features/". Always the main site, so a copy hosted elsewhere names it as the original. */
export function abs(path = "/"): string {
  return `${SITE_URL}${path}`;
}

export const SITE_NAME = "MiniVidCut";
export const TAGLINE = "The smartest way to work on video, with or without AI.";
export const FREE_LINE = "100% free. No watermark, no account, no limits.";
export const DESCRIPTION =
  "A free AI video editor that runs on your computer. Record, edit with AI or take control by hand, make captioned shorts and publish to YouTube. No watermark.";

export type Faq = { q: string; a: string };

export const FAQS: Faq[] = [
  {
    q: "Can I use it with and without AI?",
    a: "Yes. Without an assistant you can record, cut, caption and export, and captions, clip finding and removing pauses work offline. Connect an AI assistant when you want to ask for a whole edit in your own words. You check its changes, keep the ones you like, and can take control by hand at any time.",
  },
  {
    q: "Is MiniVidCut really 100% free?",
    a: "Yes. Every feature is free, with no trial, no subscription, no credits, no account and no watermark on your clips. The source code is published under the MIT license, and every released version stays free to use.",
  },
  {
    q: "Is there a catch, a watermark or a paid version?",
    a: "MiniVidCut keeps exports free of app branding. You can add your own logo or text watermark in Design. Every export option is free, and an optional external AI assistant uses your plan with that provider.",
  },
  {
    q: "How can it be free?",
    a: "The work happens on your own PC, so there are no servers to pay for. It is an independent open-source project with no ads, no analytics and no sale of your data.",
  },
  {
    q: "Can I use it for commercial or client work?",
    a: "Yes. You keep all rights to your videos and clips. You are responsible for having the right to use the footage and music you edit.",
  },
  {
    q: "Can it record my screen and cameras?",
    a: "Yes. Record up to four cameras, windows or displays at once, with any number of microphones and your system audio, in six live layouts. On Windows you can tick only the windows to share, such as an editor, a browser and a terminal, and nothing else is recorded. Recordings save as one MP4 or MKV on your computer, and Open in Clips takes a finished recording straight to the timeline.",
  },
  {
    q: "Can I use my phone as a camera?",
    a: "Yes, with nothing to install on the phone. Put the phone and the computer on the same Wi-Fi, choose Add → Phone camera, scan the code and tap Start camera. The picture travels encrypted from the phone to your computer over your own network. The pairing service passes connection details only and never sees the video. You can pair as many phones as a layout holds.",
  },
  {
    q: "Can I stream live with it?",
    a: "Yes. In the Live tab, paste RTMP or RTMPS links from YouTube, Twitch, Facebook, Kick or any other service, switch each one on, and go live to all of them at once, with or without recording. The stream is encoded once and copied to every destination. Stream keys stay in your system keyring.",
  },
  {
    q: "Which computers does it run on?",
    a: "Windows 10 and 11 (x64), macOS on Apple silicon or Intel, and Linux x64. FFmpeg and FFprobe come with the app.",
  },
  {
    q: "Does the AI work offline?",
    a: "Yes. The AI runs on your own PC. After a one-time model download of about 1 GB, speech recognition, captions, Find Clips and clip titles work with no internet. You only need a connection to publish, check for updates, use the online music library or pick an external assistant.",
  },
  {
    q: "Do my videos get uploaded anywhere?",
    a: "No. Editing, speech recognition, finding the speaker's face and the default clip finder run on your computer. A clip leaves your PC only when you choose to publish it to a YouTube channel you connected yourself.",
  },
  {
    q: "How does Find Clips work?",
    a: "MiniVidCut transcribes your video on your PC, then looks for the moments you describe, such as “the funniest moments under 30 seconds.” Each suggestion is ranked, comes with a short reason and appears on the timeline so you can preview it before adding it.",
  },
  {
    q: "Do I need an AI subscription?",
    a: "No. Clips and titles are found on your PC by default after a one-time model download. If you already use Claude Code, Codex or OpenCode, you can choose it in Settings → AI instead. It gets text such as your request and transcript, and in Edits it can get small still pictures, which you can turn off. It never gets your video or audio files, and usage counts toward your own plan or key.",
  },
  {
    q: "Where can I publish my clips?",
    a: "Publish or schedule directly on YouTube. Export files to upload elsewhere. New TikTok, Facebook and Instagram connections are paused. Existing TikTok connections work until their tokens expire.",
  },
  {
    q: "Why does Windows warn me when I install it?",
    a: "The installer is not yet code-signed, so Windows SmartScreen may show a warning. Updates inside the app are separately signed and verified before they install.",
  },
  {
    q: "How do updates work?",
    a: "MiniVidCut checks for a new version shortly after it opens, downloads it in the background and installs it when you close the app, or when you choose Restart now. You can turn this off in Settings → Updates.",
  },
  {
    q: "What video and export formats are supported?",
    a: "You can open common video files, including long phone recordings. Export vertical 9:16 or landscape 16:9 clips at compact, compatible or lossless quality, using your graphics card when supported and falling back to the processor otherwise.",
  },
];

export const NAV = [
  { href: "/features/", label: "Features" },
  { href: "/free-screen-recorder/", label: "Record" },
  { href: "/free/", label: "100% free" },
  { href: "/guides/", label: "Guides" },
  { href: "/blog/", label: "Blog" },
  { href: "/faq/", label: "FAQ" },
  { href: "/download/", label: "Download" },
];
