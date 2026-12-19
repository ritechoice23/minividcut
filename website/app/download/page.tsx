import type { Metadata } from "next";
import Link from "next/link";
import { PageHead } from "@/components/PageHead";
import { SOURCE_URL, ISSUES_URL, RELEASED, VERSION, abs } from "@/lib/site";

export const metadata: Metadata = {
  title: "Download MiniVidCut Free for Windows, macOS and Linux",
  description: `Download MiniVidCut ${VERSION} for Windows, macOS and Linux. Free screen recorder, video editor and shorts maker with no watermark and no account. Includes FFmpeg and updates itself.`,
  alternates: { canonical: abs("/download/") },
  openGraph: { url: abs("/download/"), title: "Download MiniVidCut for Windows, macOS and Linux" },
};

const platforms = [
  {
    name: "Windows",
    guide: "Windows 10 or 11 on an x64 PC. Run the installer to get started. SmartScreen may warn because the installer lacks an Authenticode signature.",
    files: [["Windows x64", "EXE", "windows-x64.exe"]],
  },
  {
    name: "macOS",
    guide: "Check About This Mac for your chip. Open the disk image and drag MiniVidCut to Applications. These builds are ad hoc signed and lack Apple notarization.",
    files: [["Apple silicon", "DMG", "macos-apple-silicon.dmg"], ["Intel", "DMG", "macos-intel.dmg"]],
  },
  {
    name: "Linux",
    guide: "For x64 systems. Make the AppImage executable to run it directly, or install the package for your distribution.",
    files: [["AppImage", "x64", "linux-x64.AppImage"], ["Debian / Ubuntu", "DEB", "linux-x64.deb"], ["Fedora / RHEL", "RPM", "linux-x64.rpm"]],
  },
];

export default function DownloadPage() {
  return (
    <>
      <PageHead title="Download MiniVidCut" path="/download/" crumb="Download">
        <p className="lede">Version {VERSION}, released {RELEASED}. <Link href="/changelog/">What’s new</Link></p>
      </PageHead>
      <div className="wrap">
        <div className="platforms">
          {platforms.map(({ name, guide, files }) => (
            <section className="platform" key={name}>
              <h2>{name}</h2>
              <p>{guide}</p>
              <div className="packages">
                {files.map(([label, format, file]) => (
                  <a key={file} href={`${SOURCE_URL}/releases/latest/download/MiniVidCut-${file}`}>
                    {label} <small>{format} ↓</small>
                  </a>
                ))}
              </div>
            </section>
          ))}
        </div>
        <section className="section prose">
          <h2 style={{ marginTop: 0 }}>Your first project</h2>
          <p>Choose Record to capture your screen and cameras, or open a video or a folder of recordings to edit and transcribe them. FFmpeg is included. Download the speech model once to generate captions offline.</p>
          <p>Go live to YouTube, Twitch and others from the Live tab, publish clips directly to YouTube, or export files for other platforms. New TikTok, Facebook and Instagram connections are temporarily unavailable.</p>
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
            include your operating system and version and what you were doing.
          </p>
          <p>
            Want an older version? Browse <a href={`${SOURCE_URL}/releases`}>all releases</a>.
          </p>
        </section>
      </div>
    </>
  );
}
