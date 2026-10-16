// Bag Work — square-rounded profile picture, the creator-token cue-card
// grammar (CreatorRow's `rounded-[3px]` square pfp). Used on the BountyCard
// graphic's bottom-left corner.
//
// ⚠️ This used to describe itself as "a rounded-SQUARE twin of CircleAvatar,
// which stays a clean circle for auctions / submissions / the right rail."
// CircleAvatar is GONE (branding pass 2026-09-22) — profile pictures, token
// logos and pool graphics are square everywhere, so a circular twin had nothing
// left to be a twin of. Its three call sites now use the house <Avatar>
// primitive, which was already square (src/components/ui/Avatar.tsx:1).
import Image from "next/image";
import { cn } from "@/lib/utils";

export function SquareAvatar({
  src,
  alt,
  size = 30,
  radius = 5,
  className,
}: {
  src?: string | null;
  alt: string;
  size?: number;
  /** Corner radius in px — keeps the ~0.16 square-rounded ratio of the cue
   *  card's 20px/rounded-[3px] pfp at any size (sharpened from ~0.23 in the
   *  founder's 2026-10-08 corner pass; see tailwind.config.ts). */
  radius?: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center overflow-hidden bg-ink-800 ring-1 ring-inset ring-white/10",
        className
      )}
      style={{ width: size, height: size, borderRadius: radius }}
    >
      {src ? (
        <Image
          src={src}
          alt={alt}
          width={size}
          height={size}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="font-bold text-ink-300" style={{ fontSize: size * 0.4 }}>
          {alt.slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}
