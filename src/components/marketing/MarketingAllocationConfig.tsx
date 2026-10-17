"use client";

// MarketingAllocationConfig — the config panel inside the create form's
// "Marketing Allocation" FeatureToggleCard (LaunchCreateInline mounts it).
//
// THE FOUNDER'S CREATION-FLOW COPY, VERBATIM (docs/marketing-pivot-2026-10-11.md
// §4.1, P2–P7). Every sentence a creator reads here is the founder's own
// string, and scripts/verify-marketing.ts pins each one character for
// character — a rewording is a red gate, which is the point:
//   P2  "Airdrop allocation: 1–20% of supply."
//   P3  "Wallet threshold scales with allocation — five wallets per percent."
//   P4  "Airdrop window: 24 hours to 21 days."
//   P6  the threshold warning ("…no disposable addresses.")
//   P5  the burn notice ("…No refund, no extension.")
//   P7  the paper-hands tax disclosure (PaperHandsTaxDisclosure — ONE source,
//       src/lib/marketing/client/disclosure.ts, shown again in the wallet)
// The toggle's own line (P6, "Add a marketing allocation…") is the card's
// subtitle in LaunchCreateInline.
//
// The slider speaks in whole percent (1–20) and the form stores bps, because
// the program takes bps and 1% steps are the only positions the founder can
// reason about at creation. The bounds come from launchSplit.ts — the same
// constants `validateLaunchSplit` refuses on (MARKETING_BPS /
// MARKETING_WINDOW) — so a legal thumb position is a legal instruction, and
// the threshold is `thresholdWalletsFor`, the program's own derivation (five
// per percent), never a stored number.
//
// Solana only on this curve. The card that mounts this is disabled on
// Robinhood (the bolt-on reaches the EVM side through the 404 contract), so
// this panel never renders for a chain it cannot describe honestly.

import { useId } from "react";
import {
  MARKETING_BPS_MAX,
  MARKETING_BPS_MIN,
  MARKETING_BPS_STEP,
  MARKETING_WINDOW_DEFAULT_SECONDS,
  MARKETING_WINDOW_MAX_SECONDS,
  MARKETING_WINDOW_MIN_SECONDS,
  thresholdWalletsFor,
} from "@/lib/solana/launchSplit";
import { PaperHandsTaxDisclosure } from "./PaperHandsTaxLine";

/** LaunchCreateInline's TOTAL_SUPPLY_TOKENS — every launch mints exactly this
 *  many whole tokens to the curve ("the billion"), so "N tokens" is a
 *  statement, not an estimate: the vault receives pct% of THIS number, minted
 *  beside it — ten million per percent. */
const CURVE_SUPPLY = 1_000_000_000;

const MIN_PCT = MARKETING_BPS_MIN / MARKETING_BPS_STEP; // 1
const MAX_PCT = MARKETING_BPS_MAX / MARKETING_BPS_STEP; // 20

const HOUR_SECONDS = 3_600;
const DAY_SECONDS = 86_400;

/** The window picker's choices — whole hours or whole days, every one inside
 *  24 h..21 d (P4). Built from the bounds rather than typed, and filtered
 *  through them, so a bound that moves cannot leave an illegal choice here.
 *  7 days is the founder's default (MARKETING_WINDOW_DEFAULT_SECONDS). */
const WINDOW_CHOICES: readonly number[] = [
  24 * HOUR_SECONDS,
  36 * HOUR_SECONDS,
  48 * HOUR_SECONDS,
  72 * HOUR_SECONDS,
  4 * DAY_SECONDS,
  5 * DAY_SECONDS,
  6 * DAY_SECONDS,
  MARKETING_WINDOW_DEFAULT_SECONDS,
  10 * DAY_SECONDS,
  14 * DAY_SECONDS,
  21 * DAY_SECONDS,
].filter((s) => s >= MARKETING_WINDOW_MIN_SECONDS && s <= MARKETING_WINDOW_MAX_SECONDS);

/** "24 hours" / "36 hours" / "7 days" — whole days when the window divides
 *  evenly into them, whole hours otherwise. */
export function marketingWindowLabel(seconds: number): string {
  if (seconds % DAY_SECONDS === 0) {
    const d = seconds / DAY_SECONDS;
    return `${d} ${d === 1 ? "day" : "days"}`;
  }
  const h = Math.round(seconds / HOUR_SECONDS);
  return `${h} ${h === 1 ? "hour" : "hours"}`;
}

