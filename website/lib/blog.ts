import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import MarkdownIt from "markdown-it";
import { abs, BASE_PATH } from "./site";

const directory = path.join(process.cwd(), "blog");
const md = new MarkdownIt();
md.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
  const link = tokens[index];
  const href = String(link.attrGet("href") ?? "");
  if (href.startsWith("/")) link.attrSet("href", BASE_PATH + href);
  link.attrSet("class", "source-arrow-link");
  link.attrSet("target", "_blank");
  link.attrSet("rel", "noopener");
  link.attrSet("aria-label", "Open " + href);
  return renderer.renderToken(tokens, index, options);
};

const image = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, index, options, env, renderer) => {
  const picture = tokens[index];
  const src = String(picture.attrGet("src") ?? "");
  if (src.startsWith("/")) picture.attrSet("src", BASE_PATH + src);
  picture.attrSet("loading", "lazy");
  return image(tokens, index, options, env, renderer);
};

export function posts() {
  return fs
    .readdirSync(directory)
    .filter((file) => file.endsWith(".md"))
    .flatMap((file) => {
      const slug = file.slice(0, -3);
      const raw = fs
        .readFileSync(path.join(directory, file), "utf8")
        .replaceAll("\r\n", "\n");
      const parts = raw.match(/^---\n([\s\S]+?)\n---\n([\s\S]+)$/);
      if (!parts || !/^[a-z0-9-]+$/.test(slug))
        throw Error("Invalid blog file " + file);
      const meta = parse(parts[1]);
      if (meta.draft === true) return [];
      function field(key: string, fallback?: string): string {
        const value = meta[key] ?? fallback;
        if (typeof value !== "string" || !value.trim())
          throw Error(file + " missing " + key);
        return value;
      }
      const title = field("title");
      const description = field("description");
      const published = field("publishedAt");
      const updated = field("updatedAt", published);
      const body = parts[2];
      const href = "/blog/" + slug + "/";
      return [
        {
          slug,
          href,
          url: abs(href),
          title,
          description,
          published,
          updated,
          seoTitle: field("seoTitle", title),
          seoDescription: field("seoDescription", description),
          category: field("category"),
          author: field("author", "MiniVidCut"),
          cover: field("cover"),
          alt: field("coverAlt"),
          featured: meta.featured === true,
          minutes: Math.ceil(body.trim().split(/\s+/).length / 210),
          body,
        },
      ];
    })
    .sort(
      (a, b) =>
        b.published.localeCompare(a.published) ||
        Number(b.featured) - Number(a.featured),
    );
}

export type Post = ReturnType<typeof posts>[number];

export function renderArticle(body: string) {
  const tokens = md.parse(body, {});
  const headings: string[] = [];
  tokens.forEach((token, i) => {
    if (token.type === "heading_open" && token.tag === "h2") {
      headings.push(tokens[i + 1].content);
      token.attrSet("id", "part-" + headings.length);
    }
  });
  return { headings, html: md.renderer.render(tokens, md.options, {}) };
}
