import { posts } from "@/lib/blog";
import { abs } from "@/lib/site";

export const dynamic = "force-static";

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function GET() {
  const items = posts().map(
    (p) => `<item><title>${escapeXml(p.title)}</title>
    <link>${escapeXml(p.url)}</link><guid>${escapeXml(p.url)}</guid>
    <description>${escapeXml(p.description)}</description>
    <pubDate>${new Date(p.published).toUTCString()}</pubDate></item>`,
  );
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel><title>MiniVidCut Blog</title>
    <link>${escapeXml(abs("/blog/"))}</link><description>Video editing tools and comparisons</description>
    ${items.join("")}</channel></rss>`,
    { headers: { "Content-Type": "application/rss+xml" } },
  );
}
