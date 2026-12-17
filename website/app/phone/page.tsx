import type { Metadata } from "next";
import Camera from "./CameraView";
import "./phone.css";

export const metadata: Metadata = {
  title: "Phone camera",
  description: "Connect your phone camera to MiniVidCut over Wi-Fi.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function Phone() {
  return <Camera />;
}
