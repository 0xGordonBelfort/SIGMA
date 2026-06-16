"use client";

// TokenGraphic — renders a TOKEN's own logo/artwork, deliberately
// separate from the creator's face (which lives in `imageUrl` /
// `mockHost.avatarUrl` and is only shown when representing the host).
//
// Source priority:
//   1. `logoUrl` — a real uploaded token logo, when present.
//   2. Themed art derived from the token's `emoji` (Twemoji flat
//      illustration — e.g. 🐕 → a dog for BONK, 🐐 → a goat for GOAT),
//      so a memecoin shows its own creature/symbol, never a person.
//   3. If that art fails to load, a styled emoji badge (big glyph on a
//      dark rounded tile) — richer than a bare inline emoji.

import { useState } from "react";
import { cn } from "@/lib/utils";

/** Build a Twemoji flat-illustration URL from an emoji. All the token
 *  emojis in the dataset are single code points, so a simple codepoint
 *  join covers them. */
function twemojiUrl(emoji: string): string {
  const cp = [...emoji]
    .map((c) => c.codePointAt(0)?.toString(16))
    .filter(Boolean)
    .join("-");
  return `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/${cp}.png`;
}

export function TokenGraphic({
  logoUrl,
  emoji,
  size,
  rounded = "rounded-md",
  className,
}: {
  /** Real uploaded token logo (overrides the emoji-derived art). */
  logoUrl?: string | null;
  /** Token emoji — drives the themed fallback art. */
  emoji: string;
  size: number;
  /** Tailwind rounding class (e.g. "rounded-md", "rounded-full"). */
  rounded?: string;
  className?: string;
}) {
  const src = logoUrl ?? twemojiUrl(emoji);
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={cn(
          "shrink-0 grid place-items-center bg-ink-900",
          rounded,
          className
        )}
        style={{ width: size, height: size, fontSize: Math.round(size * 0.55) }}
        aria-hidden
      >
        {emoji}
      </div>
    );
  }

  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={src}
      alt=""
      aria-hidden
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={cn(
        "shrink-0 object-contain bg-ink-900 p-0.5",
        rounded,
        className
      )}
      style={{ width: size, height: size }}
    />
  );
}
