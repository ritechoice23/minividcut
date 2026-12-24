// Search landing pages and guides. Each page targets one clear intent, says
// plainly that MiniVidCut is 100% free, and only claims things the app does.

import type { Faq } from "./site";

export type Section = {
  h: string;
  p?: string[];
  bullets?: string[];
  steps?: { t: string; d: string }[];
};

export type ContentPage = {
  slug: string;
  kind: "landing" | "guide";
  /** The visible H1 */
  h1: string;
  /** <title>, kept near 60 characters, always says free */
  title: string;
  description: string;
  keywords: string[];
  intro: string;
  sections: Section[];
  faqs?: Faq[];
  /** slugs of related pages, shown at the bottom */
  related: string[];
  published?: string;
  updated?: string;
};

export const FREE_POINTS = ["100% free", "Local AI, works offline", "No watermark", "No account"];

export const LANDING: ContentPage[] = [
  {
    slug: "free",
    kind: "landing",
    h1: "MiniVidCut is 100% free",
    title: "100% Free Video Clipper for Windows, macOS and Linux, No Catch | MiniVidCut",
    description:
      "MiniVidCut is completely free: no watermark, no subscription, no credits, no account and no time limits. See exactly what is free, what is not, and why.",
    keywords: ["100% free video clipper", "free video editor no watermark", "free video clipper no subscription", "free clip maker"],
    intro:
      "No trial. No watermark on your clips. No monthly plan, no credits that run out, no account to create. MiniVidCut is a free desktop app for Windows, macOS and Linux and every feature in it is free.",
    sections: [
      {
        h: "What you get for nothing",
        bullets: [
          "**Every feature.** Find Clips, automatic captions in six looks, titles, text, music, intro and outro, bulk export and publishing. Nothing is held back for a paid tier.",
          "**No watermark.** Your clips export clean, with no logo or outro added.",
          "**No limits.** There are no export minutes, clip counts, video lengths or resolution caps set by MiniVidCut. Your PC is the only limit.",
          "**No account.** You do not sign up, log in or give an email address to use the app.",
          "**No subscription or credits.** There is nothing to renew and nothing that runs out.",
          "**Open source.** The code is published under the MIT license, so you can read it, and every released version stays free to use.",
        ],
      },
      {
        h: "What is not free, and why that is fair",
        p: [
          "MiniVidCut does not charge for anything, but a few things outside the app can have their own rules:",
        ],
        bullets: [
          "**Your own AI assistant, if you choose one.** Clips and titles are found on your PC for free by default. If you would rather use Claude Code, Codex or OpenCode, that usage counts toward your own plan or key with them, not MiniVidCut.",
          "**YouTube and TikTok limits.** The platforms set their own daily upload limits and review rules, and MiniVidCut cannot change them.",
          "**Your electricity and disk space.** Everything runs on your computer, and the speech and language models are a one-time download.",
        ],
      },
      {
        h: "Why can it be free?",
        p: [
          "Because the work happens on your PC, there are no servers to pay for. Cloud clip makers have to charge for the video processing they do on their own machines, which is why many sell minutes or credits. MiniVidCut does the processing on yours.",
          "It is an independent open-source project by [Daramola Babatunde](https://github.com/ritechoice23). There are no ads, no analytics and no sale of your data. Read the [privacy policy](/privacy/) for exactly what is and is not collected.",
        ],
      },
      {
        h: "Free to use for work, too",
        p: [
          "You keep all rights to your videos and clips, and you can use MiniVidCut for personal, client or commercial work. You are responsible for having the right to use the footage and music you edit. The built-in music search lists free CC0 tracks and sound effects, and anything you import is yours to license.",
        ],
      },
    ],
    faqs: [
      { q: "Is there a free trial that ends?", a: "No. There is no trial. The app is free from the first launch and stays that way." },
      { q: "Are there watermarks on exported clips?", a: "MiniVidCut exports clean video by default. Use Design to add your own logo or text watermark." },
      { q: "Is there a paid version or Pro plan?", a: "No. There is one version of MiniVidCut and every feature is free." },
      { q: "Can I use it for client or commercial videos?", a: "Yes. The app is MIT licensed and you keep the rights to your clips. Make sure you have the right to use the footage and music you edit." },
    ],
    related: ["free-video-clipper", "long-video-to-shorts", "free-auto-captions"],
  },
  {
    slug: "free-video-clipper",
    kind: "landing",
    h1: "Free video clipper for Windows, macOS and Linux",
    title: "Free Video Clipper for Windows, macOS and Linux, No Watermark | MiniVidCut",
    description:
      "Cut long videos into clips for free on Windows, macOS and Linux. MiniVidCut finds the best moments, adds captions and exports vertical or landscape clips. No watermark, no sign-up.",
    keywords: ["free video clipper", "free video cutter Windows", "video clipper no watermark", "clip video for free", "free video splitter"],
    intro:
      "A video clipper that does not charge you to clip. Open a long recording, let MiniVidCut suggest the moments worth keeping, trim them, and export. Free, with no watermark and no account.",
    sections: [
      {
        h: "More than a trim tool",
        p: [
          "A basic cutter makes you scrub the whole video yourself. MiniVidCut reads the speech in your video and suggests clips from what is actually said, then lets you fine-tune each one on a full timeline.",
        ],
        bullets: [
          "Describe what you want, like “key takeaways” or “funny moments under 30 seconds”, and review ranked suggestions with a reason for each.",
          "Drag clip edges, zoom the timeline, delete a range from the whole video, and undo or redo any step.",
          "Add captions, titles, text, music and an intro or outro to every clip.",
          "Export every clip in one go as vertical 9:16 or landscape 16:9.",
        ],
      },
      {
        h: "Edit on your computer",
        p: [
          "MiniVidCut is a desktop app for Windows, macOS and Linux with FFmpeg included. Your video is never uploaded to cut it, so there is no upload wait, no file size cap and no queue. Long phone recordings are prepared in the background so you can start editing right away.",
        ],
      },
      {
        h: "How a free clipper is different from an online one",
        bullets: [
          "**No upload.** Online clippers send your video to their servers first. MiniVidCut works on the file already on your disk.",
          "**No caps.** There is no “free tier” with minutes, watermarks or lower resolution, because there is no paid tier.",
          "**Private.** Your videos and transcripts stay on your PC.",
        ],
      },
    ],
    faqs: [
      { q: "Is this really a free video clipper with no watermark?", a: "Yes. It is 100% free and exports clean clips with no watermark. See [what free means](/free/)." },
      { q: "What video files can I open?", a: "Common video files, including long phone recordings. If a file needs a compatibility preview, MiniVidCut prepares one in the background." },
      { q: "Does it work offline?", a: "Yes, after a one-time download of the speech and language models the first time you use captions or clip finding." },
    ],
    related: ["long-video-to-shorts", "free-ai-clip-maker", "free-auto-captions"],
  },
  {
    slug: "long-video-to-shorts",
    kind: "landing",
    h1: "Turn long videos into shorts, free",
    title: "Long Video to Shorts Maker, 100% Free on Windows, macOS and Linux | MiniVidCut",
    description:
      "Turn a long video into YouTube Shorts, TikToks and Reels for free. Describe the clips you want, review the suggestions, add captions and export. No watermark, no account.",
    keywords: ["long video to shorts", "convert long video to shorts free", "video to shorts", "repurpose long videos", "make shorts from long video"],
    intro:
      "Hours of footage in, a batch of vertical shorts out. MiniVidCut finds the moments, captions them and exports them ready to post. 100% free, and it runs on your own PC.",
    sections: [
      {
        h: "From one recording to a week of shorts",
        steps: [
          { t: "Open your video", d: "Press Ctrl O or drop in a file. Interviews, podcasts, lectures, streams and phone recordings all work." },
          { t: "Describe the clips", d: "Pick a quick search such as key takeaways, funny moments or tips, or type your own. Set a maximum length." },
          { t: "Review the suggestions", d: "Every suggestion is ranked, comes with a short reason and sits on the timeline. Preview it, trim it, add the ones you like." },
          { t: "Caption and title", d: "Automatic captions in six looks, plus a title written from what is said in each clip." },
          { t: "Export or publish", d: "Save every clip as 9:16 or 16:9, or send them to YouTube from the same window." },
        ],
      },
      {
        h: "Made for vertical",
        p: [
          "Shorts, Reels and TikTok all want a tall 9:16 frame. MiniVidCut reframes your picture to fill the vertical frame or fit the whole shot, shows the result live, and exports at compact, compatible or lossless quality. Want landscape too? Switch to 16:9 and export again.",
        ],
      },
      {
        h: "Free, with nothing hidden",
        p: [
          "Many shorts makers are cloud services that charge by the minute and add a watermark on the free plan. MiniVidCut is [100% free](/free/): no watermark, no credits and no account. Learn the workflow in the guide [How to turn a long video into shorts](/guides/how-to-turn-a-long-video-into-shorts/).",
        ],
      },
    ],
    faqs: [
      { q: "How long can the source video be?", a: "MiniVidCut sets no length limit. Longer videos take longer to transcribe, and suggestions appear as each chunk finishes so you can start reviewing early." },
      { q: "Can I choose how long each short is?", a: "Yes. Set a maximum length and clips are filled up to it instead of stopping at the last spoken word." },
      { q: "Does it work for YouTube Shorts, TikTok and Reels?", a: "It exports standard vertical 9:16 video that works for all three, and it can publish directly to YouTube." },
    ],
    related: ["youtube-shorts-maker", "tiktok-clip-maker", "podcast-clip-maker"],
  },
  {
    slug: "free-auto-captions",
    kind: "landing",
    h1: "Free automatic captions for your videos",
    title: "Free Auto Caption Generator for Video (Offline) | MiniVidCut",
    description:
      "Add automatic captions to any video for free, on your own PC. Edit word by word, pick from six styles and export with captions burned in. No watermark, no sign-up.",
    keywords: ["free auto captions", "free caption generator", "automatic subtitles free", "add captions to video free", "offline subtitle generator"],
    intro:
      "Generate captions from the speech in your video without uploading it anywhere. Fix any word, choose a look, and burn them into every clip. Free, offline and watermark-free.",
    sections: [
      {
        h: "Captions you can actually edit",
        bullets: [
          "Generated on your PC with an on-device speech model, so your audio never leaves your computer.",
          "Edit the text word by word and adjust timing. Timing stays in step when you trim a clip.",
          "Six looks: Classic, Highlight, Boxed, Word by word, Bold and Serif.",
          "Choose position, size, font and outline, then apply one look to every clip.",
        ],
      },
      {
        h: "Burned in, ready to post",
        p: [
          "Captions are drawn onto the picture when you export, so they look the same on every platform. The preview updates live as you change style, and transcripts are saved so captions, titles and clip finding reuse the work already done.",
        ],
      },
      {
        h: "No uploads, no subscription",
        p: [
          "Online caption tools process your video on their servers and often cap free minutes or watermark the result. MiniVidCut runs locally and is [100% free](/free/). See the step-by-step [guide to adding captions for free](/guides/how-to-add-captions-to-a-video-for-free/).",
        ],
      },
    ],
    faqs: [
      { q: "Which languages are supported?", a: "The speech model is downloaded once from Settings. Accuracy depends on the audio quality and the language; always check captions before publishing." },
      { q: "Do I need an internet connection?", a: "Only for the one-time model download. After that, captions are generated offline." },
      { q: "Can it use my graphics card?", a: "Yes. Turn on Use my graphics card in Settings → AI. If it fails, MiniVidCut falls back to the processor on its own." },
    ],
    related: ["free-video-clipper", "long-video-to-shorts", "free-ai-clip-maker"],
  },
  {
    slug: "podcast-clip-maker",
    kind: "landing",
    h1: "Free podcast clip maker",
    title: "Free Podcast Clip Maker for Shorts & TikTok | MiniVidCut",
    description:
      "Turn podcast episodes into short clips for free. MiniVidCut reads the transcript, finds the strongest moments, adds captions and exports vertical clips. No watermark.",
    keywords: ["podcast clip maker", "free podcast clips", "podcast to shorts", "podcast video clips", "turn podcast into shorts"],
    intro:
      "Your best ten seconds are buried in a two-hour episode. Describe the kind of moment you want and MiniVidCut finds it in the transcript. Free, with captions and no watermark.",
    sections: [
      {
        h: "Search the episode by what was said",
        p: [
          "Because MiniVidCut works from the transcript, you can search for what you want in plain words: a surprising stat, a funny story, a clear tip, a strong opinion. Each suggestion shows why it was picked and where it sits on the timeline.",
        ],
        bullets: [
          "Quick searches for key takeaways, motivational lines, funny moments, tips and stories.",
          "Set a maximum length so clips are ready for Shorts, Reels or TikTok.",
          "Transcripts are saved, so searching again does not mean listening again.",
        ],
      },
      {
        h: "Make it watchable",
        p: [
          "Podcast audio needs something on screen. Add automatic captions in a bold look, a title card, your own intro and outro, and background music at the volume you choose. Export a batch in one go.",
        ],
      },
      {
        h: "Publish where your audience is",
        p: [
          "Send clips straight to YouTube as Private, Unlisted or Public, or schedule a few to go public each day. Export vertical clips to upload on TikTok. Read the full guide: [clip a podcast for Shorts and TikTok](/guides/how-to-clip-a-podcast-for-youtube-shorts-and-tiktok/).",
        ],
      },
    ],
    faqs: [
      { q: "Does it work with audio-only podcasts?", a: "MiniVidCut edits video files. For an audio-only show, put the audio over a still image or waveform video first, then open that file." },
      { q: "Is it free for my show?", a: "Yes. It is [100% free](/free/) with no watermark, including for commercial shows." },
    ],
    related: ["long-video-to-shorts", "youtube-shorts-maker", "free-auto-captions"],
  },
  {
    slug: "youtube-shorts-maker",
    kind: "landing",
    h1: "Free YouTube Shorts maker for PC",
    title: "Free YouTube Shorts Maker for PC & Scheduler | MiniVidCut",
    description:
      "Make YouTube Shorts from long videos for free on your PC, then upload and schedule them from the same app. Captions, titles and descriptions included. No watermark.",
    keywords: ["youtube shorts maker", "free youtube shorts maker pc", "make youtube shorts from long video", "schedule youtube shorts", "youtube shorts editor windows"],
    intro:
      "Cut the shorts, caption them, and publish to your YouTube channel without leaving the app. 100% free, no watermark, and your channel sign-in stays with Google.",
    sections: [
      {
        h: "From timeline to channel",
        bullets: [
          "Connect one or more channels in Settings by signing in on Google's own page. MiniVidCut never sees your password.",
          "Upload as Private, Unlisted or Public, each clip with its own title and description.",
          "Schedule how many clips go public each day and at what time. Every clip shows its go-public time before anything starts.",
          "Uploads resume after a dropped connection or a restart, and clips upload while later ones are still encoding.",
          "Pick several channels for one export and every one is uploaded to at the same time.",
        ],
      },
      {
        h: "Titles and descriptions written for you",
        p: [
          "Titles are written from what is said in each clip. With an assistant chosen in Settings, a short description ending in a hashtag or two is written as well. Edit any of it before you publish.",
        ],
      },
      {
        h: "Know YouTube's limits",
        p: [
          "YouTube sets its own daily upload allowance. If it runs out, MiniVidCut waits and lets you resume the queue later. Your use of YouTube is subject to the YouTube Terms of Service, and MiniVidCut is not affiliated with YouTube.",
        ],
      },
    ],
    faqs: [
      { q: "Do I have to publish from the app?", a: "No. You can export files and upload them yourself. Publishing is optional." },
      { q: "Does it cost anything to upload to YouTube?", a: "MiniVidCut charges nothing. YouTube itself is free to upload to, within its daily limits." },
    ],
    related: ["long-video-to-shorts", "tiktok-clip-maker", "podcast-clip-maker"],
  },
  {
    slug: "tiktok-clip-maker",
    kind: "landing",
    h1: "Free TikTok clip maker for PC",
    title: "Free TikTok Clip Maker for PC, Vertical Export | MiniVidCut",
    description:
      "Make vertical TikTok clips with captions on Windows, macOS and Linux. Export for free without a watermark.",
    keywords: ["tiktok clip maker", "free tiktok video editor pc", "long video to tiktok", "export video for TikTok", "tiktok editor windows"],
    intro:
      "Cut vertical clips, add captions and export a file to upload in TikTok.",
    sections: [
      {
        h: "Made for the tall frame",
        p: [
          "Export clips in 9:16 with captions, design layers, and music you control. Fill the frame or fit the whole shot, and check the result live in the preview before exporting.",
        ],
      },
      {
        h: "Upload your export",
        p: [
          "Choose vertical 9:16 in Export. Check that captions fit inside the frame, save your clips, then select the files in TikTok to add music or post.",
          "New TikTok connections are temporarily unavailable. Existing connections work until their tokens expire.",
        ],
      },
    ],
    faqs: [
      { q: "Does it post publicly for me?", a: "No. You decide when to post your exported video in TikTok." },
      { q: "Is it free?", a: "Yes, [100% free](/free/), with no watermark." },
    ],
    related: ["youtube-shorts-maker", "long-video-to-shorts", "free-auto-captions"],
  },
  {
    slug: "free-ai-clip-maker",
    kind: "landing",
    h1: "Free local AI that works 100% offline on your PC",
    title: "Free Offline AI Video Clipper, Local AI for Windows, macOS and Linux | MiniVidCut",
    description:
      "Local AI that finds clips, writes captions and titles with no internet needed after a one-time download. 100% free, no cloud upload, no watermark.",
    keywords: ["offline ai video clipper", "local ai video editor", "free ai clip maker", "offline auto captions", "ai video clipper no internet", "private ai video editor"],
    intro:
      "The AI runs on your own computer. Once the models are downloaded, MiniVidCut finds clips, writes captions and names them with the internet switched off. Free, private, and nothing leaves your PC.",
    sections: [
      {
        h: "On-device by default",
        p: [
          "After a one-time model download, MiniVidCut transcribes your video and finds clips entirely on your PC. There is no account, no credit meter and no upload.",
        ],
      },
      {
        h: "What works with no internet",
        bullets: [
          "**Speech recognition and captions**, using an on-device speech model.",
          "**Find Clips**, searching the transcript for the clips you describe.",
          "**Clip titles**, written by a small on-device language model.",
          "**Editing and export**: the timeline, text, music you imported, intro and outro, reframing and bulk export, with FFmpeg included.",
        ],
      },
      {
        h: "What needs a connection, and when",
        bullets: [
          "**A one-time model download**, about 1 GB in total for the speech and language models. You start it from Settings, and you can delete the models there too.",
          "**Publishing** to YouTube, because the clip has to reach them.",
          "**Update checks**, which you can turn off in Settings → Updates.",
          "**The online music library**, if you search and download free tracks. Music you already imported works offline.",
          "**An external assistant**, only if you choose Claude Code, Codex or OpenCode instead of the on-device AI.",
        ],
      },
      {
        h: "Bring your own assistant, if you like",
        p: [
          "If you already use Claude Code, Codex or OpenCode, choose it in Settings → AI and click Sign in. It opens your browser and returns when you are done. It gets text such as your request and transcript, and in Edits it can get small still pictures, which you can turn off. Your video and audio files are never sent, and usage counts toward your own plan or key. MiniVidCut never sees your sign-in.",
        ],
      },
      {
        h: "Results you can check",
        bullets: [
          "Every suggestion comes with a short reason.",
          "Suggestions sit on the timeline so you can preview them before adding.",
          "Automatic detection can be wrong, so you always decide what stays.",
        ],
      },
    ],
    faqs: [
      { q: "Does the AI really work offline?", a: "Yes. After the one-time model download, speech recognition, captions, Find Clips and titles run on your PC with no internet. You only need a connection to publish, check for updates, use the online music library or choose an external assistant." },
      { q: "How big is the download?", a: "About 1 GB in total for the speech and language models. It happens once, from Settings, and you can remove the models there at any time." },
      { q: "Does the on-device AI write descriptions too?", a: "The on-device model writes titles. Descriptions with hashtags need an assistant chosen in Settings → AI." },
      { q: "Is anything sent to the developer?", a: "No. There is no account system or analytics, and the developer does not receive your videos, transcripts or usage." },
    ],
    related: ["free-auto-captions", "free-video-clipper", "podcast-clip-maker"],
  },
  {
    slug: "free-screen-recorder",
    kind: "landing",
    h1: "Free screen and camera recorder, with no watermark",
    title: "Free Screen and Webcam Recorder for Windows, macOS and Linux | MiniVidCut",
    description:
      "Record your screen, up to four cameras and your microphones for free, then edit the take on a timeline. Phone camera, live streaming and no watermark. Windows, macOS and Linux.",
    keywords: ["free screen recorder", "screen and webcam recorder", "multi camera recorder", "record screen no watermark", "free screen recorder Windows", "record specific windows"],
    intro:
      "Record your screen, your cameras and your microphones together and get one MP4 or MKV on your own computer. There is no watermark, no time limit and no account, and the finished take opens on a timeline in the same app.",
    sections: [
      {
        h: "What you can record",
        bullets: [
          "Up to four pictures at once: cameras, single windows or whole displays.",
          "Any number of microphones, plus the sound your computer is playing, each with its own volume fader and level meter.",
          "Part of a screen or part of a camera instead of the whole thing.",
          "Landscape or portrait, up to 4K or 8K where your encoder and your sources allow it.",
          "Six live layouts, with light and colour corrected for each camera.",
        ],
      },
      {
        h: "Share only the windows you choose",
        p: [
          "On Windows, Add → Windows… lists your open windows with a small picture of each. Tick an editor, a browser and a terminal, and each becomes its own picture. Each window is recorded from its own pixels, so notifications, chat and anything covering it stay out of the video.",
          "Follow my focus moves the window you click into to the main place. Click into your speaker notes and the video stays on the last shared window. On macOS and Linux you share one window or a display for now.",
        ],
      },
      {
        h: "A phone as a camera",
        p: [
          "Put your phone and computer on the same Wi-Fi, choose Add → Phone camera and scan the code. There is nothing to install on the phone. The picture travels encrypted from the phone to your computer over your own network, and the pairing service never sees it. Pair as many phones as a layout holds for a multi-camera shoot with no cameras in it.",
        ],
      },
      {
        h: "Go live as you record",
        p: [
          "Paste RTMP or RTMPS links from YouTube, Twitch, Facebook, Kick or any other service in the Live tab, switch each destination on or off, and go live on all of them at once, with or without recording. The stream is encoded once and copied to every destination, a dropped connection reconnects by itself, and stream keys stay in your system keyring.",
        ],
      },
      {
        h: "Edit what you recorded",
        p: [
          "Press M while recording to mark a good moment. Each mark opens as a ready-made clip. When you stop, Open in Clips takes the recording to the timeline, where you can cut it, add captions and export vertical or landscape files. Improve voice cleans up a microphone and evens out its level.",
        ],
      },
      {
        h: "Recording stays on your computer",
        p: [
          "Recording and editing happen locally. Phone pairing uses a connection service for connection details only, and a live stream goes only to the links you paste. An interrupted recording can be recovered. On Windows and macOS you can hide MiniVidCut from display recordings. Read the [privacy policy](/privacy/) for the details.",
        ],
      },
    ],
    faqs: [
      { q: "Is the recorder really free with no watermark?", a: "Yes. Recording, editing and export are all free, with no watermark, time limit or account. See [what free means](/free/)." },
      { q: "How many cameras can I record at once?", a: "Up to four pictures at once. Cameras, windows and displays all count towards the four." },
      { q: "Does it record system audio?", a: "Yes. Each microphone and the system audio get their own fader. System audio needs macOS 13 or later on a Mac, and on Linux it goes through PulseAudio or PipeWire." },
      { q: "Can I test my setup first?", a: "Yes. In Settings → About, run Recording check. It encodes and decodes a short test file, then deletes it. Nothing from your camera or microphone is kept." },
    ],
    related: ["use-phone-as-camera", "free-video-clipper", "long-video-to-shorts"],
  },
  {
    slug: "use-phone-as-camera",
    kind: "landing",
    h1: "Use your phone as a camera for your computer, free",
    title: "Use Your Phone as a Webcam, Free, No App Needed | MiniVidCut",
    description:
      "Turn one or more phones into cameras for your recordings. Scan a code, tap Start camera, and the encrypted picture travels over your own Wi-Fi. No app to install, no watermark.",
    keywords: ["use phone as webcam", "phone as camera for recording", "phone camera over wifi", "multi phone camera recording", "iPhone as webcam free", "android as webcam free"],
    intro:
      "A phone camera is usually sharper than a laptop webcam. In MiniVidCut it joins your recording as one more picture over Wi-Fi, with nothing to install on the phone.",
    sections: [
      {
        h: "Pair in four steps",
        steps: [
          { t: "Join the same Wi-Fi", d: "Put the phone and the computer on one private network. Guest Wi-Fi and VPNs can block the connection." },
          { t: "Choose Add → Phone camera", d: "In Record, a code appears on your computer. Only scan a code shown on your own screen." },
          { t: "Scan it with the phone", d: "Use Safari on an iPhone or Chrome on Android if the browser inside another app will not open the page." },
          { t: "Tap Start camera", d: "Allow camera access, keep the page open and the phone unlocked, and the picture appears in your layout." },
        ],
      },
      {
        h: "It behaves like any other camera",
        bullets: [
          "Crop it, position it, mirror it and give it a look.",
          "Flip swaps the front and back cameras on the phone.",
          "A phone held upright sends its full picture and holds at least 720p while it is in the frame.",
          "Choose a microphone on your computer for sound.",
        ],
      },
      {
        h: "More than one phone",
        p: [
          "Pair as many phones as a layout holds, up to four pictures. Each phone is asked only for the picture its own tile shows, so four phones in a grid each send a quarter-size picture rather than four full ones. That is less work for every phone, for the Wi-Fi and for your computer.",
        ],
      },
      {
        h: "How the video travels",
        p: [
          "The picture goes straight from the phone to your computer, encrypted, across your own network. The pairing service only passes the two devices' connection details and never sees the video. There is no relay to fall back on, so both devices need to share a private network.",
          "If you ask for the six-digit code instead of scanning, the pairing key stays with the pairing service for up to two minutes. Never share those digits. See the [privacy policy](/privacy/).",
        ],
      },
      {
        h: "If no picture arrives",
        bullets: [
          "Leave guest Wi-Fi, turn off any VPN, or use the phone's own hotspot.",
          "Allow MiniVidCut through Windows Firewall for private networks only.",
          "A phone that locks or takes a call stops sending. Open the page again or choose Reconnect for a fresh code.",
          "Lower the size or the frame rate if the phone gets hot.",
        ],
      },
    ],
    faqs: [
      { q: "Do I need to install an app on the phone?", a: "No. The phone opens a web page and sends its camera from the browser." },
      { q: "Does the video go through a server?", a: "No. It travels directly from the phone to your computer over your own network, encrypted. The pairing service sees connection details only." },
      { q: "Will it work on mobile data?", a: "No. Both devices need to share a private Wi-Fi network. Using the phone's own hotspot also works." },
    ],
    related: ["free-screen-recorder", "free-video-clipper", "free"],
  },
  {
    slug: "sermon-clip-maker",
    kind: "landing",
    h1: "Free sermon clip maker for churches",
    title: "Free Sermon Clip Maker for Churches, No Watermark | MiniVidCut",
    description:
      "Turn Sunday's message into short captioned clips on your own computer. Search the sermon by what was said, add captions and publish to YouTube. Free, with no watermark.",
    keywords: ["sermon clip maker", "free sermon clips", "sermon to shorts", "church video editor", "ai sermon clips"],
    intro:
      "Sunday's message, ready to share this week. Open the recording, describe the moments you want, and MiniVidCut finds them in the transcript. There is no monthly fee and no watermark.",
    sections: [
      {
        h: "From the service to short clips",
        steps: [
          { t: "Open or record the message", d: "Use the file from your church camera, or record up to four cameras, screens or phones in MiniVidCut." },
          { t: "Describe the moments", d: "Type something like “the story about forgiveness” or “the closing prayer”. Each suggestion comes with a short reason." },
          { t: "Check the words", d: "Captions are written on your computer. Read them before you post, especially names and Bible references." },
          { t: "Post or export", d: "Publish or schedule on YouTube, or export tall and wide files for your other pages." },
        ],
      },
      {
        h: "Let AI do the first cut, and keep the final say",
        p: [
          "Connect an AI assistant and ask for an edit in your own words. You see each change before you keep it, and nothing is exported or posted until you choose. The Sunday message style in Edits gives a calm pace, soft transitions and lower-third titles.",
          "No assistant? Finding clips, captions, cutting and export work without one, and offline after a one-time download.",
        ],
      },
      {
        h: "Easy for volunteers, kind to the budget",
        bullets: [
          "Free for every volunteer's computer, on Windows, macOS and Linux.",
          "No account to share and no credits that run out before Easter.",
          "The recording stays on your computer unless you publish it or stream it.",
        ],
      },
    ],
    faqs: [
      { q: "Can it handle a full service?", a: "Yes, you can open long recordings. Transcribing takes longer on an older computer, and it only has to be done once for each video." },
      { q: "Can we post to Facebook and Instagram?", a: "Export the clips and upload them there yourself. Direct publishing works with YouTube. New Facebook, Instagram and TikTok connections are paused." },
      { q: "Is it free for churches?", a: "Yes. It is [100% free](/free/) for everyone, including organizations. An external AI assistant is optional and uses your own plan with that provider." },
    ],
    related: ["podcast-clip-maker", "long-video-to-shorts", "free-auto-captions"],
  },
  {
    slug: "video-editor-for-teachers",
    kind: "landing",
    h1: "Free video editor for teachers and coaches",
    title: "Free Video Editor for Teachers and Coaches | MiniVidCut",
    description:
      "Record a lesson with your screen and camera, remove the pauses, add captions and share it in parts. Free, runs on your computer, with no watermark and no account.",
    keywords: ["free video editor for teachers", "lesson recorder", "record lessons free", "video editor for coaches", "course video editor"],
    intro:
      "Record the lesson once. Share it in parts. MiniVidCut records your screen and camera together, tidies the talking and turns one lesson into short videos.",
    sections: [
      {
        h: "Record the lesson",
        bullets: [
          "Your screen and your camera in one picture, in six live layouts.",
          "Your phone as an extra camera over Wi-Fi, handy for a desk or a whiteboard.",
          "On Windows, share only the windows you choose, so messages stay out of the lesson.",
        ],
      },
      {
        h: "Clean it up without starting again",
        p: [
          "Tighten the talking takes out long pauses and filler words like “um”. You can also cut the video by selecting words in the transcript. Both work without an assistant.",
          "With an AI assistant connected, ask for what you need in your own words, such as removing the part where you started again. Then take control: keep the changes you like and untick the rest.",
        ],
      },
      {
        h: "Share it in parts",
        p: [
          "Describe the parts you want, such as “each worked example”, and export them together. Captions can be drawn on the picture or saved as a separate SRT file for your course platform.",
        ],
      },
    ],
    faqs: [
      { q: "Do my students' details leave my computer?", a: "Recording, captions and editing happen on your computer. If you connect an external assistant, it gets text such as the transcript, and in Edits it can get small still pictures, which you can turn off. See the [privacy policy](/privacy/)." },
      { q: "Is there a time limit?", a: "MiniVidCut sets no limit on recording length. You need enough free disk space." },
      { q: "Does it work on a school computer?", a: "It runs on Windows 10 and 11, macOS and Linux. You may need permission to install it, and Windows may show a warning because the installer is not code-signed yet." },
    ],
    related: ["free-screen-recorder", "use-phone-as-camera", "free-auto-captions"],
  },
  {
    slug: "ai-video-editor-for-professionals",
    kind: "landing",
    h1: "AI video editor for professionals",
    title: "Free AI Video Editor for Professionals | MiniVidCut",
    description:
      "Ask AI for a first cut, then finish it yourself with multitrack editing, keyframes, masks, green screen and color. Free, on your computer, with no watermark.",
    keywords: ["ai video editor for professionals", "ai rough cut", "ai first cut", "free multitrack video editor", "ai video editor for Linux"],
    intro:
      "AI makes the first cut. You take control of every frame. The assistant works on a real timeline that you can pause, lock, compare and change at any point.",
    sections: [
      {
        h: "You stay in charge of the edit",
        bullets: [
          "Ask for a plan first, then approve it or change it.",
          "Lock a title, the music, the color, the captions or a scene, and the assistant leaves it alone.",
          "Pause while it works and grab the timeline yourself.",
          "Compare with the earlier version, then keep or discard. Changes build on each other, so unticking one also unticks those after it.",
        ],
      },
      {
        h: "Tools to finish by hand",
        bullets: [
          "Several video and audio tracks, with snapping, markers and linked items.",
          "Keyframes with curves for position, scale, rotation and opacity.",
          "Masks, green screen, speed changes, reverse and freeze frames.",
          "Color looks and effects, with a divider to compare before and after.",
          "SRT, VTT, ASS and SSA subtitles in, SRT and ASS out.",
        ],
      },
      {
        h: "Your footage stays where it is",
        p: [
          "MiniVidCut edits files on your own drives and exports with your graphics card when it can. An assistant gets text and, if you allow it, small still pictures. It never gets your video or audio files.",
        ],
      },
      {
        h: "Good to know before you switch",
        p: [
          "MiniVidCut suits talking videos, interviews, lessons and social cuts. It does not have shared team projects, and the Windows installer is not code-signed yet.",
        ],
      },
    ],
    faqs: [
      { q: "Do I need an AI assistant?", a: "Only to ask for open-ended edits in your own words. The whole timeline works without one. Claude Code, Codex and OpenCode are supported today." },
      { q: "Can I use it for client work?", a: "Yes. You keep all rights to your videos, and nothing is added to your exports." },
    ],
    related: ["free-ai-clip-maker", "free-screen-recorder", "free-auto-captions"],
  },
];

