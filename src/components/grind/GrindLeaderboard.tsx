"use client";

// Grind leaderboard — the public ranking for one hashtag (spec §7).
//
// ⚠️ PRESENTATIONAL ONLY. It fetches nothing and knows nothing about demo
// mode: callers pass rows. The /preview route passes PREVIEW_GRIND_BOARD; the
// real surface will pass whatever GrindScore holds, which is NOTHING until
// credits are purchased (spec §1.0a). That split is the point — a leaderboard
// that invents grinders would be claiming people earned allocation they did
// not.
//
// ⚠️ LITERAL HEX, NOT ink-* TOKENS. TwoToneTheme rewrites the ink scale with
// !important on every (app) route and is NEVER mounted on a -preview route,
// so ink-800 renders warm charcoal on the real page and cool zinc on the page
// used to review this design. Literal hex renders identically on both.

import { cn } from "@/lib/utils";
import { Info } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeIcon } from "@/components/org/BadgeIcon";
import { PodiumRank } from "@/components/ui/PodiumRank";
import { GRIND_WEIGHTS } from "@/lib/grind/scoring";
import type { GrindBoardRow } from "@/lib/grind/types";

/** Tier colours. Replies read green because they are the signal the whole
 *  weighting exists to privilege (spec §2) — if a row is mostly green, the
 *  model is working; mostly amber and it is being gamed with reach.
 *
 *  ⚠️ POSTS MUST BE CLEARLY VISIBLE, not a dark neutral. The four segments sum
 *  to 100% of the score, so any segment that blends into the track reads as
 *  EMPTY BAR rather than as itself — and the post base is 39-64% of a typical
 *  row, which made the first palette say "mostly comments and views" about a
 *  score that was mostly post base. A chart that misreports the term under
 *  discussion is worse than no chart. */
const TIERS = [
  { key: "post", label: "Posts", colour: "#8a9a8a", weight: GRIND_WEIGHTS.post },
  { key: "replies", label: "Comments", colour: "#4ade80", weight: GRIND_WEIGHTS.reply },
  { key: "views", label: "Views", colour: "#fbbf24", weight: GRIND_WEIGHTS.view },
  { key: "likes", label: "Likes", colour: "#4b534b", weight: GRIND_WEIGHTS.like },
] as const;

