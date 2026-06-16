// LivePill — the streams page's LIVE indicator. A flat dark translucent pill that
// matches the sibling corner chips (viewers / market cap): bg-black/65 +
// backdrop-blur, NO border, NO glow/outline — just a pulsing green dot + "LIVE".
// Single source of truth so the hero, cards, and thumbnail strip all match.
//
// `size` controls the card/strip ("sm") vs hero header ("md") scale.
import { cn } from "@/lib/utils";

export function LivePill({
  size = "sm",
  className,
}: {
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md bg-black/65 font-bold uppercase tracking-wider text-white backdrop-blur-md",
        size === "sm" ? "gap-1.5 px-2 py-0.5 text-[10px]" : "gap-2 px-2.5 py-1 text-xs",
        className
      )}
    >
      <span
        className={cn(
          "rounded-full bg-green-400 motion-safe:animate-pulse",
          size === "sm" ? "h-1.5 w-1.5" : "h-2 w-2"
        )}
      />
      Live
    </span>
  );
}
