import Link from "next/link";
import { notFound } from "next/navigation";
import { posts, renderArticle } from "@/lib/blog";
import { abs } from "@/lib/site";
import { DownloadButton } from "@/components/DownloadButton";
import { JsonLd } from "@/components/JsonLd";
import { Byline, Cover, Stories } from "../Stories";

export const generateStaticParams = () => posts().map(({ slug }) => ({ slug }));
type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const p = posts().find((item) => item.slug === slug) ?? notFound();
  const shared = {
    title: p.seoTitle,
    description: p.seoDescription,
    images: [{ url: abs(p.cover), alt: p.alt }],
  };
  return {
    ...shared,
    alternates: { canonical: p.url },
    authors: [{ name: p.author }],
    openGraph: {
      ...shared,
      type: "article",
      url: p.url,
      publishedTime: p.published,
      modifiedTime: p.updated,
    },
    twitter: { ...shared, card: "summary_large_image" },
  };
}

export default async function Article({ params }: Props) {
  const { slug } = await params;
  const all = posts();
  const p = all.find((item) => item.slug === slug) ?? notFound();
  const { headings, html } = renderArticle(p.body);
  const related = all
    .filter((item) => item !== p)
    .sort(
      (a, b) =>
        Number(b.category === p.category) - Number(a.category === p.category),
    )
    .slice(0, 3);
  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BlogPosting",
          headline: p.title,
          description: p.description,
          image: abs(p.cover),
          datePublished: p.published,
          dateModified: p.updated,
          author: {
            "@type": p.author === "MiniVidCut" ? "Organization" : "Person",
            name: p.author,
          },
          mainEntityOfPage: p.url,
        }}
      />
      <article>
        <header className="opening">
          <Link href="/blog/" className="kicker">
            ← Blog / {p.category}
          </Link>
          <h1>{p.title}</h1>
          <p>{p.description}</p>
          <div>
            {p.author} · <Byline post={p} />
          </div>
        </header>
        <Cover post={p} />
        <div className="reading">
          <aside>
            <span className="kicker">In this article</span>
            {headings.map((h, i) => (
              <a key={i} href={"#part-" + (i + 1)}>
                {h}
              </a>
            ))}
          </aside>
          <div>
            <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />
            <div className="try">
              <h2>Try MiniVidCut</h2>
              <p>
                Turn a recording into captioned shorts on your PC. Free, with no
                watermark.
              </p>
              <DownloadButton />
            </div>
          </div>
        </div>
      </article>
      <h2>
        Keep <em>reading</em>
      </h2>
      <Stories items={related} />
    </>
  );
}
