import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ContentView } from "@/components/ContentView";
import { GUIDES, pagePath } from "@/lib/pages";
import { abs } from "@/lib/site";

export const dynamicParams = false;

export function generateStaticParams() {
  return GUIDES.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const page = GUIDES.find((p) => p.slug === slug);
  if (!page) return {};
  const url = abs(pagePath(page));
  return {
    title: { absolute: page.title },
    description: page.description,
    keywords: page.keywords,
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      url,
      title: page.title,
      description: page.description,
      siteName: "MiniVidCut",
      images: [abs("/og.png")],
      publishedTime: page.published,
      modifiedTime: page.updated,
    },
    twitter: { card: "summary_large_image", title: page.title, description: page.description, images: [abs("/og.png")] },
  };
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = GUIDES.find((p) => p.slug === slug);
  if (!page) notFound();
  return <ContentView page={page} />;
}