export const GUIDES: ContentPage[] = [
  {
    slug: "how-to-turn-a-long-video-into-shorts",
    kind: "guide",
    h1: "How to turn a long video into shorts (free, step by step)",
    title: "How to Turn a Long Video Into Shorts for Free | MiniVidCut",
    description:
      "A step-by-step guide to turning one long video into several vertical shorts for free on Windows, macOS and Linux: find the moments, trim, caption, reframe and export.",
    keywords: ["how to turn a long video into shorts", "cut long video into shorts", "make shorts from a long video free"],
    intro:
      "You do not need to edit by hand for hours. This guide shows the whole path from a long recording to a batch of finished shorts using MiniVidCut, which is free.",
    published: "2026-12-01",
    updated: "2026-12-01",
    sections: [
      {
        h: "Before you start",
        bullets: [
          "Install [MiniVidCut](/download/) for your operating system. It is free and needs no account.",
          "Have the long video on your PC. Longer is fine.",
          "The first time you generate captions or find clips, the app downloads a speech model once.",
        ],
      },
      {
        h: "The steps",
        steps: [
          { t: "Open the video", d: "Press Ctrl O or drop the file into the window. Your video stays on your PC." },
          { t: "Describe what you want", d: "Open Find Clips and pick a quick search such as key takeaways, or type your own, like “the story about the first customer”. Set a maximum length, for example 45 seconds." },
          { t: "Review the suggestions", d: "Each one appears on the timeline with a short reason. Click to preview. Add the ones worth keeping and ignore the rest." },
          { t: "Trim each clip", d: "Drag the clip edges so it starts on a strong first line and ends on a clean last one. Shorter usually performs better than longer." },
          { t: "Check the captions", d: "Captions are generated automatically for each clip. Open Captions to fix any wrong words, then choose a look in Style. Use Apply to all clips so every clip matches." },
          { t: "Name the clips", d: "Turn on Auto-title new clips in Settings → AI to name clips from what is said in them. You can edit the generated titles." },
          { t: "Frame it vertically", d: "Pick 9:16, then use Frame to fill the vertical frame or fit the whole shot." },
          { t: "Export", d: "Press Export, choose vertical or landscape and a quality, and save every clip in one go. Or tick Publish to send them to YouTube." },
        ],
      },
      {
        h: "Tips for better shorts",
        bullets: [
          "Open on the point, not the lead-up. Cut the first few words if they are throat-clearing.",
          "Keep captions large and in the safe area of the frame so apps' buttons do not cover them.",
          "One idea per clip. If a moment needs a long setup, it is probably two clips.",
          "Check every suggestion yourself. Automatic picking is a starting point, not a verdict.",
        ],
      },
    ],
    faqs: [
      { q: "How many shorts can I get from one video?", a: "It depends on the video. A one-hour conversation often has a dozen or more self-contained moments. Set the length you want and review what MiniVidCut suggests." },
      { q: "Is the process really free?", a: "Yes. Every step uses features of the free app. See [what free means](/free/)." },
    ],
    related: ["how-to-add-captions-to-a-video-for-free", "how-to-pick-the-best-moments-from-a-long-video", "long-video-to-shorts"],
  },
  {
    slug: "how-to-add-captions-to-a-video-for-free",
    kind: "guide",
    h1: "How to add captions to a video for free on Windows, macOS and Linux",
    title: "How to Add Captions to a Video for Free | MiniVidCut",
    description:
      "Add accurate, good-looking captions to any video for free without uploading it. Generate, correct, style and burn in captions with MiniVidCut.",
    keywords: ["how to add captions to a video", "add subtitles to video free", "burn in captions", "auto captions windows"],
    intro:
      "Most viewers watch with the sound off, so captions matter. Here is how to add them for free, on your own PC, with no watermark.",
    published: "2026-12-01",
    updated: "2026-12-01",
    sections: [
      {
        h: "Why on-device captions are worth it",
        p: [
          "Online caption tools upload your video, then limit free minutes or watermark the result. MiniVidCut generates captions on your computer, so private footage stays private and there is no meter running.",
        ],
      },
      {
        h: "The steps",
        steps: [
          { t: "Open your video and add a clip", d: "Open the file, mark In and Out, and press Add clip, or add clips with Find Clips. Captions are made per clip." },
          { t: "Let captions generate", d: "MiniVidCut captions each clip automatically. The first time, the app downloads the speech model once. Use Regenerate in Captions to redo one." },
          { t: "Correct the words", d: "Read through and fix names and jargon, which are the usual misses. Edit timing if a caption appears early or late." },
          { t: "Choose a look", d: "Switch to the Style tab and pick Classic, Highlight, Boxed, Word by word, Bold or Serif. Adjust position, size, font and outline." },
          { t: "Apply to every clip", d: "In Captions, open Style and press Apply to all clips so the whole batch matches." },
          { t: "Export", d: "Captions are burned into the picture, so they look the same on every platform." },
        ],
      },
      {
        h: "Making captions easier to read",
        bullets: [
          "Use high contrast: light text with a dark outline, or a Boxed look over busy footage.",
          "Keep lines short. Two short lines read faster than one long one.",
          "Place them in the lower-middle of a vertical frame, above the area platforms cover with their own buttons.",
          "Proofread. Speech recognition is good, not perfect.",
        ],
      },
    ],
    faqs: [
      { q: "Can I export a separate subtitle file?", a: "MiniVidCut burns captions into the video. It does not currently export a separate subtitle file." },
      { q: "Does it work offline?", a: "Yes, after the one-time model download." },
    ],
    related: ["free-auto-captions", "how-to-turn-a-long-video-into-shorts", "free-ai-clip-maker"],
  },
  {
    slug: "how-to-clip-a-podcast-for-youtube-shorts-and-tiktok",
    kind: "guide",
    h1: "How to clip a podcast for YouTube Shorts and TikTok",
    title: "How to Clip a Podcast for Shorts & TikTok, Free | MiniVidCut",
    description:
      "Find the best moments in a podcast episode and turn them into captioned vertical clips for YouTube Shorts and TikTok, using a free desktop app for Windows, macOS and Linux.",
    keywords: ["how to clip a podcast", "podcast clips for youtube shorts", "podcast to tiktok", "podcast highlights"],
    intro:
      "A good clip makes a stranger want the whole episode. This guide covers choosing moments, making them watchable and getting them onto your channels, for free.",
    published: "2026-12-01",
    updated: "2026-12-01",
    sections: [
      {
        h: "What makes a podcast moment clip well",
        bullets: [
          "A self-contained idea that makes sense without the rest of the episode.",
          "A strong first sentence, since viewers decide in the first second or two.",
          "Emotion or surprise: a laugh, a disagreement, a number nobody expected.",
          "A clean end. Stop on the punchline or the point, not mid-thought.",
        ],
      },
      {
        h: "The steps",
        steps: [
          { t: "Open the episode video", d: "Use the video file of the recording. For audio-only shows, put the audio over a still image or waveform first." },
          { t: "Search by idea", d: "In Find Clips, try “funny moments”, “tips” or “stories”, or describe it: “where they disagree about pricing”. Set the maximum length." },
          { t: "Audition suggestions", d: "Read the reason for each and preview it on the timeline. Add the strongest." },
          { t: "Tighten", d: "Trim dead air and false starts from each clip’s edges." },
          { t: "Make it watchable", d: "Add captions in a bold look, a title text block with the guest’s name, and optional music at a low volume." },
          { t: "Add your branding", d: "Use an intro or outro with your show’s name so every clip points back to the episode." },
          { t: "Publish", d: "Export vertical clips, or send them to YouTube from the Export window. Schedule YouTube clips to go public a few each day." },
        ],
      },
      {
        h: "A simple posting rhythm",
        p: [
          "Clip a few moments per episode and spread them across the days after release instead of posting all at once. MiniVidCut can schedule YouTube clips to go public a set number per day at times you choose.",
        ],
      },
    ],
    faqs: [
      { q: "Do I need permission to clip guests?", a: "That depends on your agreement with them and the platform rules. You are responsible for having the right to publish the content you clip." },
    ],
    related: ["podcast-clip-maker", "youtube-shorts-maker", "tiktok-clip-maker"],
  },
  {
    slug: "how-to-pick-the-best-moments-from-a-long-video",
    kind: "guide",
    h1: "How to pick the best moments from a long video",
    title: "Find the Best Moments in a Long Video, Free | MiniVidCut",
    description:
      "A practical way to find the clips worth posting in hours of footage: what to look for, how long clips should be, and how a free tool can do the first pass.",
    keywords: ["how to find best moments in a video", "video highlights", "choose clips from long video", "best length for shorts"],
    intro:
      "Finding the moment is the slow part of making shorts. These are the signals worth looking for, and how to let software do the first pass.",
    published: "2026-12-01",
    updated: "2026-12-01",
    sections: [
      {
        h: "Signals of a good clip",
        bullets: [
          "**It stands alone.** Someone who has not seen the rest understands it.",
          "**It has a hook.** A question, a claim or a surprise in the first line.",
          "**It pays off.** The clip ends when the point lands.",
          "**It has energy.** Laughter, emphasis, a change in pace.",
          "**It is useful.** A tip, a number or a step someone can act on.",
        ],
      },
      {
        h: "How long should a clip be?",
        p: [
          "There is no magic number. Cut each clip to the length of its idea and no longer. Many strong shorts are between 15 and 60 seconds, but a 90-second story that holds attention beats a padded 30-second one. In MiniVidCut, set a maximum length and clips fill up to it.",
        ],
      },
      {
        h: "Let software do the first pass",
        p: [
          "Reading a transcript is much faster than watching footage. MiniVidCut transcribes your video on your PC and lets you search it by what you want, then ranks the matches with a reason for each. You still decide: automatic picks can be wrong, so preview every one.",
          "Try it free: [download MiniVidCut](/download/), or read the [step-by-step guide](/guides/how-to-turn-a-long-video-into-shorts/).",
        ],
      },
    ],
    related: ["how-to-turn-a-long-video-into-shorts", "long-video-to-shorts", "podcast-clip-maker"],
  },
];

export const ALL_PAGES: ContentPage[] = [...LANDING, ...GUIDES];

export function pagePath(p: ContentPage): string {
  return p.kind === "guide" ? `/guides/${p.slug}/` : `/${p.slug}/`;
}

export function byPath(slug: string): ContentPage | undefined {
  return ALL_PAGES.find((p) => p.slug === slug);
}
