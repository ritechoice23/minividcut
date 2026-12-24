import { Shot } from "@/components/Shot";
import Link from "next/link";
import type { Metadata } from "next";
import { CutLine } from "@/components/CutLine";
import { DownloadButton } from "@/components/DownloadButton";
import { FaqList } from "@/components/FaqList";
import { JsonLd } from "@/components/JsonLd";
import { GUIDES, LANDING, pagePath } from "@/lib/pages";
import { AUTHOR, DESCRIPTION, FAQS, RELEASED, SITE_NAME, VERSION, abs } from "@/lib/site";

export const metadata: Metadata = {
  alternates: { canonical: abs("/") },
};

const MORE = [
  ["Recording check", "Settings → About encodes and reads back a short test file, and can briefly open each camera and microphone. Nothing it captures is kept."],
  ["Moments", "Press M while recording to mark a good part. Each mark opens as a ready-made clip."],
  ["Improve voice", "Remove background noise from a microphone and even out its level, then save a separate video."],
  ["Folder projects", "Transcribe a batch of recordings, then ask your AI assistant to find shots across the folder."],
  ["Design layers", "Add text, images and shapes to one clip or to all of them. Lower the opacity to make a logo or text watermark."],
  ["Music", "Import your own tracks, or search a library of free CC0 music and sound effects. Set volume, start point and fades."],
  ["Bulk export", "Save every clip in one go, vertical or landscape, using your graphics card when it can and the processor otherwise."],
  ["Command palette", "Press Ctrl K to search every action, tool and setting."],
  ["Self-updating", "New versions download in the background and install when you close the app."],
] as const;

