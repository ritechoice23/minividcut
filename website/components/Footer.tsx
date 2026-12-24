import Link from "next/link";
import { LogoMark } from "./Logo";
import { GUIDES, LANDING, pagePath } from "@/lib/pages";
import { AUTHOR, AUTHOR_URL, ISSUES_URL, NAV, SITE_NAME, SOURCE_URL, VERSION } from "@/lib/site";

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap footer-grid">
        <div>
          <Link href="/" className="brand" aria-label={`${SITE_NAME} home`}>
            <LogoMark size={24} />
            <span>{SITE_NAME}</span>
          </Link>
          <p className="muted small footer-note">
            Free AI video editor for Windows, macOS and Linux. Record, edit with AI or take control by hand, and publish. No watermark, no account. Version {VERSION}.
          </p>
        </div>
        <nav aria-label="Product">
          <h2 className="footer-title">Product</h2>
          <ul>
            {NAV.map((n) => (
              <li key={n.href}>
                <Link href={n.href}>{n.label}</Link>
              </li>
            ))}
            <li><Link href="/changelog/">Changelog</Link></li>
          </ul>
        </nav>
        <nav aria-label="Free tools">
          <h2 className="footer-title">Free tools</h2>
          <ul>
            {LANDING.filter((p) => p.slug !== "free").map((p) => (
              <li key={p.slug}>
                <Link href={pagePath(p)}>{p.h1.replace(/^A /, "").replace(/^./, (c) => c.toUpperCase())}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="Guides">
          <h2 className="footer-title">Guides</h2>
          <ul>
            {GUIDES.map((g) => (
              <li key={g.slug}>
                <Link href={pagePath(g)}>{g.h1.replace(/ \(.*\)$/, "")}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="More">
          <h2 className="footer-title">More</h2>
          <ul>
            <li><Link href="/privacy/">Privacy Policy</Link></li>
            <li><Link href="/terms/">Terms of Service</Link></li>
            <li><a href={SOURCE_URL} rel="noopener">Source code</a></li>
            <li><a href={ISSUES_URL} rel="noopener">Report a problem</a></li>
          </ul>
        </nav>
      </div>
      <div className="wrap footer-base muted small">
        <span>
          © 2026 <a href={AUTHOR_URL} rel="noopener">{AUTHOR}</a>. Released under the MIT license.
        </span>
        <span>MiniVidCut is not affiliated with YouTube or TikTok.</span>
      </div>
    </footer>
  );
}
