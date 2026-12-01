# MiniVidCut website

The public site for MiniVidCut: product pages, download, FAQ, changelog, privacy policy and terms.
Next.js 16 (App Router), exported as plain static files, no database and no tracking.

```powershell
npm install
npm run dev        # http://localhost:3000
npm run build      # static site in out/
```

## Configuration

Environment variables, both optional:

| Variable | Default | Use |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | `https://ritechoice23.github.io` | Origin used for canonical URLs, sitemap and social previews |
| `NEXT_PUBLIC_BASE_PATH` | empty | Set to `/minividcut` when served from a sub-folder (GitHub Pages project site) |

For a custom domain, set `NEXT_PUBLIC_SITE_URL=https://your-domain` and leave the base path empty.

## Where things live

- `lib/site.ts`: version, download link, FAQ and site-wide copy. **Change `DOWNLOAD_URL` here** when downloads move off GitHub.
- `app/`: pages (`/`, `/features`, `/download`, `/faq`, `/changelog`, `/privacy`, `/terms`), sitemap, robots and manifest.
- `content/`: Markdown for the changelog and policies. `changelog.md` is synced from the repo's `CHANGELOG.md` on every build.
- `public/`: images, icons, `og.png`, and the Google and TikTok site-verification files. Keep the verification files.
- `scripts/make-assets.mjs`: regenerates the WebP screenshots and social image from `../docs`.

On each release, bump `VERSION` and `RELEASED` in `lib/site.ts`.

Deployment is `.github/workflows/deploy-website.yml` (GitHub Pages).
