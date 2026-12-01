import Link from "next/link";

export default function NotFound() {
  return (
    <div className="page-head wrap">
      <h1>
        That page is <em>cut.</em>
      </h1>
      <p className="lede">
        It does not exist, or it moved. <Link href="/">Go home</Link> or <Link href="/download/">download MiniVidCut</Link>.
      </p>
    </div>
  );
}