export default function Home() {
  return (
    <>
      <JsonLd
        data={[
          {
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            name: SITE_NAME,
            applicationCategory: "MultimediaApplication",
            applicationSubCategory: "Screen recorder and video editor",
            operatingSystem: "Windows 10, Windows 11, macOS, Linux",
            softwareVersion: VERSION,
            datePublished: "2026-11-12",
            alternateName: ["Mini Vid Cut", "MiniVidCut free video app"],
            keywords: "free screen recorder, multi camera recorder, phone as webcam, video editor no watermark, long video to shorts, free auto captions, live streaming",
            dateModified: RELEASED,
            description: DESCRIPTION,
            url: abs("/"),
            downloadUrl: abs("/download/"),
            installUrl: abs("/download/"),
            image: abs("/og.png"),
            screenshot: [abs("/images/editor.webp"), abs("/images/smart-split.webp"), abs("/images/caption-style.webp")],
            license: "https://opensource.org/licenses/MIT",
            isAccessibleForFree: true,
            offers: { "@type": "Offer", price: "0", priceCurrency: "USD", availability: "https://schema.org/InStock" },
            author: { "@type": "Person", name: AUTHOR },
            featureList: [
              "Record up to four cameras, windows or displays with microphones and system audio",
              "Use a phone as a camera over Wi-Fi with no app to install",
              "Go live to YouTube, Twitch, Facebook and Kick at once over RTMP",
              "Timeline editor for cutting and trimming",
              "Find clips by describing them",
              "Automatic captions in six looks",
              "Automatic clip titles",
              "Text, image, shape and music layers",
              "Vertical 9:16 and landscape 16:9 export",
              "Publish to YouTube",
              "Local AI that works offline after a one-time download",
            ],
          },
          {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: FAQS.slice(0, 10).map((f) => ({
              "@type": "Question",
              name: f.q,
              acceptedAnswer: { "@type": "Answer", text: f.a },
            })),
          },
        ]}
      />

      <section className="hero wrap">
        <h1>
          The smart way to work
          <br />
          on video.
        </h1>
        <p className="lede">
          Record your screen, cameras and phone. Edit on a timeline. Turn long videos into captioned shorts. All free,
          on your own computer.
        </p>

        <div className="hero-cta">
          <DownloadButton size="lg" label="Download free" />
          <p className="hero-meta" style={{ margin: 0 }}>
            <Link href="/changelog/">What’s new in {VERSION}</Link>
            <span>Windows, macOS and Linux</span>
          </p>
        </div>

        <CutLine />

        <div className="hero-shot">
          <div className="frame">
            <Shot
              src="/images/editor.webp"
              alt="The MiniVidCut editor: captions and clips beside a vertical preview, with the timeline below"
              width={1800}
              height={1200}
              priority
              sizes="(max-width: 1000px) 100vw, 980px"
            />
          </div>
          <p className="caption-text">Three clips found in a 74 second recording, each with its own title and captions.</p>
        </div>
      </section>

      <div className="free-band">
        <div className="wrap">
          <span><strong>Free</strong> with no trial, Pro plan or credits.</span>
          <span>Recordings and clips have <strong>no watermark</strong>.</span>
          <span><Link href="/free/">See exactly what is free</Link></span>
        </div>
      </div>

      <section className="section wrap" aria-labelledby="how">
        <div className="section-head">
          <h2 id="how">Start with what you are making</h2>
          <p>Home shows your work and three ways to begin. The workspace opens once you pick one.</p>
        </div>
        <div className="steps">
          <div className="step">
            <span className="num">1</span>
            <h3>Record a video</h3>
            <p>Screen, up to four cameras, a phone and your microphones in one take. Stream it live at the same time if you like.</p>
          </div>
          <div className="step">
            <span className="num">2</span>
            <h3>Edit a video</h3>
            <p>Open any file, or a recording straight from the studio, and cut, trim and caption it on a timeline.</p>
          </div>
          <div className="step">
            <span className="num">3</span>
            <h3>Make shorts</h3>
            <p>Bring a long video from a file, a link or a folder. Describe the clips you want and export them all at once.</p>
          </div>
        </div>
      </section>

      <section className="section wrap" aria-labelledby="record">
        <div className="section-head">
          <h2 id="record">A recording studio that fits on your desk</h2>
          <p>
            One take, one file. No second app to mix the camera and the screen, and no watermark on the result.
          </p>
        </div>
        <div className="grid">
          <div className="cell">
            <h3>Up to four pictures</h3>
            <p>Cameras, single windows or whole displays, in six live layouts. Landscape or portrait, up to 4K or 8K where your encoder allows.</p>
          </div>
          <div className="cell">
            <h3>Only the windows you choose</h3>
            <p>On Windows, tick an editor, a browser and a terminal. Each becomes its own picture and notifications and chat stay out.</p>
          </div>
          <div className="cell">
            <h3>A phone as a camera</h3>
            <p>Scan a code and tap Start camera. Nothing to install, and the encrypted picture stays on your Wi-Fi. <Link href="/use-phone-as-camera/">How pairing works</Link></p>
          </div>
          <div className="cell">
            <h3>Go live</h3>
            <p>Paste RTMP links from YouTube, Twitch, Facebook or Kick and stream to all of them at once, with or without recording.</p>
          </div>
          <div className="cell">
            <h3>A mixer for every microphone</h3>
            <p>Each microphone and your system audio get a fader and a level meter. Monitor on headphones with little delay.</p>
          </div>
          <div className="cell">
            <h3>Light and colour</h3>
            <p>Looks, automatic correction and colour wheels for each camera. Save your own looks by name.</p>
          </div>
        </div>
        <p className="muted" style={{ marginTop: 20 }}>
          Read more on the <Link href="/free-screen-recorder/">free screen and camera recorder</Link> page.
        </p>
      </section>

      <section className="section wrap" aria-labelledby="tools">
        <div className="section-head">
          <h2 id="tools">Find the clips, caption them, set the look</h2>
        </div>

        <div className="feature" style={{ marginTop: 0 }}>
          <div className="feature-copy">
            <h3>Find clips by describing them</h3>
            <p>
              Pick a quick search such as key takeaways, funny moments or tips, or type your own. MiniVidCut reads the
              transcript and ranks the moments that match.
            </p>
            <ul className="ticks">
              <li>Every suggestion comes with a short reason</li>
              <li>Set a maximum length and clips fill up to it</li>
              <li>Suggestions appear on the timeline before you add them</li>
              <li>Prefer to cut by the clock? Split by time instead</li>
            </ul>
          </div>
          <div className="frame">
            <Shot src="/images/smart-split.webp" alt="Find Clips listing three suggested moments with reasons and their positions on the timeline" width={1600} height={1051} sizes="(max-width: 860px) 100vw, 620px" />
          </div>
        </div>

        <div className="feature flip">
          <div className="feature-copy">
            <h3>Captions that look right</h3>
            <p>
              Automatic captions you can edit word by word, in six looks. Choose position, size, font and outline, then
              apply one look to every clip.
            </p>
            <ul className="ticks">
              <li>Classic, Highlight, Boxed, Word by word, Bold and Serif</li>
              <li>Timing stays in step when you trim a clip</li>
              <li>The preview updates as you adjust</li>
            </ul>
          </div>
          <div className="frame">
            <Shot src="/images/caption-style.webp" alt="The Style tab with caption looks, placement, text and outline controls beside a vertical preview" width={1600} height={1051} sizes="(max-width: 860px) 100vw, 620px" />
          </div>
        </div>

        <div className="feature">
          <div className="feature-copy">
            <h3>Use the AI you already have</h3>
            <p>
              Clips and titles are found on your PC by default. If you already use Claude Code, Codex or OpenCode,
              choose it in Settings and click Sign in.
            </p>
            <ul className="ticks">
              <li>Your video and audio files are never sent. It gets text, and in Edits small stills when it needs to look. You are told first and can turn the stills off</li>
              <li>It counts toward your own plan or key</li>
              <li>MiniVidCut never sees your password or token</li>
            </ul>
          </div>
          <div className="frame">
            <Shot src="/images/settings-ai.webp" alt="Settings, AI tab, with this device, Claude Code, Codex and OpenCode as choices" width={1600} height={1051} sizes="(max-width: 860px) 100vw, 620px" />
          </div>
        </div>
      </section>

      <section className="section wrap" aria-labelledby="more">
        <div className="section-head">
          <h2 id="more">More in the app</h2>
        </div>
        <div className="grid">
          {MORE.map(([t, d]) => (
            <div className="cell" key={t}>
              <h3>{t}</h3>
              <p>{d}</p>
            </div>
          ))}
        </div>
        <p className="muted" style={{ marginTop: 20 }}>
          See everything in <Link href="/features/">Features</Link>.
        </p>
      </section>

      <section className="section wrap" aria-labelledby="publish">
        <div className="section-head">
          <h2 id="publish">Publish to YouTube or export files</h2>
          <p>
            Connect your YouTube channels once, then choose where to send each batch from Export.
          </p>
        </div>
        <div className="grid publish-options">
          <div className="cell">
            <h3>YouTube</h3>
            <p>
              Upload as Private, Unlisted or Public, each with its own title and description. Schedule how many go
              public each day and at what time. Uploads resume after a dropped connection or a restart.
            </p>
          </div>
          <div className="cell">
            <h3>TikTok</h3>
            <p>
              Export vertical clips and upload them in TikTok. New TikTok, Facebook and Instagram connections are temporarily unavailable.
            </p>
          </div>
        </div>
      </section>

      <section className="section wrap" aria-labelledby="private">
        <div className="panel">
          <div>
            <h2 id="private">
              Works 100% offline on your PC
            </h2>
            <p>
              The AI runs on your computer. After a one-time model download of about 1 GB, speech recognition,
              captions, clip finding and titles all run with the internet switched off. Your videos leave your PC only when you publish a clip or stream live.
            </p>
            <p className="link-row">
              <Link href="/free-ai-clip-maker/">How the local AI works</Link>
              <Link href="/privacy/">Privacy policy</Link>
            </p>
          </div>
          <div className="flow" aria-label="What works offline and what needs a connection">
            <div className="stay"><b>Offline</b> Speech recognition and captions</div>
            <div className="stay"><b>Offline</b> Find Clips and titles</div>
            <div className="stay"><b>Offline</b> Editing, music you imported, export</div>
            <div><b>Online</b> Only to publish, update, or use an assistant you chose</div>
          </div>
        </div>
      </section>

      <section className="section wrap" aria-labelledby="guides">
        <div className="section-head">
          <h2 id="guides">Guides for each kind of recording</h2>
        </div>
        <div className="grid">
          {[...LANDING.filter((p) => p.slug !== "free").slice(0, 6), ...GUIDES.slice(0, 3)].map((p) => (
            <Link key={p.slug} href={pagePath(p)} className="cell cell-link">
              <h3>{p.h1}</h3>
              <p>{p.description}</p>
            </Link>
          ))}
        </div>
        <p className="muted" style={{ marginTop: 20 }}>
          Browse all <Link href="/guides/">free guides</Link>.
        </p>
      </section>

      <section className="section wrap" aria-labelledby="faq">
        <div className="section-head">
          <h2 id="faq">Common questions</h2>
        </div>
        <FaqList items={FAQS.slice(0, 10)} />
        <p className="muted" style={{ marginTop: 20 }}>
          More answers on the <Link href="/faq/">FAQ page</Link>.
        </p>
      </section>

      <section className="cta wrap">
        <h2>Record or cut your next video</h2>
        <p>
          Free for Windows, macOS and Linux. No watermark, no account. Version {VERSION}.
        </p>
        <DownloadButton size="lg" label="Download free" />
        <p className="small muted" style={{ marginTop: 18 }}>
          <Link href="/download/">Install help and system requirements</Link>
        </p>
      </section>
    </>
  );
}
