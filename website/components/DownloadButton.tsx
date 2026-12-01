import { DOWNLOAD_URL } from "@/lib/site";

function WindowsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M3 5.5 10.5 4.4v7.1H3V5.5Zm8.6-1.2L21 3v8.5h-9.4V4.3ZM3 12.5h7.5v7.1L3 18.5v-6Zm8.6 0H21V21l-9.4-1.3v-7.2Z" />
    </svg>
  );
}

export function DownloadButton({
  label = "Download for Windows",
  size = "md",
}: {
  label?: string;
  size?: "sm" | "md" | "lg";
}) {
  return (
    <a className={`btn btn-primary btn-${size}`} href={DOWNLOAD_URL} rel="noopener" data-download download>
      <WindowsIcon />
      {label}
    </a>
  );
}
