"use client";

// MarketingAllocationConfig — the config panel inside the create form's
// "Marketing Allocation" FeatureToggleCard (LaunchCreateInline mounts it).
//
// The slider speaks in whole percent (1–20) and the form stores bps, because
// the program takes bps and 1% steps are the only positions the founder can
// reason about at creation. The helper line states spec §1 plainly: the
// launchpad mints the allocation as an EXTRA on top of the curve supply,
// straight into the campaign vault, at launch. It must never read as "carved
// out of the curve" — the curve receives its full supply either way.
//
// Solana only. The card that mounts this is disabled on Robinhood (the EVM
// twin is deferred), so this panel never renders for a chain it cannot
// describe honestly.

import {
  BPS_DENOMINATOR,
  DEFAULT_THRESHOLD_WALLETS,
  MAX_ALLOCATION_BPS,
  PAPERHANDS_FREE_BPS,
  PAPERHANDS_TAX_BPS,
  TAX_PERIOD_SECS,
} from "@/lib/marketing/constants";

/** LaunchCreateInline's TOTAL_SUPPLY_TOKENS — every launch mints exactly this
 *  many whole tokens to the curve, so "N tokens" is a statement, not an
 *  estimate: the vault receives pct% of THIS number, on top of it. */
const CURVE_SUPPLY = 1_000_000_000;

const MIN_PCT = 1;
const MAX_PCT = MAX_ALLOCATION_BPS / 100;
const FREE_PCT = (PAPERHANDS_FREE_BPS / BPS_DENOMINATOR) * 100;
const TAX_PCT = (PAPERHANDS_TAX_BPS / BPS_DENOMINATOR) * 100;
const TAX_DAYS = TAX_PERIOD_SECS / 86_400;

export function MarketingAllocationConfig({
  bps,
  setBps,
  accent,
  ticker,
}: {
  bps: number;
  setBps: (n: number) => void;
  accent: { rgb: string };
  /** The coin's ticker as typed so far; the sentence says "your coin" until
   *  there is one, rather than print an empty "$". */
  ticker?: string;
}) {
  // Clamp the displayed position so a stored value outside 1–20% (an old
  // draft, a hand-edited state) still renders a legal slider, and the next
  // nudge writes a legal bps back.
  const pct = Math.min(MAX_PCT, Math.max(MIN_PCT, Math.round(bps / 100) || MIN_PCT));
  const tokens = Math.round((CURVE_SUPPLY * pct) / 100);
  const coin = ticker && ticker.trim() ? `$${ticker.trim().toUpperCase()}` : "your coin";

  return (
    <div className="mt-3">
      <label
        htmlFor="marketing-allocation-pct"
        className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-400"
      >
        Marketing allocation
      </label>
      <div className="flex items-center gap-2">
        <input
          id="marketing-allocation-pct"
          type="range"
          min={MIN_PCT}
          max={MAX_PCT}
          step={1}
          value={pct}
          onChange={(e) => setBps(Number(e.target.value) * 100)}
          aria-valuemin={MIN_PCT}
          aria-valuemax={MAX_PCT}
          aria-valuenow={pct}
          aria-valuetext={`${pct}% of the curve supply, minted extra`}
          className="h-1.5 flex-1 cursor-pointer appearance-none rounded-md bg-ink-700"
          style={{ accentColor: `rgb(${accent.rgb})` }}
        />
        <span className="w-12 text-right text-[12px] font-bold tabular-nums text-ink-200">
          {pct}%
        </span>
      </div>
      <p className="mt-1 text-[11px] leading-snug text-ink-500">
        An extra {pct}% of the curve supply ({tokens.toLocaleString("en-US")} tokens) is minted into
        the campaign vault at launch. The curve still receives its full supply. Holders who post
        about {coin} on X share it once {DEFAULT_THRESHOLD_WALLETS} wallets are on the board; for{" "}
        {TAX_DAYS} days after launch, selling more than {FREE_PCT}% of your claim in a day is taxed{" "}
        {TAX_PCT}% on the excess, paid to you. Claims made after day {TAX_DAYS} are never taxed. You
        can&apos;t claim from the vault yourself; whatever goes unclaimed returns to you when the
        campaign closes.
      </p>
    </div>
  );
}
