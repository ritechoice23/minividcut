import type { MetadataRoute } from "next";
import { ALL_PAGES, pagePath } from "@/lib/pages";
import { RELEASED, abs } from "@/lib/site";
import { posts } from "@/lib/blog";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const pages: [
    string,
    number,
    MetadataRoute.Sitemap[number]["changeFrequency"],
  ][] = [
    ["/", 1, "weekly"],
    ["/free/", 0.95, "monthly"],
    ["/features/", 0.9, "monthly"],
    ["/guides/", 0.8, "weekly"],
    ["/download/", 0.9, "weekly"],
    ["/faq/", 0.7, "monthly"],
    ["/changelog/", 0.6, "weekly"],
    ["/privacy/", 0.4, "yearly"],
    ["/terms/", 0.4, "yearly"],
  ];
  const content: typeof pages = ALL_PAGES.filter((p) => p.slug !== "free").map(
    (p) => [pagePath(p), p.kind === "guide" ? 0.7 : 0.85, "monthly"],
  );
  const articles = posts();
  return [...pages, ...content]
    .map<MetadataRoute.Sitemap[number]>(
      ([path, priority, changeFrequency]) => ({
        url: abs(path),
        lastModified: RELEASED,
        changeFrequency,
        priority,
      }),
    )
    .concat(
      {
        url: abs("/blog/"),
        lastModified: articles
          .map((p) => p.updated)
          .sort()
          .at(-1),
      },
      articles.map((p) => ({ url: p.url, lastModified: p.updated })),
    );
}