export function MarketingAllocationConfig({
  bps,
  setBps,
  windowSeconds,
  setWindowSeconds,
  accent,
}: {
  /** Whole percents as bps: 100..2000 step 100. */
  bps: number;
  setBps: (n: number) => void;
  /** The airdrop window, 86 400..1 814 400 seconds. */
  windowSeconds: number;
  setWindowSeconds: (n: number) => void;
  accent: { rgb: string };
}) {
  // One id per MOUNT: the create form renders its contracts tree twice (the
  // xl rail and the sub-xl Step 4), so a literal id would be duplicated.
  const pctId = useId();
  const windowId = useId();
  // Clamp the displayed position so a stored value outside 1–20% (an old
  // draft, a hand-edited state) still renders a legal slider, and the next
  // nudge writes a legal bps back.
  const pct = Math.min(MAX_PCT, Math.max(MIN_PCT, Math.round(bps / MARKETING_BPS_STEP) || MIN_PCT));
  const tokens = Math.round((CURVE_SUPPLY * pct) / 100);
  // The program's derivation (five wallets per percent), from the position
  // the slider shows — never a column, never a typed table.
  const thresholdWallets = thresholdWalletsFor(pct * MARKETING_BPS_STEP);
  // A stored window that is not one of the choices (can only come from state
  // set outside this control) is still shown as itself rather than snapping
  // the select to a value the creator did not pick.
  const choices = WINDOW_CHOICES.includes(windowSeconds)
    ? WINDOW_CHOICES
    : [...WINDOW_CHOICES, windowSeconds].sort((a, b) => a - b);

  return (
    <div className="mt-3 space-y-4">
      {/* ── P2: the allocation slider, whole percents ── */}
      <div>
        <label
          htmlFor={pctId}
          className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-400"
        >
          Airdrop allocation
        </label>
        <div className="flex items-center gap-2">
          <input
            id={pctId}
            type="range"
            min={MIN_PCT}
            max={MAX_PCT}
            step={1}
            value={pct}
            onChange={(e) => setBps(Number(e.target.value) * MARKETING_BPS_STEP)}
            aria-valuemin={MIN_PCT}
            aria-valuemax={MAX_PCT}
            aria-valuenow={pct}
            aria-valuetext={`${pct}% of supply — ${tokens.toLocaleString("en-US")} tokens into the vault`}
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-md bg-ink-700"
            style={{ accentColor: `rgb(${accent.rgb})` }}
          />
          <span className="w-12 text-right text-[12px] font-bold tabular-nums text-ink-200">
            {pct}%
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-snug text-ink-500">
          Airdrop allocation: 1–20% of supply.{" "}
          <span className="text-ink-400">
            {tokens.toLocaleString("en-US")} tokens are minted into the vault beside the
            billion on the curve.
          </span>
        </p>
      </div>

      {/* ── P3: the threshold, derived ── */}
      <div className="rounded-lg border border-ink-700/70 bg-ink-950/40 px-2.5 py-2">
        <p className="text-[11px] leading-snug text-ink-300">
          Wallet threshold scales with allocation — five wallets per percent.
        </p>
        <p className="mt-0.5 text-[12px] font-bold tabular-nums text-white">
          {thresholdWallets} wallets at {pct}%
        </p>
      </div>

      {/* ── P4: the window picker, 24 h–21 d, default 7 d ── */}
      <div>
        <label
          htmlFor={windowId}
          className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-400"
        >
          Airdrop window
        </label>
        <select
          id={windowId}
          value={windowSeconds}
          onChange={(e) => setWindowSeconds(Number(e.target.value))}
          className="w-full h-11 rounded-xl bg-ink-950/60 border border-ink-700/80 px-3 text-[13px] text-white outline-none transition-colors focus:border-ink-500 [color-scheme:dark]"
        >
          {choices.map((s) => (
            <option key={s} value={s}>
              {marketingWindowLabel(s)}
              {s === MARKETING_WINDOW_DEFAULT_SECONDS ? " (default)" : ""}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[11px] leading-snug text-ink-500">
          Airdrop window: 24 hours to 21 days.{" "}
          <span className="text-ink-400">
            You have {marketingWindowLabel(windowSeconds)} from launch to reach{" "}
            {thresholdWallets} wallets.
          </span>
        </p>
      </div>

      {/* ── P6 (the warning) and P5 (the burn notice), verbatim ── */}
      <div className="space-y-1.5">
        <p className="rounded-lg border border-ink-700/70 bg-ink-950/40 px-2.5 py-2 text-[11px] leading-snug text-ink-300">
          Wallet threshold scales with your allocation — five wallets per percent. Each wallet
          must be a real account — no disposable addresses.
        </p>
        <p className="rounded-lg border border-rose-400/35 bg-rose-500/[0.08] px-2.5 py-2 text-[11px] font-semibold leading-snug text-rose-200">
          If the threshold isn&apos;t met by the deadline, the allocation burns instantly. No
          refund, no extension.
        </p>
        {/* ── P7: the tax disclosure — the one source, shown here at creation
            and again in the wallet when the allocation lands (P8). ── */}
        <PaperHandsTaxDisclosure />
      </div>
    </div>
  );
}
