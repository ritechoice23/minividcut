"use client";

import { useEffect } from "react";

// Keeps every download button pointing at the newest installer even between
// site deploys. Falls back silently to the link baked in at build time.
export function LatestRelease() {
  useEffect(() => {
    const links = document.querySelectorAll<HTMLAnchorElement>("a[data-download]");
    if (!links.length) return;
    fetch("https://api.github.com/repos/ritechoice23/minividcut/releases/latest", {
      headers: { Accept: "application/vnd.github+json" },
    })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((rel: { assets: { name: string; browser_download_url: string }[] }) => {
        const asset = rel.assets.find((a) => /_x64-setup\.exe$/.test(a.name));
        if (asset) links.forEach((a) => (a.href = asset.browser_download_url));
      })
      .catch(() => {});
  }, []);
  return null;
}
