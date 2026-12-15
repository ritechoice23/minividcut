import Link from "next/link";

export function DownloadButton({
  label = "Download MiniVidCut",
  size = "md",
}: {
  label?: string;
  size?: "sm" | "md" | "lg";
}) {
  return (
    <Link className={`btn btn-primary btn-${size}`} href="/download/">
      <span aria-hidden="true">↓</span> {label}
    </Link>
  );
}
