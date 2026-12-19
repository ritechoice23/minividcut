import { posts } from "@/lib/blog";
import { BASE_PATH } from "@/lib/site";

export const dynamic = "force-static";

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

// Links are root-relative on purpose. The feed is a static file, so it cannot
// know which domain it is served from; a reader resolves these against the
// address it fetched the feed from, so the feed works on every domain.
export function GET() {
  const items = posts().map(
    (p) => `<item><title>${escapeXml(p.title)}</title>
    <link>${escapeXml(BASE_PATH + p.href)}</link><guid isPermaLink="false">${escapeXml(p.slug)}</guid>
    <description>${escapeXml(p.description)}</description>
    <pubDate>${new Date(p.published).toUTCString()}</pubDate></item>`,
  );
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel><title>MiniVidCut Blog</title>
    <link>${escapeXml(BASE_PATH + "/blog/")}</link><description>Video editing tools and comparisons</description>
    ${items.join("")}</channel></rss>`,
    { headers: { "Content-Type": "application/rss+xml" } },
  );
}
