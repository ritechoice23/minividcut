import type { MetadataRoute } from "next";
import { BASE_PATH, DESCRIPTION, SITE_NAME } from "@/lib/site";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE_NAME,
    short_name: SITE_NAME,
    description: DESCRIPTION,
    start_url: `${BASE_PATH}/`,
    display: "browser",
    background_color: "#0d0d0c",
    theme_color: "#0d0d0c",
    icons: [
      { src: `${BASE_PATH}/icon-192.png`, sizes: "192x192", type: "image/png" },
      { src: `${BASE_PATH}/icon.png`, sizes: "512x512", type: "image/png" },
    ],
  };
}
