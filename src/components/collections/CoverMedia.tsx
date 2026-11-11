"use client";

// CoverMedia — renders a collection COVER (the unrevealed art) whatever its
// kind: a video loops muted inline; a static image or a GIF is an <img> (a
// GIF animates on its own). The kind is read off the URL's extension —
// Collection.coverUrl carries no kind column (prisma/sql/
// 2026-11-11-collection-cover.sql), and S3 keys keep the uploaded
// file's extension.

import { cn } from "@/lib/utils";

const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i;

export function isVideoCover(url: string): boolean {
  return VIDEO_EXT.test(url);
}

export function CoverMedia({
  url,
  className,
}: {
  url: string;
  className?: string;
}) {
  if (isVideoCover(url)) {
    return (
      <video
        src={url}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        aria-hidden
        className={cn("h-full w-full object-cover", className)}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      aria-hidden
      loading="lazy"
      decoding="async"
      className={cn("h-full w-full object-cover", className)}
    />
  );
}
