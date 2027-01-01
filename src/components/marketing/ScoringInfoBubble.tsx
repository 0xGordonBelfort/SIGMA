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

import { useId, useRef, useState } from "react";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  BPS_DENOMINATOR,
  DEFAULT_WALLET_CAP_BPS,
  GRIND_PULL_UTC_HOUR,
  MAX_POSTS_A_DAY,
  MIN_ACCOUNT_AGE_DAYS,
  MIN_ACCOUNT_FOLLOWERS,
  PAPERHANDS_FREE_BPS,
  PAPERHANDS_TAX_BPS,
  TAX_PERIOD_SECS,
  THRESHOLD_WALLETS_PER_PERCENT,
} from "@/lib/marketing/constants";

const CAP_PCT = (DEFAULT_WALLET_CAP_BPS / BPS_DENOMINATOR) * 100;
const FREE_PCT = (PAPERHANDS_FREE_BPS / BPS_DENOMINATOR) * 100;
const TAX_PCT = (PAPERHANDS_TAX_BPS / BPS_DENOMINATOR) * 100;
const TAX_DAYS = TAX_PERIOD_SECS / 86_400;

/** The paper-hands rule, spec §7.5, shared by both bubbles so the board and
 *  the sell panel cannot describe the same rule two ways.
 *
 *  2026-10-17: rewritten to what the chain does since the fee-split pivot.
 *  The period runs from EACH WALLET'S FIRST CLAIM (PaperHandsRow
 *  .first_claim_at, O11), not from launch — the old "claims made after day 7
 *  are never taxed" was the retired launch-relative rule. And the tax is not
 *  "paid to the founder": pay_paper_hands_tax divides it by the launch's own
 *  fee split (O5) — the team share to the team wallet, the dev share paid
 *  back to the creator (the founder's P7 wording), the holders' share
 *  burned. */
export const PAPER_HANDS_RULE = `For ${TAX_DAYS} days from your wallet's first claim, moving more than ${FREE_PCT}% of what you claimed out of your wallet in any 24 hours is taxed ${TAX_PCT}% on the excess. The tax is split by the launch's fee split: the team's share to the team wallet, the dev's share paid back to the creator, and the holders' share burned.`;

/** The founder's standing (§11.3), in one sentence for both bubbles: the
 *  board is where a founder looks for a claim button it will not find, and
 *  the sell panel is where a claimant wonders where the tax went.
 *
 *  2026-10-17: this used to say the creator got the unclaimed share back when
 *  the campaign closed — false since the fee-split pivot (§6 O11): both settle
 *  paths BURN what is unclaimed, as the bullet beside it already said. */
const FOUNDER_RULE =
  "The launch creator can't claim from its own campaign vault; whatever goes unclaimed burns when the campaign closes.";

type Align = "left" | "right";

function InfoBubble({
  label,
  heading,
  align,
  className,
  wrapperClassName,
  cardClassName,
  interactive = false,
  children,
}: {
  /** The trigger's accessible name. */
  label: string;
  heading: string;
  align: Align;
  className?: string;
  /** Extra classes for the bubble's positioned wrapper (its width) and for
   *  its visible card (a height cap and scroll), for a host whose box clips
   *  it — see ScoringInfoBubble's `fit`. */
  wrapperClassName?: string;
  cardClassName?: string;
  /** The bubble can be scrolled (its host caps its height): while SHOWN it
   *  takes the pointer (the gap under the ⓘ included, so the pointer can
   *  travel into it), and its card is focusable so the keyboard can reach
   *  and scroll it. Dismissed (Escape) or hidden, it takes nothing. */
  interactive?: boolean;
  children: React.ReactNode;
}) {
  const id = useId();
  const [dismissed, setDismissed] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  return (
    <span
      className={cn("group relative inline-flex items-center", className)}
      onMouseEnter={() => setDismissed(false)}
      onMouseLeave={() => setDismissed(false)}
    >
      <button
        ref={buttonRef}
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
      {/* The bubble is two boxes: a transparent WRAPPER that owns the
          position, the fade and the pointer, with the 8px gap under the ⓘ as
          its top padding (it was a margin, which belongs to no box — a
          pointer crossing it left the hover group, so an `interactive`
          bubble faded before it could be scrolled); and the visible CARD
          inside it, which may scroll.

          pointer-events-none stays at rest: the bubble hangs over the
          leaderboard rows and an opacity-0 box with pointer events would
          swallow their clicks. An `interactive` bubble takes the pointer
          only while it is SHOWN, under exactly the condition that shows it,
          so a dismissed or hidden one never catches a click meant for the
          controls beneath. */}
      <div
        className={cn(
          "pointer-events-none absolute top-full z-50 w-64 pt-2 opacity-0 transition-opacity duration-150",
          !dismissed && "group-hover:opacity-100 group-focus-within:opacity-100",
          interactive &&
            !dismissed &&
            "group-hover:pointer-events-auto group-focus-within:pointer-events-auto",
          align === "right" ? "left-0" : "right-0",
          wrapperClassName
        )}
      >
        <div
          id={id}
          role="tooltip"
          tabIndex={interactive ? 0 : undefined}
          onKeyDown={
            interactive
              ? (e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setDismissed(true);
                    buttonRef.current?.focus();
                  }
                }
              : undefined
          }
          className={cn(
            "rounded-lg border border-ink-600 bg-ink-900 px-3 py-2.5 text-left text-[11px] font-medium normal-case leading-snug tracking-normal text-ink-200 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.8)]",
            interactive && "outline-none focus-visible:ring-1 focus-visible:ring-ink-500",
            cardClassName
          )}
        >
          <span className="block font-mono text-[9px] font-extrabold uppercase tracking-[0.14em] text-ink-400">
            {heading}
          </span>
          {children}
        </div>
      </div>
    </span>
  );
}

