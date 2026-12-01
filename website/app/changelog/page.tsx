import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PageHead } from "@/components/PageHead";
import { Markdown } from "@/lib/markdown";
import { abs } from "@/lib/site";

export const metadata: Metadata = {
  title: "Changelog: Every Free MiniVidCut Release",
  description: "Every MiniVidCut release, newest first: new features, fixes and improvements.",
  alternates: { canonical: abs("/changelog/") },
  openGraph: { url: abs("/changelog/"), title: "MiniVidCut changelog" },
};

export default function ChangelogPage() {
  const source = readFileSync(join(process.cwd(), "content", "changelog.md"), "utf8");
  return (
    <>
      <PageHead title="Changelog" path="/changelog/" crumb="Changelog">
        <p className="lede">What changed in each release, newest first.</p>
      </PageHead>
      <div className="wrap">
        <div className="prose">
          <Markdown source={source} skipTitle />
        </div>
      </div>
    </>
  );
}
