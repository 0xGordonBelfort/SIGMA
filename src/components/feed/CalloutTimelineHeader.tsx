"use client";

// CalloutTimelineHeader — the line ABOVE a token bubble on the timeline.
//
// It replaces the generic post byline ("Caller 1  @caller_1 · 1d") on a
// timeline Q-card whose author genuinely CALLED that token, with the founder's
// layout:
//
//   @handle        CALLED AT $1.2M     NOW $3.8M     ▲ 3.2× +220.0%
//   └ green, hover bubble             └──────── the three market-cap figures ┘
//
// ONE line: handle left, the three figures right.
//
// ── WHERE EVERY NUMBER COMES FROM ────────────────────────────────────────────
// Nothing here is seeded, hashed or invented. There is no DEMO_MODE branch in
// this file at all, because there is no fixture path in it.
//
//   @handle       Callout.user.username, via GET /api/callouts/by-mint.
//   CALLED AT     Callout.calledAtMarketCapUsd — the schema's own "Market cap
//                 (USD) at call time — the 1× baseline for the multiple",
//                 captured by POST /api/callouts. The route already null-maps
//                 a 0 baseline (`calledAt > 0 ? calledAt : null`), so a legacy
//                 / market-cap-less call arrives here as null, never as 0.
//   NOW           launchToTokenCueVM(launch).marketCapUsd — the EXACT value the
//                 cue card directly below this header prints as its own MC.
//                 Deliberately the adapter call and not `launch.marketCapUsd`:
//                 the adapter owns the `> 0 ? value : null` rule, so the header
//                 and the bubble can never disagree, and there is no second
//                 "current market cap" source in the app.
//   MULTIPLE      NOW ÷ CALLED AT, derived here — the same expression
//                 CalloutsList and /api/callouts/by-mint both use.
//
// ── THE UNMEASURABLE CASES (no Infinity×, no NaN%) ───────────────────────────
// calledAtMarketCapUsd is `Float @default(0)`, so "no baseline" is a REAL and
// common row state — every call recorded against a mint with no indexed
// TokenLaunch lands at 0. A 0 baseline does not mean an infinite multiple, it
// means the multiple is UNKNOWN. Same for a missing live cap (oracle down /
// unindexed mint): unknown, not 1×.
//
// So the multiple is computed only when BOTH figures are finite and > 0.
// Otherwise the figure renders as the repo's own null glyph — "—", exactly
// what formatUsdCompact(null) returns — with a title saying which side is
// missing. Nothing is inferred, nothing is filled in, and the arithmetic that
// would produce Infinity / NaN is never reached.
//
// ── DIRECTION ────────────────────────────────────────────────────────────────
// A down move must READ as down, not as a small multiple. Below 1× the chip
// turns rose, carries a DOWN arrow, and shows a NEGATIVE percentage
// (0.42× → -58.0%), so the sign and the colour both say "down" even if the
// reader skims past the "0." in the multiple. Exactly 1× is neutral ink with
// no arrow.
//
// ── REUSE ────────────────────────────────────────────────────────────────────
//   • CreatorProfileHoverBubble — the ONE creator hover bubble (public props
//     only: creator / diamonds / className / children). Not forked, not
//     re-implemented; `diamonds` is deliberately NOT passed, see below.
//   • useTv2Callouts — the ONE client read of /api/callouts/by-mint (the same
//     hook the trade view's Callouts table and the chart bubbles use). Its
//     fetch layer coalesces in-flight requests per URL and caches for 15s, so
//     several Q-cards on one mint cost one request.
//   • formatUsdCompact (the cue cards' market-cap formatter), formatPct
//     (the repo's signed-percent formatter), BadgeRow, cn.

import Link from "next/link";
import { useMemo } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

import { cn } from "@/lib/utils";
import { formatUsdCompact } from "@/lib/communities/format";
import { formatPct } from "@/lib/portfolio/format";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import { CreatorProfileHoverBubble } from "@/components/cuecards/CreatorProfileHoverBubble";
import { launchToTokenCueVM } from "@/components/cuecards/adapters";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { useTv2Callouts } from "@/components/launchpad/tradeViewV2/useTv2Tables";
import type { FakeSigmaLaunch } from "@/components/launchpad/fakeLaunches";

/** A real Callout row, narrowed to what this header renders. */
export interface TimelineCallout {
  /** Callout.user.username — the caller. */
  handle: string;
  avatarUrl: string | null;
  /** Callout.calledAtMarketCapUsd, already null-mapped when it was 0. */
  calledAtMarketCapUsd: number | null;
  /** Callout.createdAt (ISO). */
  calledAtIso: string;
  /** Pre-formatted "3h ago" label from the shared hook. */
  ageLabel: string;
}