export function ScoringInfoBubble({
  align = "right",
  className,
  fit = false,
}: {
  /** Which way the bubble EXTENDS from the ⓘ. "left" (the bubble's right
   *  edge sits under the icon) for an icon near a rail's right edge; "right"
   *  when the icon is at the left of a wide header with room beside it. */
  align?: Align;
  className?: string;
  /** For a host that CLIPS (the Docking Station's shell is overflow-hidden
   *  around a page panel, 2026-11-24): the bubble runs wider, so the long
   *  scoring copy takes fewer lines, and is capped to the viewport's height
   *  less the dock's chrome above the ⓘ, scrolling past that. It is then
   *  `interactive` (see InfoBubble): the pointer can travel into it and the
   *  keyboard can reach it, so the overflow can be scrolled; hidden or
   *  dismissed, it still lets every click through to the rows beneath. */
  fit?: boolean;
}) {
  return (
    <InfoBubble
      label="How engagement is scored and paid"
      heading="How X engagement is scored"
      align={align}
      className={className}
      wrapperClassName={fit ? "w-[296px]" : undefined}
      cardClassName={
        fit ? "max-h-[calc(100vh-208px)] overflow-y-auto overscroll-contain" : undefined
      }
      interactive={fit}
    >
      {/* 2026-10-17 (docs/pre-launch-marketing-2026-10-17.md §3.5): a
          campaign is keyed by its HASHTAG and scored by the grind pull
          (src/lib/grind/scoring.ts) — the ticker-matching lines that used to
          lead this list described the retired ticker scorer. The tiers are
          stated by ORDER only: the weights are provisional and live
          server-side so tuning them never ships a UI change (the scorer's own
          rule). */}
      <ul className="mt-1.5 space-y-1">
        <li>Connect X to be counted — tagging alone does not register you.</li>
        <li>
          Each post tagging the campaign&apos;s hashtag earns a fixed amount for posting, then more
          for its replies, its views and its likes, in that order — each on a diminishing scale, so
          a pile of bought views can&apos;t outweigh real replies.
        </li>
        <li>A post tagging several Sigma campaign hashtags splits its points evenly between them; other hashtags don&apos;t count against it.</li>
        <li>
          Posts are counted once a day, at {GRIND_PULL_UTC_HOUR}:00 UTC, and the campaign&apos;s
          snapshot is taken from that count.
        </li>
        <li>
          Your {MAX_POSTS_A_DAY} best posts of a day count for each campaign. An X account counts once it is{" "}
          {MIN_ACCOUNT_AGE_DAYS} days old and has {MIN_ACCOUNT_FOLLOWERS} followers. A deleted post stops counting.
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
          percent of supply allocated. If it isn&apos;t met by the last count before the deadline, the
          allocation burns; whatever goes unclaimed after claims close burns too. Nothing returns to the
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
          The tax is taken from your balance and paid out by the launch&apos;s fee split in the same
          transaction as your sell, so the sell goes through.
        </li>
        <li>
          The tax period is the {TAX_DAYS} days from your wallet&apos;s first claim — a wallet that
          claims later starts its {TAX_DAYS} days later.
        </li>
        <li>{FOUNDER_RULE}</li>
      </ul>
    </InfoBubble>
  );
}
