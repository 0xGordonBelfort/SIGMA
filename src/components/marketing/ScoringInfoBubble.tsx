"use client";

// ScoringInfoBubble — the ⓘ beside the engagement board's title — and
// PaperHandsInfoBubble, the ⓘ beside the sell panel's tax line. One tooltip
// recipe, two bodies.
//
// DiamondVault's hover/focus tooltip recipe (group + role="tooltip" +
// aria-describedby), because a leaderboard whose scoring rules live on
// another page is a leaderboard people argue with, and a tax line with no
// rule beside it is a tax people dispute. Every number here is read from
// constants.ts so neither bubble can drift from the scorer or the hook.
//
// The trigger is a real <button>, not a labelled <span>: aria-label is
// prohibited on the generic role, so a span announces as nothing. The bubble
// is the button's SIBLING (a <ul> inside a <button> is invalid and some AT
// flattens it), shown by group-focus-within now that the button, not the
// wrapper, holds focus. Escape hides it without moving focus (WCAG 1.4.13);
// leaving and re-entering shows it again.

import { useId, useState } from "react";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  BPS_DENOMINATOR,
  DEFAULT_WALLET_CAP_BPS,
  PAPERHANDS_FREE_BPS,
  PAPERHANDS_TAX_BPS,
  TAX_PERIOD_SECS,
  THRESHOLD_WALLETS_PER_PERCENT,
  X_TIER_WEIGHTS,
} from "@/lib/marketing/constants";

const CAP_PCT = (DEFAULT_WALLET_CAP_BPS / BPS_DENOMINATOR) * 100;
const FREE_PCT = (PAPERHANDS_FREE_BPS / BPS_DENOMINATOR) * 100;
const TAX_PCT = (PAPERHANDS_TAX_BPS / BPS_DENOMINATOR) * 100;
const TAX_DAYS = TAX_PERIOD_SECS / 86_400;

/** The paper-hands rule, spec §7.5, shared by both bubbles so the board and
 *  the sell panel cannot describe the same rule two ways. The second sentence
 *  is the corollary the founder settled on 2026-10-02 (§11.2): the period is
 *  launch-relative, not claim-relative, so a late claim is simply never
 *  measured — said here rather than left for a claimant to infer. */
export const PAPER_HANDS_RULE = `For ${TAX_DAYS} days after launch, moving more than ${FREE_PCT}% of your claim out of your wallet in a day is taxed ${TAX_PCT}% on the excess, paid to the founder. Claims made after day ${TAX_DAYS} are never taxed.`;

/** The founder's standing (§11.3), in one sentence for both bubbles: the
 *  board is where a founder looks for a claim button it will not find, and
 *  the sell panel is where a claimant wonders where the tax went. */
const FOUNDER_RULE =
  "The launch creator can't claim from its own campaign vault; its share returns to it when the campaign closes.";

type Align = "left" | "right";

function InfoBubble({
  label,
  heading,
  align,
  className,
  children,
}: {
  /** The trigger's accessible name. */
  label: string;
  heading: string;
  align: Align;
  className?: string;
  children: React.ReactNode;
}) {
  const id = useId();
  const [dismissed, setDismissed] = useState(false);
  return (
    <span
      className={cn("group relative inline-flex items-center", className)}
      onMouseEnter={() => setDismissed(false)}
      onMouseLeave={() => setDismissed(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // Ours to handle: an enclosing dialog must not also close.
            e.stopPropagation();
            setDismissed(true);
          }
        }}
        onBlur={() => setDismissed(false)}
        className="inline-flex cursor-help items-center rounded text-ink-500 outline-none transition hover:text-ink-300 focus-visible:text-ink-300"
      >
        <Info size={13} aria-hidden />
      </button>
      {/* pointer-events-none stays: the align="left" bubble hangs over the
          leaderboard rows and an opacity-0 box with pointer events would
          swallow their clicks. */}
      <div
        id={id}
        role="tooltip"
        className={cn(
          "pointer-events-none absolute top-full z-50 mt-2 w-64 rounded-lg border border-ink-600 bg-ink-900 px-3 py-2.5 text-left text-[11px] font-medium normal-case leading-snug tracking-normal text-ink-200 opacity-0 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.8)] transition-opacity duration-150",
          !dismissed && "group-hover:opacity-100 group-focus-within:opacity-100",
          align === "right" ? "left-0" : "right-0"
        )}
      >
        <span className="block font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-400">
          {heading}
        </span>
        {children}
      </div>
    </span>
  );
}