/** Same shape the by-mint route enforces. Checked client-side so a fixture /
 *  non-base58 mint never fires a request the route will answer with a 400. */
const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * The post author's OWN call on this mint, or null.
 *
 * There is no Post→Callout foreign key in the schema (and the database is
 * frozen), so the two are joined here on the only columns that exist:
 * the subject mint and the caller's username. That join is deliberately
 * STRICT — if the author of this post has no Callout row on this mint, the
 * header does not render and the normal byline stays. Showing somebody
 * ELSE'S call under this author's name would be a fabrication, and inventing
 * a baseline for a post that was never a call would be worse.
 *
 * When an author has called the same mint more than once, the row NEAREST IN
 * TIME to the post is chosen: that is the call the post is about. (Picking
 * "most recent" would re-baseline an old post onto a newer call.)
 *
 * @param mint     Subject mint, or null when this post is not a token Q-card.
 * @param username Post author's handle.
 * @param nearIso  Post timestamp — the tie-breaker described above.
 */
export function useTimelineCallout({
  mint,
  username,
  nearIso,
}: {
  mint: string | null;
  username: string;
  nearIso: string;
}): TimelineCallout | null {
  const canRead = !!mint && MINT_RE.test(mint) && !!username;
  // "" = the hook's documented "don't fetch" input.
  const { rows } = useTv2Callouts(canRead ? (mint as string) : "");

  return useMemo(() => {
    if (!canRead || rows.length === 0) return null;
    const wanted = username.trim().toLowerCase();
    const mine = rows.filter((r) => r.handle.trim().toLowerCase() === wanted);
    if (mine.length === 0) return null;
    const anchor = new Date(nearIso).getTime();
    const best = Number.isFinite(anchor)
      ? mine.reduce((a, b) =>
          Math.abs(new Date(a.calledAtIso).getTime() - anchor) <=
          Math.abs(new Date(b.calledAtIso).getTime() - anchor)
            ? a
            : b
        )
      : mine[0]; // rows are newest-first
    return {
      handle: best.handle,
      avatarUrl: best.avatarUrl,
      calledAtMarketCapUsd: best.calledAtMcUsd,
      calledAtIso: best.calledAtIso,
      ageLabel: best.time,
    };
  }, [canRead, rows, username, nearIso]);
}

/**
 * Multiple → display string. Follows CalloutsList's precedent (0 decimals at
 * 10×+, 1 decimal above 1×) and extends it DOWNWARD, which that list never had
 * to do: at 2 decimals a 0.42× reads correctly instead of collapsing to
 * "0.4×", and anything under 0.01× shows "<0.01×" rather than a "0.00×" that
 * looks like a formatting bug.
 */
function formatMultiple(m: number): string {
  if (m >= 10) return `${m.toFixed(0)}×`;
  if (m >= 1) return `${m.toFixed(1)}×`;
  if (m < 0.01) return "<0.01×";
  return `${m.toFixed(2)}×`;
}

/** One labelled market-cap figure. Label is inline (this is a single line). */
function Figure({
  label,
  value,
  title,
}: {
  label: string;
  value: string;
  title?: string;
}) {
  return (
    <span className="inline-flex shrink-0 items-baseline gap-1" title={title}>
      <span className="text-[9px] font-bold uppercase tracking-[0.08em] text-ink-500">
        {label}
      </span>
      <span className="text-[12px] font-extrabold tabular-nums text-white">
        {value}
      </span>
    </span>
  );
}

