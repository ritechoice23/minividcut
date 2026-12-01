import Link from "next/link";
import { LogoMark } from "./Logo";
import { DownloadButton } from "./DownloadButton";
import { NAV, SITE_NAME } from "@/lib/site";

export function Header() {
  return (
    <header className="site-header">
      <div className="wrap header-row">
        <Link href="/" className="brand" aria-label={`${SITE_NAME} home`}>
          <LogoMark />
          <span>{SITE_NAME}</span>
        </Link>
        <Link href="/free/" className="free-badge" aria-label="MiniVidCut is 100% free">100% free</Link>
        <nav aria-label="Main" className="main-nav">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href}>
              {n.label}
            </Link>
          ))}
        </nav>
        <DownloadButton label="Download" size="sm" />
      </div>
    </header>
  );
}