export function ScoringInfoBubble({
  align = "right",
  className,
}: {
  /** Which way the bubble EXTENDS from the ⓘ. "left" (the bubble's right
   *  edge sits under the icon) for an icon near a rail's right edge; "right"
   *  when the icon is at the left of a wide header with room beside it. */
  align?: Align;
  className?: string;
}) {
  return (
    <InfoBubble label="How engagement is scored and paid" heading="How X engagement is scored" align={align} className={className}>
      <ul className="mt-1.5 space-y-1">
        <li>
          Per post: quotes ×{X_TIER_WEIGHTS.quote}, replies ×{X_TIER_WEIGHTS.reply},
          reposts ×{X_TIER_WEIGHTS.repost}, likes ×{X_TIER_WEIGHTS.like}.
        </li>
        <li>A post naming several registered tickers splits its points evenly between them.</li>
        <li>
          Tickers match as whole words only — <span className="font-mono">$CAT</span> or{" "}
          <span className="font-mono">CAT</span>, never <span className="font-mono">category</span>.
        </li>
        <li>Only your standalone posts and quote posts count; pure reposts and replies do not.</li>
        {/* "From", not "at": the poll STARTS at 7 PM and reads linked
            accounts in hourly batches through 11 PM, recomputing scores
            after each one (§11.5). On a big day the board moves at 8, 9,
            10 and 11 PM too, so "once a day at 7 PM" was false. */}
        <li>
          Scores refresh daily from 7 PM Eastern — a day with many linked accounts is read in
          hourly batches and finishes by 11 PM.
        </li>
      </ul>
      <span className="mt-2 block font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-400">
        How the campaign vault is shared
      </span>
      <ul className="mt-1.5 space-y-1">
        <li>
          Your share = your points ÷ all points × the campaign vault, capped at {CAP_PCT}% per wallet.
        </li>
        {/* O11 (docs/fee-split-pivot-2026-10-11.md §6): the threshold scales
            with the allocation, and BOTH paths burn — an unmet threshold burns
            the whole allocation at the deadline; a met one burns whatever goes
            unclaimed once claims close. Nothing returns to the founder, ever. */}
        <li>
          Claims open once the wallet threshold is met — {THRESHOLD_WALLETS_PER_PERCENT} wallets per
          percent of supply allocated. If it isn&apos;t met by the deadline, the allocation burns
          instantly; whatever goes unclaimed after claims close burns too. Nothing returns to the
          founder.
        </li>
        <li>{FOUNDER_RULE}</li>
        <li>{PAPER_HANDS_RULE}</li>
      </ul>
    </InfoBubble>
  );
}

/** The ⓘ beside the sell panel's tax line: the rule, and the arithmetic the
 *  quoted figure came from, so the number is explicable at the point of sale. */
export function PaperHandsInfoBubble({ align = "left", className }: { align?: Align; className?: string }) {
  return (
    <InfoBubble label="About the paper-hands tax" heading="Paper-hands tax" align={align} className={className}>
      <ul className="mt-1.5 space-y-1">
        <li>{PAPER_HANDS_RULE}</li>
        {/* The hook has no notion of where a token came from: it measures
            every outflow from a wallet that has claimed. Only BUYING is
            never measured (an inflow). Saying bought tokens were "never
            counted" told the tiny-claim, big-buy seller the opposite of
            what the chain charges. */}
        <li>
          The free {FREE_PCT}% is {FREE_PCT}% of what you claimed from the campaign vault, per
          rolling 24 hours, and it covers everything that leaves your wallet — including tokens you
          bought on the curve or the AMM. Buying never counts against it; selling or transferring
          always does.
        </li>
        <li>
          The tax is taken from your balance and sent to the founder in the same transaction as your
          sell, so the sell goes through.
        </li>
        <li>
          The tax period is the first {TAX_DAYS} days after launch for everyone: a wallet that claims
          after day {TAX_DAYS} is never measured, and one that claims late is measured only until day{" "}
          {TAX_DAYS}.
        </li>
        <li>{FOUNDER_RULE}</li>
      </ul>
    </InfoBubble>
  );
}
