import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ContentView } from "@/components/ContentView";
import { LANDING, pagePath } from "@/lib/pages";
import { abs } from "@/lib/site";

export const dynamicParams = false;

export function generateStaticParams() {
  return LANDING.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const page = LANDING.find((p) => p.slug === slug);
  if (!page) return {};
  const url = abs(pagePath(page));
  return {
    title: { absolute: page.title },
    description: page.description,
    keywords: page.keywords,
    alternates: { canonical: url },
    openGraph: { type: "website", url, title: page.title, description: page.description, siteName: "MiniVidCut", images: [abs("/og.png")] },
    twitter: { card: "summary_large_image", title: page.title, description: page.description, images: [abs("/og.png")] },
  };
}

export default async function LandingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = LANDING.find((p) => p.slug === slug);
  if (!page) notFound();
  return <ContentView page={page} />;
}
