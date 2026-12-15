import Link from "next/link";
import { posts } from "@/lib/blog";
import { abs } from "@/lib/site";
import { Byline, Cover, Stories } from "./Stories";

const title = "Video editing tools and comparisons";
const description =
  "Practical advice on picking a video editor, clipping interviews and captioning shorts from the team behind MiniVidCut.";
export const metadata = {
  title,
  description,
  alternates: {
    canonical: abs("/blog/"),
    types: { "application/rss+xml": abs("/blog/feed.xml") },
  },
  openGraph: {
    title,
    description,
    url: abs("/blog/"),
    images: [abs("/og.png")],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: [abs("/og.png")],
  },
} as const;

export default function Blog() {
  const all = posts();
  const lead = all.find((p) => p.featured) ?? all[0];
  return (
    <>
      <div className="mast">
        <h1>
          The <em>blog</em>
        </h1>
        <a href={abs("/blog/feed.xml")}>RSS ↗</a>
      </div>
      {lead && (
        <Link className="lead" href={lead.href}>
          <Cover post={lead} />
          <div>
            <span className="kicker">Featured / {lead.category}</span>
            <h2>{lead.title}</h2>
            <p>{lead.description}</p>
            <Byline post={lead} />
          </div>
        </Link>
      )}
      <Stories items={all.filter((p) => p !== lead)} />
    </>
  );
}
