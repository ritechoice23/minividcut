import type { Metadata } from "next";
import Link from "next/link";
import { PageHead } from "@/components/PageHead";
import { DownloadButton } from "@/components/DownloadButton";
import { GUIDES, LANDING, pagePath } from "@/lib/pages";
import { abs } from "@/lib/site";

export const metadata: Metadata = {
  title: "Free Guides: Shorts, Captions & Podcast Clips",
  description:
    "Free step-by-step guides to turning long videos into shorts, adding captions, clipping podcasts and choosing the best moments, using the free MiniVidCut app.",
  alternates: { canonical: abs("/guides/") },
  openGraph: { url: abs("/guides/"), title: "Free guides from MiniVidCut" },
};

export default function GuidesIndex() {
  return (
    <>
      <PageHead title="Free guides" path="/guides/" crumb="Guides">
        <p className="lede">Practical, step-by-step help for turning long videos into shorts, all with free tools.</p>
      </PageHead>
      <div className="wrap">
        <div className="grid">
          {GUIDES.map((g) => (
            <Link key={g.slug} href={pagePath(g)} className="cell cell-link">
              <h3>{g.h1}</h3>
              <p>{g.description}</p>
            </Link>
          ))}
        </div>

        <section className="section" aria-labelledby="uses">
          <div className="section-head">
            <h2 id="uses">Free tools for every kind of clip</h2>
          </div>
          <div className="grid">
            {LANDING.map((p) => (
              <Link key={p.slug} href={pagePath(p)} className="cell cell-link">
                <h3>{p.h1}</h3>
                <p>{p.description}</p>
              </Link>
            ))}
          </div>
        </section>

        <section className="cta">
          <h2>Try it <em>free.</em></h2>
          <p>No watermark, no account, no limits.</p>
          <DownloadButton size="lg" label="Download free for Windows" />
        </section>
      </div>
    </>
  );
}
