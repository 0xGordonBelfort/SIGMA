// Square-cornered tiles for addresses: token logos and paired-pool graphics.
//
// ── WHY THIS EXISTS ALONGSIDE <Avatar> ──
// `src/components/ui/Avatar.tsx` is the house primitive ("Square rounded-corner
// avatars — Sigma's signature look", 96 files) and it is already square. Use it
// for PEOPLE. This is for ADDRESSES: it derives a stable two-character glyph and
// hue from a base58 string, because a market row is a wall of pubkeys and an
// unrecognisable one is the same as an unlabelled one. It also carries the
// paired-asset graphic, which no existing component provides.
//
// Named Tile, not SquareAvatar, because bagwork already ships a SquareAvatar
// (src/components/bagwork/SquareAvatar.tsx). Two components with one name is the
// ambiguity that makes a rule unenforceable.
//
// ── THE BRANDING RULE, IN ONE PLACE ──
// Profile pictures, token logos and liquidity-pool graphics are SQUARE. Never a
// circle, never a pill. The radius is `rounded-avatar` — a token that already
// existed in tailwind.config.ts (`borderRadius: { avatar: "12px" }`, commented
// "Square-ish rounded corners for avatars/cards") and had ZERO usages in the
// tree. It was defined and never adopted; this is the adoption.
//
// Using that token rather than a literal `rounded-none` is deliberate. The rule
// is "not a circle", and 12px is the house answer for square-with-soft-corners —
// it sits with the card radii instead of fighting them. A hard 0 would read as a
// different design language on a surface built from rounded cards.
//
// Every image site should route through here so the rule has ONE definition. A
// rule enforced by 103 separate class strings is a rule waiting to drift.

import * as React from "react";

const SIZES = {
  xs: "h-6 w-6 text-[10px]",
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-14 w-14 text-base",
  xl: "h-20 w-20 text-xl",
} as const;

export type SquareAvatarSize = keyof typeof SIZES;

/** Deterministic two-character glyph from an address, so a market with no logo
 *  still renders something stable rather than an empty box that shifts layout. */
function glyphFor(seed: string): string {
  const s = seed.replace(/[^A-Za-z0-9]/g, "");
  return (s.slice(0, 2) || "??").toUpperCase();
}

/** Deterministic hue from the same seed — identity you can recognise at a glance
 *  without loading an image. Not decorative: these rows are addresses, and an
 *  address is hard to scan. */
function hueFor(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360;
  return h;
}

export function TileAvatar({
  src,
  seed,
  alt,
  size = "md",
  className = "",
}: {
  src?: string | null;
  /** Address or id used for the fallback glyph and colour. */
  seed: string;
  alt: string;
  size?: SquareAvatarSize;
  className?: string;
}) {
  const hue = hueFor(seed);
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-avatar border border-ink-600 bg-ink-700 font-semibold text-white/90 ${SIZES[size]} ${className}`}
      style={src ? undefined : { backgroundColor: `hsl(${hue} 32% 28%)` }}
      aria-hidden={alt ? undefined : true}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={alt} className="h-full w-full rounded-avatar object-cover" />
      ) : (
        glyphFor(seed)
      )}
    </span>
  );
}

/** A paired-asset (liquidity pool) graphic: two SQUARE tiles, offset rather than
 *  overlapped-and-circular, which is the usual pattern and the one the branding
 *  rule rules out. */
export function PoolPairGraphic({
  baseSeed,
  quoteSeed,
  baseSrc,
  quoteSrc,
  baseAlt,
  quoteAlt,
  size = "md",
}: {
  baseSeed: string;
  quoteSeed: string;
  baseSrc?: string | null;
  quoteSrc?: string | null;
  baseAlt: string;
  quoteAlt: string;
  size?: SquareAvatarSize;
}) {
  return (
    <span className="inline-flex items-center" aria-label={`${baseAlt} paired with ${quoteAlt}`}>
      <TileAvatar src={baseSrc} seed={baseSeed} alt={baseAlt} size={size} />
      <TileAvatar
        src={quoteSrc}
        seed={quoteSeed}
        alt={quoteAlt}
        size={size}
        className="-ml-2 ring-2 ring-ink-900"
      />
    </span>
  );
}
