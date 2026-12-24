import Link from "next/link";
import { DownloadButton } from "./DownloadButton";
import { FaqList } from "./FaqList";
import { FreeChips } from "./FreeChips";
import { JsonLd } from "./JsonLd";
import { PageHead } from "./PageHead";
import { Markdown } from "@/lib/markdown";
import { byPath, pagePath, type ContentPage } from "@/lib/pages";
import { AUTHOR, AUTHOR_URL, SITE_NAME, VERSION, abs } from "@/lib/site";

export function ContentView({ page }: { page: ContentPage }) {
  const path = pagePath(page);
  const isGuide = page.kind === "guide";
  const related = page.related.map(byPath).filter((p): p is ContentPage => Boolean(p));

  return (
    <>
      <JsonLd
        data={[
          isGuide
            ? {
                "@context": "https://schema.org",
                "@type": "Article",
                headline: page.h1,
                description: page.description,
                datePublished: page.published,
                dateModified: page.updated ?? page.published,
                mainEntityOfPage: abs(path),
                image: abs("/og.png"),
                author: { "@type": "Person", name: AUTHOR, url: AUTHOR_URL },
                publisher: { "@type": "Person", name: AUTHOR, url: AUTHOR_URL },
                about: { "@type": "SoftwareApplication", name: SITE_NAME, url: abs("/") },
              }
            : {
                "@context": "https://schema.org",
                "@type": "WebPage",
                name: page.title,
                description: page.description,
                url: abs(path),
                isPartOf: { "@type": "WebSite", name: SITE_NAME, url: abs("/") },
                about: { "@type": "SoftwareApplication", name: SITE_NAME, url: abs("/"), isAccessibleForFree: true },
              },
          ...(page.faqs
            ? [
                {
                  "@context": "https://schema.org",
                  "@type": "FAQPage",
                  mainEntity: page.faqs.map((f) => ({
                    "@type": "Question",
                    name: f.q,
                    acceptedAnswer: { "@type": "Answer", text: f.a.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") },
                  })),
                },
              ]
            : []),
        ]}
      />

      <PageHead
        title={page.h1}
        path={path}
        crumb={page.h1}
        parent={isGuide ? { name: "Guides", path: "/guides/" } : undefined}
      >
        <p className="lede">{page.intro}</p>
        <div className="hero-actions">
          <DownloadButton size="lg" label="Download free" />
          <FreeChips />
        </div>
        {isGuide && page.updated && (
          <p className="updated" style={{ marginTop: 20 }}>
            By <a href={AUTHOR_URL} rel="noopener">{AUTHOR}</a>. Updated{" "}
            <time dateTime={page.updated}>{new Date(page.updated).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</time>
          </p>
        )}
      </PageHead>

      <div className="wrap">
        <article className="prose">
          {page.sections.map((s) => (
            <section key={s.h} id={s.h.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}>
              <h2>{s.h}</h2>
              {s.p?.map((t, i) => <Markdown key={i} source={t} />)}
              {s.bullets && <Markdown source={s.bullets.map((b) => `- ${b}`).join("\n")} />}
              {s.steps && (
                <ol className="install-steps">
                  {s.steps.map((st) => (
                    <li key={st.t}>
                      <strong>{st.t}</strong>
                      <Markdown source={st.d} />
                    </li>
                  ))}
                </ol>
              )}
            </section>
          ))}
        </article>

        {page.faqs && (
          <section className="section" aria-labelledby="page-faq">
            <div className="section-head" style={{ marginBottom: 24 }}>
              <h2 id="page-faq">Questions</h2>
            </div>
            <FaqList items={page.faqs} />
          </section>
        )}

        {related.length > 0 && (
          <section className="section" aria-labelledby="related">
            <div className="section-head" style={{ marginBottom: 24 }}>
              <h2 id="related">Keep reading</h2>
            </div>
            <div className="grid">
              {related.map((r) => (
                <Link key={r.slug} href={pagePath(r)} className="cell cell-link">
                  <h3>{r.h1}</h3>
                  <p>{r.description}</p>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section className="cta">
          <h2>Download MiniVidCut</h2>
          <p>
            MiniVidCut {VERSION} for Windows, macOS and Linux. No watermark, no account, no limits.
          </p>
          <DownloadButton size="lg" label="Download free" />
        </section>
      </div>
    </>
  );
}
