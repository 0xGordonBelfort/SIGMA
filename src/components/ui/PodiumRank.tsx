// PodiumRank — the rank cell for ranks 1-3: the hollow tilted crown over an
// italic 1ST/2ND/3RD mark, with a plain numeral for 4+.
//
// ⚠️ THE VALUES HERE ARE LIFTED VERBATIM, NOT REDESIGNED. This grammar
// already existed twice — SyndicatesBoard's MEDAL_TONES and, copied from it,
// RoomLeaderboardPanel's (whose own header says it reproduces "the
// SyndicatesBoard rank-cell grammar verbatim"). Neither was exported, so a
// third surface had the choice of a third copy or an extraction. This is the
// extraction: same gold/silver/bronze family as /leaderboard,
// DiamondLeaderboardPanel and the callout board.
//
// crownGlow is a double drop-shadow (dark seat + colour halo) and must be a
// `filter` — textShadow cannot reach an SVG. textGlow is the matching
// treatment for the placement text, where textShadow does work.
//
// NOTE: the two existing copies are deliberately NOT refactored onto this.
// They are working surfaces nobody asked me to touch, and consolidating them
// is its own change with its own regression surface.

import { Crown } from "lucide-react";
import { cn } from "@/lib/utils";

export const MEDAL_TONES = [
  {
    rank: "text-yellow-400",
    label: "1ST",
    crownGlow:
      "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(250,204,21,0.6))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(250,204,21,0.6)",
  },
  {
    rank: "text-zinc-200",
    label: "2ND",
    crownGlow:
      "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(228,228,231,0.5))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(228,228,231,0.5)",
  },
  {
    rank: "text-amber-500",
    label: "3RD",
    crownGlow:
      "drop-shadow(0 2px 2px rgba(0,0,0,0.85)) drop-shadow(0 0 10px rgba(217,119,6,0.55))",
    textGlow: "0 1px 4px rgba(0,0,0,0.9), 0 0 8px rgba(217,119,6,0.55)",
  },
] as const;

export function PodiumRank({
  rank,
  size = 16,
  className,
  /** Colour for the plain 4+ numeral. Literal hex by default: a -preview
   *  route never mounts TwoToneTheme, so an ink-* token would render a step
   *  lighter there than on the real page. */
  numeralClassName = "text-[#6f776f]",
}: {
  rank: number;
  size?: number;
  className?: string;
  numeralClassName?: string;
}) {
  const medal = rank >= 1 && rank <= 3 ? MEDAL_TONES[rank - 1] : null;

  if (!medal) {
    return (
      <span
        className={cn(
          "shrink-0 text-center text-[12.5px] font-bold tabular-nums",
          numeralClassName,
          className
        )}
      >
        {rank}.
      </span>
    );
  }

  return (
    <span
      className={cn("flex shrink-0 flex-col items-center", medal.rank, className)}
    >
      <Crown
        size={size}
        strokeWidth={2.25}
        aria-hidden
        style={{ transform: "rotate(-14deg)", filter: medal.crownGlow }}
      />
      <span
        className="mt-0.5 text-[9.5px] font-black italic leading-none tracking-[0.14em]"
        style={{ textShadow: medal.textGlow }}
      >
        {medal.label}
      </span>
    </span>
  );
}
