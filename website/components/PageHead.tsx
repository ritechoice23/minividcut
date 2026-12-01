import Link from "next/link";
import type { ReactNode } from "react";
import { JsonLd } from "./JsonLd";
import { abs } from "@/lib/site";

export function PageHead({
  title,
  path,
  crumb,
  parent,
  eyebrow,
  children,
}: {
  title: ReactNode;
  path: string;
  crumb: string;
  parent?: { name: string; path: string };
  eyebrow?: string;
  children?: ReactNode;
}) {
  const items = [
    { name: "Home", path: "/" },
    ...(parent ? [parent] : []),
    { name: crumb, path },
  ];
  return (
    <div className="page-head wrap">
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: items.map((it, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: it.name,
            item: abs(it.path),
          })),
        }}
      />
      <nav aria-label="Breadcrumb" className="crumbs">
        <Link href="/">Home</Link>
        {parent && (
          <>
            {" / "}
            <Link href={parent.path}>{parent.name}</Link>
          </>
        )}
        {" / "}
        <span aria-current="page">{crumb.length > 48 ? `${crumb.slice(0, 46)}…` : crumb}</span>
      </nav>
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h1>{title}</h1>
      {children}
    </div>
  );
}
