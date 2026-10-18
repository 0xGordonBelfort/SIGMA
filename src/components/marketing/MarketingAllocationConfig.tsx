"use client";

// MarketingAllocationConfig — the allocation bar and the window inside the
// create form's step 3, "Pre-launch marketing" (LaunchCreateInline mounts it
// once, under the mode picker). The mechanic was retitled from "marketing
// allocation" by the founder on 2026-10-17 (docs/pre-launch-marketing-
// 2026-10-17.md §3.8); the identifiers keep `marketing`.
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
// THE MODE DECIDES WHICH OF THEM APPLY (§3.7). The bar (P2), the window (P4)
// and the tax (P7) hold in every mode. The threshold copy — P3, the derived
// figure, the P6 warning, P5 and the directive's own sentence — is about a
// FARMED campaign: Founder-curated is "a direct allocation, not a campaign"
// with "no threshold" (founder, 2026-10-17), and the program writes its
// threshold as 0, so showing a wallet count there would be a promise the
// chain does not keep. Curated gets its own two lines instead.
//
// The slider speaks in whole percent (1–20) and the form stores bps, because
// the program takes bps and 1% steps are the only positions the founder can
// reason about at creation. The bounds come from launchSplit.ts — the same
// constants `validateLaunchSplit` refuses on (MARKETING_BPS /
// MARKETING_WINDOW) — so a legal thumb position is a legal instruction, and
// the threshold is `thresholdWalletsFor`, the program's own derivation (five
// per percent), never a stored number.
//
// THE WINDOW RUNS FROM CREATION. `claim_end` is the create's own clock plus
// the window (marketing/state.rs), not the launch timer's open, so the copy
// says "from creation" — a creator who sets a timer loses that time from the
// window, and "from launch" would hide it.
//
// Solana only on this curve. Step 3 is locked on Robinhood ("Pre-launch
// marketing is Solana-only for now"), so this panel never renders for a chain
// it cannot describe honestly.

import { useId } from "react";
import {
  MARKETING_BPS_MAX,
  MARKETING_BPS_MIN,
  MARKETING_BPS_STEP,
  MARKETING_WALLETS_PER_PERCENT,
  MARKETING_WINDOW_DEFAULT_SECONDS,
  MARKETING_WINDOW_MAX_SECONDS,
  MARKETING_WINDOW_MIN_SECONDS,
  thresholdWalletsFor,
  type MarketingMode,
} from "@/lib/solana/launchSplit";
import { CLAIM_GRACE_SECS } from "@/lib/marketing/constants";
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

/* ── The directive's sentence, built from the constants ──────────────────
 * The founder's 2026-10-17 directive: "every one percent carries a
 * five-wallet minimum threshold that must be met or that allocation burns and
 * supply reverts to one billion." Every number in it is a constant the
 * program already holds — the slider step, MARKETING_WALLETS_PER_PERCENT, the
 * curve's supply — so it is SPELLED from them rather than typed: a constant
 * that moves moves the sentence with it instead of leaving the copy stating
 * the old rule in words. */
const SMALL_NUMBER_WORDS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
  "eighteen", "nineteen", "twenty",
] as const;
const ONE_BILLION = 10 ** 9;
const ONE_MILLION = 10 ** 6;
function spelled(n: number): string {
  if (Number.isInteger(n) && n >= 0 && n < SMALL_NUMBER_WORDS.length) return SMALL_NUMBER_WORDS[n];
  if (Number.isInteger(n) && n > 0 && n % ONE_BILLION === 0) return `${spelled(n / ONE_BILLION)} billion`;
  if (Number.isInteger(n) && n > 0 && n % ONE_MILLION === 0) return `${spelled(n / ONE_MILLION)} million`;
  return n.toLocaleString("en-US");
}
/** "Every one percent carries a five-wallet minimum threshold that must be
 *  met, or that allocation burns and supply reverts to one billion." */
