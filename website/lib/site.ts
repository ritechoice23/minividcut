// Single source of truth for everything the site says about the product.

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://minividcut.vercel.app").replace(/\/$/, "");
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const VERSION = "1.15.0";
export const RELEASED = "2026-11-30";
export const INSTALLER_SIZE = "about 100 MB";

// Direct link to the installer, so the button downloads the file instead of
// opening a web page. Bump VERSION with each release (the file name includes it);
// when releases move off GitHub only this line changes.
export const DOWNLOAD_URL = `https://github.com/ritechoice23/minividcut/releases/download/v${VERSION}/MiniVidCut_${VERSION}_x64-setup.exe`;
export const ISSUES_URL = "https://github.com/ritechoice23/minividcut/issues";
export const SOURCE_URL = "https://github.com/ritechoice23/minividcut";
export const AUTHOR = "Daramola Babatunde";
export const AUTHOR_URL = "https://github.com/ritechoice23";

/** Absolute URL for a site path such as "/features/". */
export function abs(path = "/"): string {
  return `${SITE_URL}${BASE_PATH}${path}`;
}

export const SITE_NAME = "MiniVidCut";
export const TAGLINE = "Long videos in. Shorts out.";
export const FREE_LINE = "100% free. No watermark, no account, no limits.";
export const DESCRIPTION =
  "100% free Windows app with local AI that works offline. Finds the best moments in long videos, adds captions, exports vertical shorts. No watermark, no account.";

export type Faq = { q: string; a: string };

export const FAQS: Faq[] = [
  {
    q: "Is MiniVidCut really 100% free?",
    a: "Yes. Every feature is free, with no trial, no subscription, no credits, no account and no watermark on your clips. The source code is published under the MIT license, and every released version stays free to use.",
  },
  {
    q: "Is there a catch, a watermark or a paid version?",
    a: "No catch. Exports have no watermark, there are no export limits set by MiniVidCut, and there is no Pro plan. The only costs outside the app are optional: if you choose your own AI assistant such as Claude Code, usage counts toward your plan with them.",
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
    q: "Which computers does it run on?",
    a: "Windows 10 and 11 on 64-bit (x64) PCs. FFmpeg and FFprobe are included, so you do not need to install anything else. There is no Mac or Linux version yet.",
  },
  {
    q: "Does the AI work offline?",
    a: "Yes. The AI runs on your own PC. After a one-time model download of about 1 GB, speech recognition, captions, Smart Split and clip titles work with no internet. You only need a connection to publish, check for updates, use the online music library or pick an external assistant.",
  },
  {
    q: "Do my videos get uploaded anywhere?",
    a: "No. Editing, speech recognition and the default clip finder run on your computer. A clip leaves your PC only when you choose to publish it to a YouTube channel or TikTok account you connected yourself.",
  },
  {
    q: "How does Smart Split find clips?",
    a: "MiniVidCut transcribes your video on your PC, then looks for the moments you describe, such as “the funniest moments under 30 seconds.” Each suggestion is ranked, comes with a short reason and appears on the timeline so you can preview it before adding it.",
  },
  {
    q: "Do I need an AI subscription?",
    a: "No. Clips and titles are found on your PC by default after a one-time model download. If you already use Claude Code, Codex or OpenCode, you can choose it in Settings → AI instead. Only the transcript text is sent to it, never your video or audio, and usage counts toward your own plan or key.",
  },
  {
    q: "Can it publish straight to YouTube and TikTok?",
    a: "Yes. Connect channels and accounts in Settings, then publish from the Export window. YouTube clips can go up as Private, Unlisted or Public, or be scheduled to go public a few per day. TikTok clips are sent to your TikTok drafts. You can choose several accounts for one export.",
  },
  {
    q: "Why does Windows warn me when I install it?",
    a: "The installer is not yet code-signed, so Windows SmartScreen may show a warning. Choose “More info” and then “Run anyway.” Updates inside the app are separately signed and verified before they install.",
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
  { href: "/free/", label: "100% free" },
  { href: "/guides/", label: "Guides" },
  { href: "/faq/", label: "FAQ" },
  { href: "/download/", label: "Download" },
];
