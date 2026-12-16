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
  ["Folder projects", "Transcribe a batch of recordings, then ask your AI assistant to find shots across the folder."],
  ["Automatic titles", "Each clip is named from what is said in it. Edit any title, or press Auto-title to fill them all in."],
  ["Design layers", "Add text, images and shapes to one clip or to all of them. Lower the opacity to make a logo or text watermark."],
  ["Music", "Import your own tracks, or search a library of free CC0 music and sound effects. Set volume, start point and fades."],
  ["Intro and outro", "Add a short opening or closing card to every clip, and preview the finished cut right in the player."],
  ["Bulk export", "Save every clip in one go, vertical or landscape. It uses your graphics card when it can and the processor otherwise."],
  ["Command palette", "Press Ctrl K to search every action, tool and setting."],
  ["Self-updating", "New versions download in the background and install when you close the app."],
  ["Saved drafts", "Close the app and pick up where you left off. If you move the source video, point the app at it again."],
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
            applicationSubCategory: "Video editor",
            operatingSystem: "Windows 10, Windows 11, macOS, Linux",
            softwareVersion: VERSION,
            datePublished: "2026-11-12",
            alternateName: ["Mini Vid Cut", "MiniVidCut free video clipper"],
            keywords: "free video clipper, long video to shorts, free auto captions, free AI clip maker, podcast clip maker",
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
              "Find clips by describing them",
              "Automatic captions in six looks",
              "Automatic clip titles and descriptions",
              "Text, image, and shape layers for one clip or all clips",
              "Vertical 9:16 and landscape 16:9 export",
              "Publish to YouTube",
              "Local AI that works 100% offline after a one-time download",
              "Runs on your own PC",
            ],
          },
          {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: FAQS.slice(0, 8).map((f) => ({
              "@type": "Question",
              name: f.q,
              acceptedAnswer: { "@type": "Answer", text: f.a },
            })),
          },
        ]}
      />

      <section className="hero wrap">
        <h1>
          Long videos in.
          <br />
          Shorts out.
        </h1>
        <p className="lede">
          Turn recordings into captioned clips, free, with no watermark.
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
          <span>Clips export with <strong>no watermark</strong>.</span>
          <span><Link href="/free/">See exactly what is free</Link></span>
        </div>
      </div>

      <section className="section wrap" aria-labelledby="how">
        <div className="section-head">
          <h2 id="how">From one long recording to a batch of shorts</h2>
        </div>
        <div className="steps">
          <div className="step">
            <span className="num">1</span>
            <h3>Describe the clips</h3>
            <p>Open a video and say what you want, like “key takeaways” or “funny moments under 30 seconds.”</p>
          </div>
          <div className="step">
            <span className="num">2</span>
            <h3>Review what it found</h3>
            <p>Each suggestion shows a reason and sits on the timeline. Preview it, trim it, keep the ones you like.</p>
          </div>
          <div className="step">
            <span className="num">3</span>
            <h3>Export or publish</h3>
            <p>Save every clip in one go, or send them straight to YouTube from the Export window.</p>
          </div>
        </div>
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
              <li>Only transcript text is ever sent, never video or audio</li>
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
          <h2 id="more">More in the editor</h2>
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
              captions, clip finding and titles all run with the internet switched off. Your videos never leave your PC.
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
        <FaqList items={FAQS.slice(0, 8)} />
        <p className="muted" style={{ marginTop: 20 }}>
          More answers on the <Link href="/faq/">FAQ page</Link>.
        </p>
      </section>

      <section className="cta wrap">
        <h2>Cut your next video</h2>
        <p>
          Free for Windows, macOS and Linux. No watermark, no account, no limits. Version {VERSION}.
        </p>
        <DownloadButton size="lg" label="Download free" />
        <p className="small muted" style={{ marginTop: 18 }}>
          <Link href="/download/">Install help and system requirements</Link>
        </p>
      </section>
    </>
  );
}