export const THRESHOLD_BURN_SENTENCE =
  `Every ${spelled(MARKETING_BPS_STEP / 100)} percent carries a ` +
  `${spelled(MARKETING_WALLETS_PER_PERCENT)}-wallet minimum threshold that must be met, ` +
  `or that allocation burns and supply reverts to ${spelled(CURVE_SUPPLY)}.`;

export function MarketingAllocationConfig({
  bps,
  setBps,
  windowSeconds,
  setWindowSeconds,
  mode,
  accent,
}: {
  /** Whole percents as bps: 100..2000 step 100. */
  bps: number;
  setBps: (n: number) => void;
  /** The airdrop window, 86 400..1 814 400 seconds. */
  windowSeconds: number;
  setWindowSeconds: (n: number) => void;
  /** The pre-launch marketing mode picked above. CURATED hides the threshold
   *  copy (a direct allocation has none) and says what happens instead. */
  mode: MarketingMode;
  accent: { rgb: string };
}) {
  const pctId = useId();
  const windowId = useId();
  const curated = mode === "CURATED";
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

      {/* ── P3: the threshold, derived — farmed modes only ── */}
      {curated ? (
        <div className="rounded-lg border border-ink-700/70 bg-ink-950/40 px-2.5 py-2">
          <p className="text-[11px] leading-snug text-ink-300">
            Founder-curated is a direct allocation: no threshold, no farming, no points. You
            assign the slices; nothing has to be reached.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-ink-700/70 bg-ink-950/40 px-2.5 py-2">
          <p className="text-[11px] leading-snug text-ink-300">
            Wallet threshold scales with allocation — five wallets per percent.
          </p>
          <p className="mt-0.5 text-[12px] font-bold tabular-nums text-white">
            {thresholdWallets} wallets at {pct}%
          </p>
          <p className="mt-1 text-[11px] leading-snug text-ink-400">{THRESHOLD_BURN_SENTENCE}</p>
        </div>
      )}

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
            {curated
              ? `The window runs ${marketingWindowLabel(windowSeconds)} from creation; your recipients can claim through it and for ${marketingWindowLabel(CLAIM_GRACE_SECS)} after it closes.`
              : `You have ${marketingWindowLabel(windowSeconds)} from creation to reach ${thresholdWallets} wallets.`}
          </span>
        </p>
      </div>

      <div className="space-y-1.5">
        {curated ? (
          // What Curated has instead of the threshold's burn: the remainder.
          // Both settle paths burn what is unclaimed (O11), and a curated
          // slice set that totals less than the allocation leaves the rest
          // unassigned from the start.
          <p className="rounded-lg border border-rose-400/35 bg-rose-500/[0.08] px-2.5 py-2 text-[11px] font-semibold leading-snug text-rose-200">
            Whatever you don&apos;t assign, and whatever your recipients don&apos;t claim in
            time, burns — and supply goes back to {spelled(CURVE_SUPPLY)} plus what was
            claimed.
          </p>
        ) : (
          <>
            {/* ── P6 (the warning) and P5 (the burn notice), verbatim ── */}
            <p className="rounded-lg border border-ink-700/70 bg-ink-950/40 px-2.5 py-2 text-[11px] leading-snug text-ink-300">
              Wallet threshold scales with your allocation — five wallets per percent. Each wallet
              must be a real account — no disposable addresses.
            </p>
            <p className="rounded-lg border border-rose-400/35 bg-rose-500/[0.08] px-2.5 py-2 text-[11px] font-semibold leading-snug text-rose-200">
              If the threshold isn&apos;t met by the deadline, the allocation burns instantly. No
              refund, no extension.
            </p>
          </>
        )}
        {/* ── P7: the tax disclosure — the one source, shown here at creation
            and again in the wallet when the allocation lands (P8). Every mode:
            a curated recipient still pays it (§3.10 item 8). ── */}
        <PaperHandsTaxDisclosure />
      </div>
    </div>
  );
}
