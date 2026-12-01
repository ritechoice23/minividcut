import type { Metadata } from "next";
import Link from "next/link";
import { DownloadButton } from "@/components/DownloadButton";
import { PageHead } from "@/components/PageHead";
import { INSTALLER_SIZE, ISSUES_URL, RELEASED, VERSION, abs } from "@/lib/site";

export const metadata: Metadata = {
  title: "Download MiniVidCut Free for Windows",
  description: `Download MiniVidCut ${VERSION} for Windows 10 and 11 (x64), 100% free with no watermark, no account and no limits. Includes FFmpeg and updates itself.`,
  alternates: { canonical: abs("/download/") },
  openGraph: { url: abs("/download/"), title: "Download MiniVidCut for Windows" },
};

export default function DownloadPage() {
  return (
    <>
      <PageHead title={<>Download <em>MiniVidCut</em></>} path="/download/" crumb="Download">
        <p className="lede">100% free for Windows. No account, no trial, no watermark, no limits.</p>
      </PageHead>

      <div className="wrap">
        <div className="dl-card">
          <div>
            <h2>MiniVidCut {VERSION}</h2>
            <p>Windows installer, x64. Released {RELEASED}.</p>
          </div>
          <DownloadButton size="lg" label="Download installer" />
        </div>
        <dl className="specs">
          <div><dt>System</dt><dd>Windows 10 or 11, 64-bit</dd></div>
          <div><dt>Size</dt><dd>{INSTALLER_SIZE}</dd></div>
          <div><dt>Includes</dt><dd>FFmpeg and FFprobe</dd></div>
        </dl>

        <section className="section" aria-labelledby="install">
          <div className="section-head">
            <p className="eyebrow">Install</p>
            <h2 id="install">Four steps, about a minute</h2>
          </div>
          <ol className="install-steps">
            <li>
              <strong>Download the installer</strong>
              Press the button above. It opens the latest release; choose the file ending in <code>x64-setup.exe</code>.
            </li>
            <li>
              <strong>Run it</strong>
              If Windows SmartScreen shows a warning, choose <strong style={{ display: "inline" }}>More info</strong>,
              then <strong style={{ display: "inline" }}>Run anyway</strong>. The installer is not code-signed yet.
            </li>
            <li>
              <strong>Open MiniVidCut</strong>
              Windows installs the WebView2 runtime first if your PC does not already have it.
            </li>
            <li>
              <strong>Open a video</strong>
              Press Ctrl O, or drop a file in. The first time you generate captions or find clips, the app downloads a
              speech model once. After that it works offline.
            </li>
          </ol>
        </section>

        <section className="section prose" aria-labelledby="updates">
          <h2 id="updates" style={{ marginTop: 0 }}>Updates</h2>
          <p>
            Installed copies check for a new version shortly after they open, download it in the background and install
            it when you close the app. You can turn that off in Settings → Updates and check by hand at any time. Every
            update is signed, and the app verifies the signature before installing it.
          </p>
          <h2>Something not working?</h2>
          <p>
            Read the <Link href="/faq/">FAQ</Link>, or <a href={ISSUES_URL} rel="noopener">report a problem</a> and
            include your Windows version and what you were doing.
          </p>
          <p>
            Want an older version? They are listed in the <Link href="/changelog/">changelog</Link>.
          </p>
        </section>
      </div>
    </>
  );
}
