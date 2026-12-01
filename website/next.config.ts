import type { NextConfig } from "next";

// The site is a plain static export, so it can be hosted anywhere (GitHub Pages,
// Vercel, Netlify, any web server). Set NEXT_PUBLIC_BASE_PATH only when it is
// served from a sub-folder, e.g. "/minividcut" on a GitHub Pages project site.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  basePath: basePath || undefined,
  images: { unoptimized: true },
  poweredByHeader: false,
  // The site lives inside the app's repository, which has its own lockfile.
  turbopack: { root: import.meta.dirname },
};

export default nextConfig;
