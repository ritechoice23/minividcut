import type { Metadata } from "next";
import { Shot } from "@/components/Shot";
import Link from "next/link";
import { DownloadButton } from "@/components/DownloadButton";
import { PageHead } from "@/components/PageHead";
import { abs } from "@/lib/site";

export const metadata: Metadata = {
  title: "Features: Free Clip Finder, Captions & Export",
  description:
    "MiniVidCut features include Find Clips, automatic captions, text, image and shape layers, music, intro and outro, bulk export, and publishing to YouTube.",
  alternates: { canonical: abs("/features/") },
  openGraph: { url: abs("/features/"), title: "MiniVidCut features" },
};

const GROUPS: { id: string; title: string; intro: string; items: [string, string][] }[] = [
  {
    id: "phone-camera",
    title: "Use your phone as a camera",
    intro: "Coming to Record on Windows. Put your phone and computer on the same Wi-Fi. No mobile app is required.",
    items: [
      ["Pair", "In Record, choose Add → Phone camera. Scan the QR code on your computer, tap Start camera and allow camera access."],
      ["Frame your shot", "Switch lenses on the phone. Keep the page open and arrange the picture in MiniVidCut. Choose a microphone on your computer for sound."],
      ["Keep video local", "Pairing uses the internet. Encrypted video travels directly over your network. The optional six-digit code shares the key with the pairing service for up to two minutes."],
    ],
  },
  {
    id: "folders",
    title: "Work with a whole folder",
    intro: "Put interviews, events or several takes in one project.",
    items: [
      ["Keep your file names", "Index recordings in place or add IDs to their names on supported drives. You can undo renames."],
      ["Batch transcription", "Queue the recordings and track progress as each transcript is prepared."],
      ["Find shots", "Ask your assistant to search across transcripts. Open a video to review selected moments as clips."],
    ],
  },
  {
    id: "find",
    title: "Find the moments",
    intro: "Describe what you want instead of scrubbing through an hour of footage.",
    items: [
      ["Local AI, fully offline", "Speech recognition, Find Clips and titles run on your PC. After a one-time model download of about 1 GB, they work with no internet at all."],
      ["Find Clips", "Describe the clips you want, such as “the funniest moments under 30 seconds.” MiniVidCut reads your video’s transcript and ranks matching moments."],
      ["Quick searches", "One-click searches for key takeaways, motivational lines, funny moments, tips, stories and more. Click the sparkle or type / in the search box."],
      ["Reasons and previews", "Every suggestion explains why it was picked and appears on the timeline so you can preview it before adding it."],
      ["Length you choose", "Set a maximum length and clips are filled up to it instead of stopping at the last spoken word."],
      ["Split by Time", "To cut at even intervals, open Find Clips and switch to Split by Time."],
      ["Results as it goes", "Long videos are transcribed in chunks and suggestions appear while later chunks are still being read. Stop keeps what was found."],
    ],
  },
  {
    id: "captions",
    title: "Captions and titles",
    intro: "Generated on your PC and editable word by word.",
    items: [
      ["Automatic captions", "Generated on your PC and editable word by word, with timing that stays aligned when you trim."],
      ["Six looks", "Classic, Highlight, Boxed, Word by word, Bold and Serif, with your choice of position, size, font and outline."],
      ["Apply to all", "Style one clip, then apply that look to every clip in a click."],
      ["Titles and descriptions", "Titles are written from what is said in each clip. With an assistant chosen in Settings, a short description with a hashtag or two is written as well."],
      ["Saved transcripts", "Captions, titles, Find clips and the timeline words reuse what was already transcribed, even after a restart."],
    ],
  },
  {
    id: "finish",
    title: "Finish each clip",
    intro: "Text, music, intro and outro, and framing.",
    items: [
      ["Design layers", "Add text, import an image, or place a shape behind a title. Drag layers on the preview and adjust size, opacity, and position in Design."],
      ["Shared branding", "Turn on Apply to all to add a logo or text across every clip in the video, including clips you create later. Lower the layer’s opacity for a watermark."],
      ["Music", "Import your own tracks with their own volume, start point and fades, or search a free CC0 library of music and sound effects."],
      ["Intro and outro", "Add an opening or closing card, then preview the composited result live."],
      ["Reframe", "Fill a vertical frame or fit the whole picture."],
      ["Timeline", "Zoom and pan, drag clip edges, delete a range from the whole video, and undo or redo any change."],
    ],
  },
  {
    id: "export",
    title: "Export and publish",
    intro: "Save files or publish straight to YouTube.",
    items: [
      ["Bulk export", "Save every clip in one go as vertical 9:16 or landscape 16:9, at compact, compatible or lossless quality. File names combine the video name, clip number and title."],
      ["Hardware encoding", "Uses your graphics card when supported and falls back to the processor on its own. Cancel one clip or all of them and keep what is already saved."],
      ["YouTube", "Upload as Private, Unlisted or Public with each clip’s own title and description. Schedule how many go public each day. Uploads resume after a dropped connection or a restart."],
      ["TikTok", "Export a vertical file and upload it in TikTok."],
      ["Many accounts at once", "Select multiple YouTube channels for the same export."],
    ],
  },
  {
    id: "everyday",
    title: "Everyday use",
    intro: "Shortcuts and background jobs for long edits.",
    items: [
      ["Command palette", "Press Ctrl K to search every action, tool and setting."],
      ["Drafts", "Close the app and resume your clips, captions and edits later. If you moved the source video, locate it again."],
      ["Long recordings", "Phone recordings that need a compatibility preview are prepared in the background, and switching files cancels the old job."],
      ["Self-updating", "Signed updates download in the background and install when you close the app."],
      ["Keyboard friendly", "Space plays and pauses, Enter adds a clip from the In and Out marks, F2 renames, and Ctrl plus or minus zooms the timeline."],
    ],
  },
];

export default function FeaturesPage() {
  return (
    <>
      <PageHead title="Everything MiniVidCut does" path="/features/" crumb="Features">
        <p className="lede">
          One app takes a long recording to shorts ready to post.
        </p>
      </PageHead>

      <div className="wrap">
        <div className="frame">
          <Shot src="/images/editor.webp" alt="The MiniVidCut editor with captions, a vertical preview, a clip list and a timeline" width={1800} height={1183} priority sizes="(max-width: 1100px) 100vw, 1032px" />
        </div>

        <nav aria-label="On this page" className="muted small" style={{ margin: "32px 0 0", display: "flex", gap: 20, flexWrap: "wrap" }}>
          {GROUPS.map((g) => (
            <a key={g.id} href={`#${g.id}`}>{g.title}</a>
          ))}
        </nav>

        {GROUPS.map((g) => (
          <section className="section" key={g.id} aria-labelledby={g.id}>
            <div className="section-head" style={{ marginBottom: 32 }}>
              <h2 id={g.id}>{g.title}</h2>
              <p>{g.intro}</p>
            </div>
            <div className="grid">
              {g.items.map(([t, d]) => (
                <div className="cell" key={t}>
                  <h3>{t}</h3>
                  <p>{d}</p>
                </div>
              ))}
            </div>
          </section>
        ))}

        <section className="cta">
          <h2>Try it on your next video</h2>
          <p>Free for Windows, macOS and Linux. See the <Link href="/download/">install steps</Link> first if you like.</p>
          <DownloadButton size="lg" />
        </section>
      </div>
    </>
  );
}