export function GrindLeaderboard({
  tag,
  rows,
  preview = false,
  totalPoints,
  grinders,
}: {
  tag: string;
  rows: GrindBoardRow[];
  /** Marks the board as sample data. Never set this on a real surface.
   *
   *  ⚠️ The dock no longer passes this: the founder replaced that chip with
   *  the live totals below (2026-10-16), so a board rendered there carries
   *  no sample marker. The /preview route still sets it. */
  preview?: boolean;
  /** Combined points across everyone grinding this hashtag, and the size of
   *  that cohort. Shown where the preview chip used to sit. */
  totalPoints?: number;
  grinders?: number;
}) {
  const top = rows[0]?.score ?? 0;

  return (
    <div className="rounded-2xl border border-[#232723] bg-[#151815] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#6f776f]">
            Airdrop leaderboard
          </div>
          <div className="mt-0.5 text-[18px] font-extrabold text-[#e8ece8]">
            #{tag}
          </div>
        </div>
        {/* The totals took the chip's seat (founder 2026-10-16). Right-
            aligned on the title's eye line, which is where the eye already
            goes for a figure. */}
        {totalPoints != null || grinders != null ? (
          <span className="text-right">
            {/* GRINDING ABOVE POINTS (founder 2026-10-16) — the cohort is the
                context, the total is the payoff, so the eye lands on the
                figure last. */}
            <span className="block text-[11.5px] font-semibold tabular-nums text-[#6f776f]">
              {(grinders ?? 0).toLocaleString()} grinding
            </span>
            {/* White, not green: green reads as a gain here, and this is a
                standing, not a move. */}
            <span className="mt-px block text-[17px] font-extrabold tabular-nums text-white">
              {(totalPoints ?? 0).toLocaleString()} pts
            </span>
          </span>
        ) : preview ? (
          <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300">
            Preview — sample data
          </span>
        ) : null}
      </div>

      {rows.length === 0 ? (
        <p className="mt-3 border-t border-[#232723] pt-3 text-[12px] text-[#6f776f]">
          No grind activity yet. Posts tagging #{tag} on X are counted every 24
          hours.
        </p>
      ) : (
        /* THE ROW IS IDENTITY, RANK, SCORE (founder 2026-10-15). The per-row
           tier-distribution bar that used to live here is gone — it belonged
           to the argument about how the weights distribute, not to the job of
           reading a ranking. That argument now lives entirely in the legend
           below, where the per-unit weights are stated once instead of being
           re-drawn on every row. */
        <ol className="mt-3 grid gap-0.5 border-t border-[#232723] pt-2">
          {rows.map((r) => (
            <li
              key={r.handle}
              className="grid grid-cols-[2.5rem_auto_1fr_auto] items-center gap-2.5 rounded-xl px-1 py-1.5 hover:bg-[#1b1f1b]"
            >
              <PodiumRank rank={r.rank} />
              <Avatar src={r.avatarUrl} alt={r.displayName} size={34} />

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-bold text-[#e8ece8]">
                    {r.displayName}
                  </span>
                  {r.badges.map((b, i) => (
                    <BadgeIcon key={i} badge={b} size={12} />
                  ))}
                  {!r.linked ? (
                    // §7: a real grinder with no Sigma account. The single
                    // best conversion surface the mechanic has — their score
                    // is already banked and waiting for them.
                    <span className="shrink-0 rounded-full border border-[#2f8f4f]/50 px-1.5 py-px text-[8.5px] font-bold uppercase tracking-wider text-[#4ade80]">
                      Unclaimed
                    </span>
                  ) : null}
                </div>
                {/* ⚠️ NO ÷N HERE, DELIBERATELY (founder 2026-10-15). The
                    even split is real and still applied in scoring — but this
                    board is scoped to ONE token's grind, so annotating a
                    handle with the divisor reads as a penalty levelled at
                    that person rather than as context about a post they made
                    elsewhere. The mechanic belongs in the fine print on the
                    community cue card, not stamped on a row. */}
                <div className="truncate text-[11px] text-[#6f776f]">
                  @{r.handle}
                </div>
              </div>

              <div className="text-[15px] font-extrabold tabular-nums text-[#e8ece8]">
                {r.score.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </div>
            </li>
          ))}
        </ol>
      )}

      {rows.length > 0 ? (
        <div className="mt-3 border-t border-[#232723] pt-2.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {TIERS.map((t) => (
              <span
                key={t.key}
                className="inline-flex items-center gap-1.5 text-[10.5px] text-[#6f776f]"
              >
                <span
                  className="h-2 w-2 rounded-[2px]"
                  style={{ background: t.colour }}
                />
                {t.label}
                <span className="tabular-nums text-[#4b534b]">×{t.weight}</span>
              </span>
            ))}
          </div>
          {/* ⚠️ THE EXPLAINER IS A HOVER BUBBLE NOW (founder 2026-10-16:
              "the posts-and-comments breakdown at the bottom is getting
              clipped"). Four lines of prose at the very bottom of a
              fixed-height dock frame is the one block guaranteed to fall off
              the end; the legend above it is the part that has to stay
              visible, since it is what the tier colours mean.

              A <details>, not a CSS-only tooltip: it opens on click as well
              as hover, so touch and keyboard reach it too — the same reason
              GrindPeek is not pure group-hover. */}
          <details className="group/why mt-1.5">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[10.5px] font-bold text-[#6f776f] transition-colors hover:text-[#c7cec7] [&::-webkit-details-marker]:hidden">
              <Info size={11} strokeWidth={2.5} />
              How points are counted
            </summary>
            <p className="mt-1.5 rounded-xl border border-[#232723] bg-[#0e100e] p-2.5 text-[11px] leading-snug text-[#8d968d]">
              Per-unit weights, with the volume tiers log-compressed — ten
              times the views earns a little more, not ten times more. A post
              tagging more than one project splits its points evenly.
              Refreshed every 24 hours.
            </p>
          </details>
        </div>
      ) : null}
    </div>
  );
}
