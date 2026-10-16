import { cn } from "@/lib/utils";

/** Sigma marker — a single clean-bordered square with just the capital Greek
 *  sigma (Σ) glyph inside. Deliberately NOT the SigmaMark logo component (whose
 *  frame stroke + chunky glyph read as a busy "double border" at small sizes):
 *  one thin ring, a faint tint, and comfortable breathing room around the
 *  symbol. Shared by the DEX table marker + the Trending Sigma control. */
export function SigmaBadge({
  size = 16,
  className,
  title = "Sigma",
  gold = false,
}: {
  size?: number;
  className?: string;
  title?: string;
  /** Gold variant — the "boosted" Sigma marker. Swaps the green ring/tint/glyph
   *  for gold; still a SINGLE ring (never wrap this in another bordered box). */
  gold?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[3px] font-black ring-1 ring-inset",
        gold
          ? "bg-amber-400/10 text-amber-300 ring-amber-400/60"
          : "bg-green-500/10 text-green-300 ring-green-400/50",
        className
      )}
      // Explicit line-height == box height + flex centering keeps the capital
      // Σ optically centered (leading-none leaves it sitting slightly high).
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.64),
        lineHeight: `${size}px`,
      }}
      // aria-label only — NO native `title` attribute, which would surface a
      // browser tooltip (~1.5s delay) on top of any custom hover popover.
      aria-label={title}
    >
      Σ
    </span>
  );
}
