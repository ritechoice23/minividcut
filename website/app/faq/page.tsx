import type { Metadata } from "next";
import { FaqList } from "@/components/FaqList";
import { JsonLd } from "@/components/JsonLd";
import { PageHead } from "@/components/PageHead";
import { FAQS, abs } from "@/lib/site";

export const metadata: Metadata = {
  title: "FAQ: Is MiniVidCut 100% Free?",
  description:
    "Is MiniVidCut really free? Answers on price, watermarks, limits, system requirements, privacy, Smart Split, captions, publishing to YouTube and TikTok, updates and more.",
  alternates: { canonical: abs("/faq/") },
  openGraph: { url: abs("/faq/"), title: "MiniVidCut FAQ" },
};

export default function FaqPage() {
  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: FAQS.map((f) => ({
            "@type": "Question",
            name: f.q,
            acceptedAnswer: { "@type": "Answer", text: f.a },
          })),
        }}
      />
      <PageHead title="Frequently asked questions" path="/faq/" crumb="FAQ">
        <p className="lede">Everything people ask before they install MiniVidCut.</p>
      </PageHead>
      <div className="wrap">
        <FaqList items={FAQS} />
      </div>
    </>
  );
}
