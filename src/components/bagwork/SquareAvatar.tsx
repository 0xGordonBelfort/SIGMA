// Bag Work — square-rounded profile picture, the creator-token cue-card
// grammar (CreatorRow's `rounded-[5px]` square pfp). A rounded-SQUARE twin of
// CircleAvatar, which stays a clean circle for auctions / submissions / the
// right rail. Used on the BountyCard graphic's bottom-left corner.
import Image from "next/image";
import { cn } from "@/lib/utils";

export function SquareAvatar({
  src,
  alt,
  size = 30,
  radius = 7,
  className,
}: {
  src?: string | null;
  alt: string;
  size?: number;
  /** Corner radius in px — keeps the ~0.23 square-rounded ratio of the cue
   *  card's 20px/rounded-[5px] pfp at any size. */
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
