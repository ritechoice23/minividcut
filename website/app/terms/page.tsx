import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PageHead } from "@/components/PageHead";
import { Markdown } from "@/lib/markdown";
import { abs } from "@/lib/site";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "The terms for using MiniVidCut: your content, connected accounts, warranty and changes.",
  alternates: { canonical: abs("/terms/") },
  openGraph: { url: abs("/terms/"), title: "MiniVidCut Terms of Service" },
};

export default function TermsPage() {
  const source = readFileSync(join(process.cwd(), "content", "terms.md"), "utf8");
  return (
    <>
      <PageHead title="Terms of Service" path="/terms/" crumb="Terms of Service" />
      <div className="wrap">
        <div className="prose">
          <Markdown source={source} skipTitle />
        </div>
      </div>
    </>
  );
}
