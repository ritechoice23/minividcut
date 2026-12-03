import type { Metadata } from "next";

// A hand-off page for the app's Facebook sign-in, not something to find in search.
export const metadata: Metadata = {
  title: "Returning to MiniVidCut",
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
