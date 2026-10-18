// The liquidity-pair step's ROWS and TABS — what the picker lists, and where.
//
// Presentation only, deliberately. Nothing here decides whether a row can be
// picked: that is `availabilityForPair` (pairAvailability.ts), which the
// picker's caller injects. This module exists so PairPicker.tsx and
// scripts/verify-pump-pairs.ts read ONE tab map — a gate that re-typed the tabs
// would prove its own copy, not the one a creator sees.
//
// ── THE TABS ARE THE FOUNDER'S, 2026-10-17 ──
// "the creator selects the pairing asset: stocks, cryptos, or other supported
// pairs" (docs/pre-launch-marketing-2026-10-17.md §1), built as Stocks · Cryptos
// · Stables · Other (§3.7). The chain's own coin is PINNED above the tabs rather
// than filed under one: it is the one row a launch can pick today, and burying
// the only real choice under "Other" would hide it.

import { PUMP_PAIRS, type PumpPairClass } from "@/lib/launchpad/pumpPairs";
import {
  quoteAssetsFor,
  type QuoteChain,
  type TokenProgram,
} from "@/lib/launchpad/quoteAssets";

/**
 * One row of the picker, on either chain. The pump.fun catalogue's `PumpPair`
 * is assignable to it unchanged, so every caller that hands
 * `availabilityForPair` a catalogue row keeps compiling.
 */
export type PairRow = {
  readonly key: string;
  /** Absent on the pump.fun catalogue rows, which are Solana by construction.
   *  `availabilityForPair` refuses a row whose registry entry names another
   *  chain, so a missing field cannot smuggle an EVM asset onto Solana. */
  readonly chain?: QuoteChain;
  readonly symbol: string;
  readonly name: string;
  readonly issuer: string;
  /** Null for the chain's native coin. */
  readonly address: string | null;
  readonly decimals: number;
  readonly tokenProgram: TokenProgram;
  readonly class: PumpPairClass;
};

export type PairAvailability = {
  /** True when the row can be this launch's pair today. */
  readonly selectable: boolean;
  /** Derived reasons it cannot be, widest first, in the registry's own words. */
  readonly reasons: readonly string[];
};

/** Display names the registry does not carry (it records symbols, not names).
 *  Labels only — never read for availability. */
const REGISTRY_ROW_LABEL: Readonly<Record<string, { name: string; issuer: string }>> = {
  "robinhood:native": { name: "Ether", issuer: "n/a (native)" },
  "robinhood:usdg": { name: "Global Dollar", issuer: "Paxos" },
};

/** Robinhood has no catalogue: its rows ARE the registry's entries, mapped once
 *  into the row shape here so the picker has one code path, not two. */
const ROBINHOOD_ROWS: readonly PairRow[] = quoteAssetsFor("robinhood").map((a) => ({
  key: a.key,
  chain: "robinhood" as const,
  symbol: a.symbol,
  name: REGISTRY_ROW_LABEL[a.key]?.name ?? a.symbol,
  issuer: REGISTRY_ROW_LABEL[a.key]?.issuer ?? "",
  address: a.address,
  decimals: a.decimals,
  tokenProgram: a.tokenProgram,
  class: a.class,
}));

/** Every row the picker lists for a chain. Solana: the 155-row pump.fun
 *  catalogue. Robinhood: the registry's Robinhood entries. */
export function pairRowsFor(chain: QuoteChain): readonly PairRow[] {
  return chain === "robinhood" ? ROBINHOOD_ROWS : PUMP_PAIRS;
}

export type PairTabId = "stocks" | "cryptos" | "stables" | "other";

export type PairTab = {
  readonly id: PairTabId;
  readonly label: string;
  /** The catalogue classes this tab lists. Each class is listed exactly once
   *  across the tabs, or is the pinned class — verify-pump-pairs §6c. */
  readonly classes: readonly PumpPairClass[];
};

/** In display order. */
export const PAIR_TABS: readonly PairTab[] = [
  { id: "stocks", label: "Stocks", classes: ["equity"] },
  { id: "cryptos", label: "Cryptos", classes: ["crypto", "meme"] },
  { id: "stables", label: "Stables", classes: ["stable"] },
  { id: "other", label: "Other", classes: ["metal"] },
];

/** The class pinned above the tabs: the chain's own coin. */
export const PINNED_PAIR_CLASS: PumpPairClass = "native";

/**
 * Where a row of class `c` is shown. "Other" is the founder's "anything else",
 * so a class no tab lists still renders there rather than vanishing — but
 * verify-pump-pairs §6c fails while any class depends on that fallback, so a
 * new class is placed by a decision, not by default.
 */
export function pairPlacementOf(c: PumpPairClass): PairTabId | "pinned" {
  if (c === PINNED_PAIR_CLASS) return "pinned";
  return PAIR_TABS.find((t) => t.classes.includes(c))?.id ?? "other";
}

/**
 * The reason most rows in a set lead with — the one line an all-grey tab shows.
 * COUNTED from each row's `reasons[0]`, never typed, so the line can only ever
 * repeat what the derivation said. Ties go to the reason met first.
 */
export function dominantFirstReason(
  list: readonly PairAvailability[]
): { reason: string; count: number } | null {
  const counts = new Map<string, number>();
  for (const a of list) {
    const r = a.reasons[0];
    if (r) counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  let best: { reason: string; count: number } | null = null;
  for (const [reason, count] of counts) {
    if (!best || count > best.count) best = { reason, count };
  }
  return best;
}
