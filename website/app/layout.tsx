import "@fontsource-variable/dm-sans/index.css";
import type { Metadata, Viewport } from "next";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { JsonLd } from "@/components/JsonLd";
import { AUTHOR, AUTHOR_URL, BASE_PATH, DESCRIPTION, SITE_NAME, abs } from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(abs("/")),
  title: {
    default: "Free AI Video Editor for Windows, macOS and Linux | MiniVidCut",
    template: `%s | ${SITE_NAME}`,
  },
  description: DESCRIPTION,
  applicationName: SITE_NAME,
  authors: [{ name: AUTHOR, url: AUTHOR_URL }],
  creator: AUTHOR,
  keywords: [
    "free ai video editor",
    "ai video editor",
    "ai video editor no watermark",
    "free screen recorder",
    "free video editor no watermark",
    "multi camera recorder",
    "phone as webcam",
    "record screen and webcam",
    "long video to shorts",
    "free AI clip maker",
    "offline AI video editor",
    "free auto captions",
    "live stream to YouTube and Twitch",
    "YouTube Shorts maker",
    "open source video editor",
  ],
  alternates: { canonical: abs("/") },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: "MiniVidCut: the smartest way to work on video, with or without AI",
    description: DESCRIPTION,
    url: abs("/"),
    images: [{ url: abs("/og.png"), width: 1200, height: 630, alt: `${SITE_NAME}: the smartest way to work on video, with or without AI` }],
  },
  twitter: {
    card: "summary_large_image",
    title: "MiniVidCut: the smartest way to work on video, with or without AI",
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
    <html lang="en">
      <body>
        <link rel="describedby" type="text/plain" href={abs("/llms.txt")} />
        <a className="skip" href="#main">Skip to content</a>
        <Header />
        <main id="main">{children}</main>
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
