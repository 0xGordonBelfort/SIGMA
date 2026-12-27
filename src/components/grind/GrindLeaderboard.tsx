"use client";

// Grind leaderboard — the public ranking for one hashtag (spec §7).
//
// ⚠️ PRESENTATIONAL ONLY. It fetches nothing and knows nothing about demo
// mode: callers pass rows. The /preview route passes PREVIEW_GRIND_BOARD; the
// real surface will pass whatever GrindScore holds, which is NOTHING until
// credits are purchased (spec §1.0a). That split is the point — a leaderboard
// that invents participants would be claiming people earned allocation they did
// not.
//
// ⚠️ LITERAL HEX, NOT ink-* TOKENS. TwoToneTheme rewrites the ink scale with
// !important on every (app) route and is NEVER mounted on a -preview route,
// so ink-800 renders warm charcoal on the real page and cool zinc on the page
// used to review this design. Literal hex renders identically on both.

import { cn } from "@/lib/utils";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeIcon } from "@/components/org/BadgeIcon";
import { PodiumRank } from "@/components/ui/PodiumRank";
import { GRIND_WEIGHTS } from "@/lib/grind/scoring";
import type { GrindBoardRow, GrindClaimVM } from "@/lib/grind/types";
import { MAX_SNAPSHOT_LEAVES } from "@/lib/marketing/constants";
import { ClaimAffordance } from "@/components/marketing/EngagementLeaderboardPanel";
import { GrindXConnect, type GrindXCampaign } from "./GrindXConnect";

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
  participants,
  cut = 0,
  connectX = false,
  campaign,
  claim,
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
  participants?: number;
  /** Payable wallets past the snapshot's leaf cap (leaderboard.ts's `cut`;
   *  MAX_SNAPSHOT_LEAVES — 2,048, proof depth 11). Non-zero → the board says
   *  the next snapshot pays the top MAX_SNAPSHOT_LEAVES (§3.3 "Size": the
   *  transaction-size limit), never silently. The figure is read from the
   *  constant, never typed (review fix, 2026-10-17). */
  cut?: number;
  /** Render how to take part — the rule sentence and the Connect X control
   *  (§3.5a). Every REAL board sets it; the dev /preview leaves it off. */
  connectX?: boolean;
  /** The campaign the board ranks: its mode decides the rule (a Whitelist
   *  pays only the creator's approved wallets) and its mint is where Connect
   *  X reads the viewer's standing before it ever says "Counted" (review fix,
   *  2026-10-17). Real boards only. */
  campaign?: GrindXCampaign;
  /** The claim this board offers (lib/grind/preLaunch.ts fills it from the
   *  campaign): rendered only for a connected wallet with a leaf in the
   *  published snapshot — silence for everyone else (review fix,
   *  2026-10-17: the Pre-launch board had no claim at all). */
  claim?: GrindClaimVM;
}) {
  // A REAL board can carry fewer rows than people farming (the reader's row
  // cap, lib/grind/preLaunch.ts): then it says so, and a search that misses
  // says "not in the top N" rather than "not found" — the person may simply
  // be further down. Real boards only (connectX): the fixture's cohort size
  // was never a claim that its sample rows are the whole board.
  const shownOf =
    connectX && participants != null && participants > rows.length ? participants : null;

  /* Search exists because this board is meant to carry thousands (founder
     2026-10-16: "you'll need to search for your rank"). Matching on handle
     AND display name because people look for themselves by either, and rank
     is preserved from the FULL board — filtering must never renumber
     someone, or the search would answer a different question than the one
     asked ("where am I", not "where would I be among matches"). */
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^@+/, "");
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.handle.toLowerCase().includes(q) ||
        r.displayName.toLowerCase().includes(q)
    );
  }, [rows, query]);

  /* The readout reports ONE row — the top-scoring match — because "your
     rank" is singular. With no query, or none matching, it stays a prompt
     rather than inventing a number. */
  const found = query.trim() && visible.length > 0 ? visible[0] : null;

  return (
    /* h-full + flex column (founder 2026-10-16: "stretch the leaderboard
       container to fill the remaining vertical space"). The rows take the
       slack and scroll inside it; the header and the search stay pinned, so
       a board of four and a board of four thousand both end at the same
       line instead of leaving a gap under the short one. */
    <div className="flex h-full flex-col rounded-2xl border border-[#232723] bg-[#151815] p-4">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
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
        {totalPoints != null || participants != null ? (
          <span className="text-right">
            {/* GRINDING ABOVE POINTS (founder 2026-10-16) — the cohort is the
                context, the total is the payoff, so the eye lands on the
                figure last. */}
            {/* "farming", not "in airdrop" (2026-10-17): the count is every
                scored author, and one who has not connected X is farming but
                not yet payable — the rail's word (Part E's retitle). */}
            <span className="block text-[11.5px] font-semibold tabular-nums text-[#6f776f]">
              {(participants ?? 0).toLocaleString()} farming
            </span>
            {/* White, not green: green reads as a gain here, and this is a
                standing, not a move. */}
            <span className="mt-px block text-[17px] font-extrabold tabular-nums text-white">
              {(totalPoints ?? 0).toLocaleString()} pts
            </span>
          </span>
        ) : preview ? (
          <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-300 max-lg:hidden">
            Preview — sample data
          </span>
        ) : null}
      </div>

      {cut > 0 ? (
        <p className="mt-2 shrink-0 rounded-lg border border-amber-400/30 bg-amber-400/[0.07] px-2.5 py-1.5 text-[11px] leading-snug text-amber-200/90">
          {cut.toLocaleString()} more {cut === 1 ? "wallet has" : "wallets have"} earned
          points than one snapshot can carry — the next snapshot pays the top{" "}
          {MAX_SNAPSHOT_LEAVES.toLocaleString()} by points.
        </p>
      ) : null}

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
        <ol className="mt-3 min-h-0 flex-1 overflow-y-auto border-t border-[#232723] pt-2">
          {visible.map((r) => (
            <li
              // Rank, not handle: an author who has not connected X has no
              // handle here (lib/grind/preLaunch.ts), and ranks are unique.
              key={r.rank}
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
                  {r.handle ? `@${r.handle}` : "Not on Sigma yet — points banked"}
                </div>
              </div>

              <div className="text-[15px] font-extrabold tabular-nums text-[#e8ece8]">
                {r.score.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </div>
            </li>
          ))}
        </ol>
      )}

      {/* ⚠️ THE BREAKDOWN MOVED OUT (founder 2026-10-16). The legend and
          its explainer used to close this card; they are now behind the info
          button on the header's control eye line, which frees this space for
          the search below. A board that could carry thousands of participants
          needs a way to find your own rank far more than it needs a colour
          key pinned under four rows. */}

      {rows.length > 0 ? (
        /* SEARCH + YOUR-RANK READOUT, pinned to the bottom of the dock
           (founder 2026-10-16). Input on the left, the found rank on the
           right — the callout search's shape: you type, and the thing you
           were looking for answers back in place rather than making you
           re-scan the list for it.

           The rank shown is the row's rank on the FULL board, never its
           position among matches. Renumbering would answer a different
           question than the one being asked: "where am I", not "where
           would I be among people whose handle contains 'ju'". */
        <div className="mt-3 shrink-0 border-t border-[#232723] pt-2.5">
          <div className="flex items-center gap-2">
            <label className="relative block min-w-0 flex-1">
              <Search
                size={13}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#6f776f]"
                aria-hidden
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search airdrop by handle"
                aria-label="Search this airdrop leaderboard by handle"
                /* h-10, and FLAT: the field used to be #0e100e inside a
                   #151815 card — a darker well that read as a second surface
                   stacked on the first. Same warm charcoal as the card now,
                   with the border doing the separating, which is the
                   treatment the rest of this app uses. */
                className="h-10 w-full rounded-xl border border-[#232723] bg-[#151815] pl-8 pr-2.5 text-[12.5px] text-[#e8ece8] placeholder:text-[#5b635b] focus:border-green-400/50 focus:outline-none"
              />
            </label>
            <span
              aria-live="polite"
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[#232723] bg-[#151815] px-3 text-[12.5px] font-bold tabular-nums"
            >
              {found ? (
                <>
                  <span className="text-[#6f776f]">Rank</span>
                  <span className="text-white">#{found.rank}</span>
                  <span className="text-green-300">
                    {found.score.toLocaleString(undefined, {
                      maximumFractionDigits: 0,
                    })}
                  </span>
                </>
              ) : (
                <span className="text-[#5b635b]">
                  {query
                    ? shownOf != null
                      ? `Not in the top ${rows.length.toLocaleString()}`
                      : "Not found"
                    : "Your rank"}
                </span>
              )}
            </span>
          </div>
          {shownOf != null ? (
            <p className="mt-1.5 text-[10.5px] text-[#5b635b]">
              Top {rows.length.toLocaleString()} of {shownOf.toLocaleString()} shown.
            </p>
          ) : null}
        </div>
      ) : null}

      {/* THE CLAIM (review fix, 2026-10-17) — for a recipient only: the
          control renders nothing until the connected wallet has a leaf in
          the published snapshot, so the frame never shows around nothing.
          Outside every gate, like the board itself. */}
      {connectX && claim ? (
        <ClaimAffordance
          ticker={claim.ticker}
          label={claim.label}
          curated={false}
          mint={claim.mint}
          founder={null}
          leafOnly
          frame={(node) => (
            <div className="mt-3 shrink-0 border-t border-[#232723] pt-2.5">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6f776f]">
                Your airdrop
              </div>
              {node}
            </div>
          )}
          // "Published, not recorded yet" is founder-curated only and this
          // board lists Open / Whitelist campaigns (§3.5a), so it should not
          // arise here; if it does, it is said under a heading that claims
          // no airdrop for the viewer (integration, 2026-10-17).
          notRecordedFrame={(node) => (
            <div className="mt-3 shrink-0 border-t border-[#232723] pt-2.5">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#6f776f]">
                Pre-launch allocation
              </div>
              {node}
            </div>
          )}
        />
      ) : null}

      {/* HOW TO TAKE PART (§3.5a) — pinned under the board, outside every
          gate: the room's gate guards its chat and its join, never this. */}
      {connectX ? (
        <div className="mt-3 shrink-0 border-t border-[#232723] pt-2.5">
          <GrindXConnect variant="board" campaign={campaign} />
        </div>
      ) : null}
    </div>
  );
}