export function CalloutTimelineHeader({
  launch,
  callout,
  badges,
  className,
}: {
  /** The token the call is on — the SAME object the bubble below renders. */
  launch: FakeSigmaLaunch;
  callout: TimelineCallout;
  /** Post author's affiliation badges (data-driven via BadgeRow). */
  badges?: UserBadge[];
  className?: string;
}) {
  // The bubble's own market cap, from the one adapter that owns that rule.
  // The adapter takes the viewer's demo switch (the bubble below renders with
  // the same value); marketCapUsd itself never depends on it.
  const demo = useDemoMode();
  const currentMarketCapUsd = useMemo(
    () => launchToTokenCueVM(launch, demo).marketCapUsd,
    [launch, demo]
  );

  const calledAt = callout.calledAtMarketCapUsd;
  const baselineOk =
    calledAt != null && Number.isFinite(calledAt) && calledAt > 0;
  const currentOk =
    currentMarketCapUsd != null &&
    Number.isFinite(currentMarketCapUsd) &&
    currentMarketCapUsd > 0;

  // The ONLY place the division happens — both operands proven finite and > 0,
  // so Infinity and NaN are unreachable rather than formatted away.
  const multiple = baselineOk && currentOk ? currentMarketCapUsd / calledAt : null;
  const pct = multiple != null ? (multiple - 1) * 100 : null;

  const dir: "up" | "down" | "flat" | "unknown" =
    multiple == null ? "unknown" : multiple > 1 ? "up" : multiple < 1 ? "down" : "flat";

  const chipTone =
    dir === "up"
      ? "border-green-500/40 bg-green-500/10 text-green-300"
      : dir === "down"
        ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
        : "border-ink-600 bg-white/5 text-ink-300";

  // Why the multiple is missing — stated, never papered over.
  const chipTitle =
    multiple != null
      ? `Called at ${formatUsdCompact(calledAt)} MC, now ${formatUsdCompact(
          currentMarketCapUsd
        )} MC`
      : !baselineOk
        ? "No market cap was recorded when this call was made, so the multiple can't be measured."
        : "No live market cap for this token right now, so the multiple can't be measured.";

  const creator = {
    handle: callout.handle,
    avatarUrl: callout.avatarUrl,
    // A Callout row always belongs to a real User — @handle routes to a real
    // /profile page.
    isReal: true,
    badges,
  };

  return (
    // ONE line by design. `flex-wrap` is the NARROW-WIDTH ESCAPE HATCH, not a
    // second layout: MEASURED at a 390px viewport the feed column is 302px
    // wide while the handle + three figures need ~360px, and with everything
    // nowrap the shrinkable item (the handle) was squeezed to a MEASURED 0px —
    // the caller's name, the one thing the founder put on the left, silently
    // disappeared. Wrapping instead drops the figure group onto its own line
    // (still right-aligned, still in order) and keeps every value legible.
    // Above ~520px of column the whole row fits and never wraps, so every
    // desktop surface — the only place this app targets today — is the single
    // line as specced (MEASURED 26px tall at 1512px).
    <div
      data-testid="callout-timeline-header"
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm",
        className
      )}
    >
      {/* THE CALLER — green, and the hover bubble is the SHARED
          CreatorProfileHoverBubble (public props only). `diamonds` is NOT
          passed: the bubble prints it as the creator's Diamond Points, and the
          only diamond figure in reach here is this callout's own reward — a
          different quantity. Passing it would mislabel a number. */}
      <CreatorProfileHoverBubble
        creator={creator}
        // max-w + shrink-0: the handle keeps its own width up to 60% of the
        // row and truncates INSIDE that box. Without shrink-0 it is the only
        // shrinkable item in the row and collapses to nothing (see above).
        className="inline-flex min-w-0 max-w-[60%] shrink-0 items-center"
      >
        {/* A real <a>, so the handle opens the real profile. NOT a button, and
            nothing interactive is nested inside it — the enclosing byline row
            sits OUTSIDE the Q-card's role="link" wrapper, so this anchor is
            the only link in its subtree. */}
        <Link
          href={`/profile/${callout.handle}`}
          className="min-w-0 truncate font-bold text-green-400 transition-colors hover:text-green-300 hover:underline"
        >
          @{callout.handle}
        </Link>
      </CreatorProfileHoverBubble>

      {badges && badges.length > 0 && <BadgeRow badges={badges} size={14} />}

      {/* THE THREE FIGURES — pinned right (ml-auto), in the founder's order.
          Shrinkable + wrapping for the same measured reason as the row above:
          the group's own max-content width is 330px, wider than the 302px feed
          column at a 390px viewport, so pinning it (shrink-0, nowrap) made it
          hang 28px outside the card. The three figures each stay shrink-0, so
          they never squash — they re-flow. */}
      <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
        <Figure
          label="Called at"
          value={formatUsdCompact(calledAt)}
          title={
            baselineOk
              ? `Market cap when @${callout.handle} called it — ${callout.ageLabel}`
              : `@${callout.handle} called this ${callout.ageLabel}; no market cap was recorded at call time.`
          }
        />
        <Figure
          label="Now"
          value={formatUsdCompact(currentMarketCapUsd)}
          title="Live market cap — the same figure this token's card shows."
        />
        <span
          title={chipTitle}
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[12px] font-extrabold tabular-nums",
            chipTone
          )}
        >
          {dir === "up" && <ArrowUp size={11} strokeWidth={3} aria-hidden />}
          {dir === "down" && <ArrowDown size={11} strokeWidth={3} aria-hidden />}
          {multiple != null && pct != null ? (
            <>
              {formatMultiple(multiple)}
              <span className="font-bold opacity-90">{formatPct(pct)}</span>
            </>
          ) : (
            "—"
          )}
        </span>
      </span>
    </div>
  );
}
