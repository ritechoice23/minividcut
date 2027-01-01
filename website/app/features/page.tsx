import type { Metadata } from "next";
import { Shot } from "@/components/Shot";
import Link from "next/link";
import { DownloadButton } from "@/components/DownloadButton";
import { PageHead } from "@/components/PageHead";
import { abs } from "@/lib/site";

export const metadata: Metadata = {
  title: "Features: AI Editing, Recorder, Clip Finder and Captions",
  description:
    "MiniVidCut records your screen, up to four cameras and phones, streams live, edits with AI or by hand, finds clips, adds captions and exports vertical or landscape video. All free.",
  alternates: { canonical: abs("/features/") },
  openGraph: { url: abs("/features/"), title: "MiniVidCut features" },
};

const GROUPS: { id: string; title: string; intro: string; items: [string, string][] }[] = [
  {
    id: "record",
    title: "Record your screen and cameras",
    intro: "Record up to four pictures with your microphones and system audio, and save one MP4 or MKV on your computer.",
    items: [
      ["Four pictures at once", "Cameras, single windows or whole displays, in six live layouts, landscape or portrait. Record part of a screen or part of a camera, up to 4K or 8K where your encoder and sources allow."],
      ["Only the windows you choose", "On Windows, Add → Windows… lets you tick several windows. Each is recorded from its own pixels, so notifications and anything on top of it stay out. Follow my focus moves the window you click into to the main place."],
      ["Audio mixer", "Every microphone and the system audio have a fader on a live level meter, with a master level. Clean voice removes background noise and evens out the level."],
      ["Monitoring", "Choose the headphones or speakers to listen on and hear yourself with little delay. Listening never holds back the preview or the recording."],
      ["Light and colour", "Looks, automatic correction and colour wheels for shadows, midtones and highlights on each camera. Save your own looks by name."],
      ["Moments", "Press M while recording to mark a good part. Each mark opens as a ready-made clip."],
      ["Safe recordings", "If the encoder falls behind, recording holds up to thirty seconds of video and catches up. Interrupted recordings can be recovered."],
      ["Recording check", "Settings → About encodes and reads back a short test file, and can briefly open each camera and microphone. Nothing it captures is kept."],
    ],
  },
  {
    id: "phone-camera",
    title: "Use your phone as a camera",
    intro: "Put your phone and computer on the same Wi-Fi. No mobile app is required.",
    items: [
      ["Pair", "In Record, choose Add → Phone camera. Scan the QR code on your computer, or type the address and six digits shown beside it. Tap Start camera and allow camera access."],
      ["Sharp picture", "The phone starts at 720p, and you can raise it on the phone, up to 4K if its camera has it. Flip swaps the front and back cameras."],
      ["More than one phone", "Pair as many phones as a layout holds. Each sends 720p unless you raise it, which keeps the work light for the Wi-Fi and your computer."],
      ["Keep video local", "Encrypted video travels directly over your network. The pairing service passes connection details, and holds the pairing key for two minutes so the six-digit code works."],
    ],
  },
  {
    id: "live",
    title: "Go live",
    intro: "Stream while you record, or without recording.",
    items: [
      ["YouTube without a key", "Connect your channel, type a title and go live. MiniVidCut creates the stream on YouTube and ends it when you stop."],
      ["Many destinations", "Paste RTMP or RTMPS links from Twitch, Facebook, Kick or any other service in the Live tab, and switch each one on or off."],
      ["Encoded once", "The stream is encoded once and copied to every destination, so more destinations do not cost more of your computer."],
      ["Reconnects by itself", "A dropped connection reconnects on its own. Stream keys stay in your system keyring."],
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
          Record, edit and turn long videos into shorts in one free app.
        </p>
      </PageHead>

      <div className="wrap">
        <div className="frame">
          <Shot src="/images/editor.webp" alt="The MiniVidCut editor with AI changes to review, a captioned preview and a timeline" width={1800} height={1125} priority sizes="(max-width: 1100px) 100vw, 1032px" />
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
