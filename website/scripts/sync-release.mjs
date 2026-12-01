// Writes lib/release.json from the latest GitHub release so the site always
// shows the current version, date, size and installer link. If GitHub cannot be
// reached the previously committed lib/release.json is kept.
import { readFileSync, writeFileSync } from "node:fs";

const REPO = "ritechoice23/minividcut";
const FILE = "lib/release.json";

try {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "minividcut-site-build" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers });
  if (!res.ok) throw new Error(`GitHub responded ${res.status}`);
  const r = await res.json();
  const asset = r.assets.find((a) => /_x64-setup\.exe$/.test(a.name));
  if (!asset) throw new Error("latest release has no installer asset");
  const out = {
    version: r.tag_name.replace(/^v/, ""),
    released: r.published_at.slice(0, 10),
    sizeMB: Math.round(asset.size / 1e6),
    url: asset.browser_download_url,
  };
  const next = JSON.stringify(out, null, 2) + "\n";
  let prev = "";
  try { prev = readFileSync(FILE, "utf8"); } catch {}
  if (prev !== next) writeFileSync(FILE, next);
  console.log(`release.json: v${out.version}, ${out.sizeMB} MB`);
} catch (e) {
  console.log(`Could not refresh release info (${e.message}); using the committed lib/release.json`);
}
