import Image from "next/image";
import Link from "next/link";
import { BASE_PATH } from "@/lib/site";
import type { Post } from "@/lib/blog";

export function Byline({ post }: { post: Post }) {
  return (
    <div className="byline">
      <time dateTime={post.published}>
        {new Date(post.published).toLocaleDateString("en-GB", {
          dateStyle: "medium",
          timeZone: "UTC",
        })}
      </time>{" "}
      · {post.minutes} min read
    </div>
  );
}

export function Cover({ post }: { post: Post }) {
  return (
    <Image
      src={BASE_PATH + post.cover}
      width={1200}
      height={630}
      alt={post.alt}
    />
  );
}

export function Stories({ items }: { items: Post[] }) {
  return (
    <div className="stories">
      {items.map((post) => (
        <Link key={post.slug} href={post.href}>
          <Cover post={post} />
          <span className="kicker">{post.category}</span>
          <h2>{post.title}</h2>
          <Byline post={post} />
        </Link>
      ))}
    </div>
  );
}
