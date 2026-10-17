// Can the DEPLOYED programs hold this pair as a quote asset?
//
// Derived, never declared. The picker imports this instead of deciding for
// itself, so there is exactly one answer to "is this selectable" and it is the
// same one the create instruction will get. A UI that computes its own gating is
// a second source of truth about what the chain accepts — which is how you ship
// a picker offering a pair the program rejects.

import {
  TRANSPORT_SUPPORT,
  QUOTE_ASSETS,
  QUOTE_DECIMALS_SUPPORTED,
} from "@/lib/launchpad/quoteAssets";
import type { PumpPair } from "@/lib/launchpad/pumpPairs";

export type PairAvailability = { selectable: boolean; reasons: readonly string[] };

export function availabilityForPair(p: PumpPair): PairAvailability {
  const reasons: string[] = [];
  const transport = TRANSPORT_SUPPORT.solana;

  // 1. Non-native quote of ANY kind. Wider than Token-2022: the curve holds
  //    lamports on the Market PDA, so there is no quote vault at all.
  if (p.address !== null && !transport.nonNative) {
    reasons.push("the curve has no quote vault — it holds lamports on the Market PDA");
  }
  // 2. Token-2022 transport, independently.
  if (p.tokenProgram === "token-2022" && !transport.token2022) {
    reasons.push("Token-2022 transport is not enabled in the deployed program");
  }
  // 3. Calibration + feed, for anything the hand-curated registry knows about.
  //    A catalogue row that is NOT in the registry has neither by construction.
  const reg = QUOTE_ASSETS.find((a) => a.key === p.key);
  if (reg) {
    if (reg.initVirtualQuoteRaw === null) reasons.push("no curve calibration — the valuation axis is unset");
    if (reg.usdFeed === null) reasons.push("no USD price feed exists for this asset");
    // 4. And the SCALE the deployed program can actually express.
    //    ⚠️ WITHOUT THIS, FLIPPING nonNative WOULD OFFER AN ASSET THE CHAIN REFUSES.
    //    init_quote_config require!s quote_mint.decimals == QUOTE_DECIMALS_SUPPORTED
    //    and raises QuoteScaleUnsupported otherwise, because the curve's scale
    //    constants are lamport literals: at 6dp the graduation bar is 11.11x the
    //    calibration this very registry declares, at 18dp it is ~0. Reason #1 above
    //    hides this today (nonNative is false, so every addressed pair is already
    //    unselectable), which is exactly why it is worth stating now rather than
    //    discovering it on the flip. verify-quote-registry §9 asserts this mirror
    //    still matches Rust.
    if (p.address !== null && reg.decimals !== QUOTE_DECIMALS_SUPPORTED) {
      reasons.push(
        `the program admits only ${QUOTE_DECIMALS_SUPPORTED}-decimal pair assets; this one is ${reg.decimals}dp ` +
          "(its curve scale is not expressible until the scale round lands)"
      );
    }
  } else if (p.address !== null) {
    reasons.push("not calibrated: listed for pairing, not yet priced");
  }

  return { selectable: reasons.length === 0, reasons };
}
