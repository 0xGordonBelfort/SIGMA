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
}: {
  size?: number;
  className?: string;
  title?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[5px] bg-green-500/10 font-black leading-none text-green-300 ring-1 ring-inset ring-green-400/50",
        className
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.6) }}
      aria-label={title}
      title={title}
    >
      Σ
    </span>
  );
}
