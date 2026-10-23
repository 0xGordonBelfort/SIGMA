// Square rounded-corner avatars — Sigma's signature look.
//
// RADIUS RATIO 0.12 (was 0.18, founder 2026-10-08): the square graphics
// read too rounded against the reference art. Same ~0.65 the whole corner
// scale took in tailwind.config.ts, so a classed tile and a computed one
// still agree at the same size.
import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/utils";

interface AvatarProps {
  src?: string | null;
  alt: string;
  size?: number;
  className?: string;
  /** A profile handle: the graphic becomes a link to /profile/<handle>
   *  (beta item 7, founder 2026-10-23: "Clicking a profile graphic goes
   *  straight to that profile"). The click never bubbles into a clickable
   *  parent (a card, a quote frame, a row), so the surface keeps its own
   *  tap. Never pass one from INSIDE an <a>/<Link> — nested anchors are
   *  invalid HTML; those surfaces are already links. */
  profileHandle?: string | null;
}

export function Avatar({ src, alt, size = 40, className, profileHandle }: AvatarProps) {
  const tile = (
    <div
      className={cn(
        "avatar-square bg-ink-700 flex items-center justify-center overflow-hidden",
        className
      )}
      style={{ width: size, height: size, borderRadius: Math.max(5, size * 0.12) }}
    >
      {src ? (
        <Image
          src={src}
          alt={alt}
          width={size}
          height={size}
          className="object-cover w-full h-full"
        />
      ) : (
        <span className="text-white font-bold" style={{ fontSize: size * 0.4 }}>
          {alt.slice(0, 1).toUpperCase()}
        </span>
      )}
    </div>
  );
  if (!profileHandle) return tile;
  return (
    <Link
      href={`/profile/${profileHandle}`}
      onClick={(e) => e.stopPropagation()}
      aria-label={`@${profileHandle}'s profile`}
      data-testid="avatar-profile-link"
      className="inline-block shrink-0 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-400"
      style={{ width: size, height: size, borderRadius: Math.max(5, size * 0.12) }}
    >
      {tile}
    </Link>
  );
}
