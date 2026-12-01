import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PageHead } from "@/components/PageHead";
import { Markdown } from "@/lib/markdown";
import { abs } from "@/lib/site";

export const metadata: Metadata = {
  title: "Privacy Policy: No Account, No Analytics",
  description:
    "MiniVidCut runs on your PC. Read exactly what is stored, what is sent to YouTube, TikTok or an AI assistant, and when.",
  alternates: { canonical: abs("/privacy/") },
  openGraph: { url: abs("/privacy/"), title: "MiniVidCut Privacy Policy" },
};

export default function PrivacyPage() {
  const source = readFileSync(join(process.cwd(), "content", "privacy.md"), "utf8");
  return (
    <>
      <PageHead title="Privacy Policy" path="/privacy/" crumb="Privacy Policy" />
      <div className="wrap">
        <div className="prose">
          <Markdown source={source} skipTitle />
        </div>
      </div>
    </>
  );
}
