import { LatestRelease } from "@/components/LatestRelease";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { JsonLd } from "@/components/JsonLd";
import { AUTHOR, AUTHOR_URL, BASE_PATH, DESCRIPTION, SITE_NAME, abs } from "@/lib/site";
import "./globals.css";

const sans = Geist({ variable: "--font-sans", subsets: ["latin"], display: "swap" });
const mono = Geist_Mono({ variable: "--font-mono", subsets: ["latin"], display: "swap" });
const serif = Instrument_Serif({
  variable: "--font-serif",
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(abs("/")),
  title: {
    default: "100% Free Long Video to Shorts Maker, Offline AI | MiniVidCut",
    template: `%s | ${SITE_NAME}`,
  },
  description: DESCRIPTION,
  applicationName: SITE_NAME,
  authors: [{ name: AUTHOR, url: AUTHOR_URL }],
  creator: AUTHOR,
  keywords: [
    "free video clipper",
    "100% free video editor",
    "long video to shorts",
    "free AI clip maker",
    "offline AI video editor",
    "local AI video clipper",
    "free auto captions",
    "YouTube Shorts maker",
    "TikTok clip maker",
    "podcast clip maker",
    "video editor no watermark",
    "offline video editor Windows",
  ],
  alternates: { canonical: abs("/") },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: "MiniVidCut: 100% free long video to shorts maker with local AI that works offline",
    description: DESCRIPTION,
    url: abs("/"),
    images: [{ url: abs("/og.png"), width: 1200, height: 630, alt: `${SITE_NAME} editor with captions and clips` }],
  },
  twitter: {
    card: "summary_large_image",
    title: "MiniVidCut: 100% free long video to shorts maker",
    description: DESCRIPTION,
    images: [abs("/og.png")],
  },
  icons: {
    icon: [{ url: `${BASE_PATH}/icon.png`, type: "image/png", sizes: "512x512" }],
    apple: [{ url: `${BASE_PATH}/apple-icon.png`, sizes: "180x180" }],
  },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large" } },
};

export const viewport: Viewport = {
  themeColor: "#0d0d0c",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${serif.variable}`}>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <Header />
        <main id="main">{children}</main>
        <LatestRelease />
        <Footer />
        <JsonLd
          data={[
            {
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: SITE_NAME,
              url: abs("/"),
              description: DESCRIPTION,
              inLanguage: "en",
            },
            {
              "@context": "https://schema.org",
              "@type": "Person",
              name: AUTHOR,
              url: AUTHOR_URL,
            },
          ]}
        />
      </body>
    </html>
  );
}
