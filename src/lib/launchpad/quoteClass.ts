// Which CLASS a stored `TokenLaunch.quoteAssetKey` names — and whether it is a
// stock.
//
// ISOMORPHIC and dependency-light on purpose: the stock badge renders on every
// card surface (client and server), and the registry it reads is itself
// import-free. This file exists so that question is answered in ONE place and
// `quoteAssets.ts` — a source of truth with a gate on every row — is not edited
// to grow a display helper.
//
// ── WHY THE REGISTRY, NOT THE CATALOGUE ──
// Two tables share the `chain:symbol` key namespace: `QUOTE_ASSETS`
// (quoteAssets.ts — the hand-curated ADMISSION registry: six rows, each with a
// calibration, a feed and a verification) and `PUMP_PAIRS` (pumpPairs.ts — the
// 155-row listing catalogue the picker renders). A pair is SELECTABLE only when
// the registry knows it (pairAvailability.ts: a catalogue row with no registry
// row is "listed for pairing, not yet priced"), so every key the metadata and
// record routes accept is a registry key by construction, and D6 in the spec
// keys the stock badge off "the quote registry's `equity` class". The catalogue
// is consulted only as a FALLBACK for display, so a key that reaches a row
// before its registry entry lands still reads as the class it was listed under
// rather than as nothing — and never as a stock it is not.

import { quoteAssetByKey, type QuoteClass } from "@/lib/launchpad/quoteAssets";
import { PUMP_PAIRS, type PumpPairClass } from "@/lib/launchpad/pumpPairs";

/** The class a stored quote key resolves to, or null for an absent/unknown
 *  key. Registry first (the admission truth), catalogue second (display
 *  fallback — see the header). */
export function quoteClassOf(
  key: string | null | undefined
): QuoteClass | PumpPairClass | null {
  if (!key) return null;
  const reg = quoteAssetByKey(key);
  if (reg) return reg.class;
  const listed = PUMP_PAIRS.find((p) => p.key === key);
  return listed ? listed.class : null;
}

/** True when the launch is paired against a tokenised stock — the ONE generic
 *  "STOCK" chip (spec §6.1), not 190 symbols. A null/unknown key is not a
 *  stock: the default pair is the chain's native coin. */
export function isEquityQuote(key: string | null | undefined): boolean {
  return quoteClassOf(key) === "equity";
}
