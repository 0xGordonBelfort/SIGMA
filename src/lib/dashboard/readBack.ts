// The one-of contract, read back off a launch row — the dashboard's half of
// the founder's 2026-10-17 rule: "step one is picking exactly one contract —
// Big Red, Gold Standard, or Bagwork. Mutually exclusive, no combining."
//
// The chain stays the universal split (team / dev / holders), and on chain Gold
// and Big Red CAN coexist on one mint — configure_big_red refuses only a zero
// dev share and a LEGACY Gold market (docs/pre-launch-marketing-2026-10-17.md
// §2.1). So the exclusivity is a product rule the composer enforces at
// creation, and the dashboard must not undo it afterwards by offering Big Red
// arming on a launch whose contract is Gold Standard (§3.1 "Read-back", review
// spec#14). The rule, in order:
//
//   armed (bigRedButton)                         → Big Red
//   zeroCapGrant present                         → Zero Capital — Big Red
//                                                   is not offered
//   holdersBps > 0, or a LEGACY gold/goldenHour  → Gold Standard — Big Red
//     row (no split columns: the whole leg          is not offered
//     reflected to holders)
//   otherwise                                    → "Big Red — not armed",
//                                                   arming offered (Solana)
//
// Armed wins first on purpose: a row the chain already carries Big Red for
// keeps its Disable / Reclaim controls whatever else it says. Zero Capital
// comes next (2026-11-06): the composer tells the creator "Zero Capital and
// Big Red don't combine: this coin won't be offered Big Red later", and the
// chain's configure_big_red only asks for dev_bps > 0 — which the free
// sliders allow on a Zero Capital launch — so without this row the dashboard
// would offer the arming the card ruled out, and the badge resolver's
// bigRed > zeroCap tiebreak would then hide the 1.03B supply glyph on every
// surface.
//
// The badge resolver is NOT changed by this: its key set stays split | bigRed
// (verify-fee-invariants §4c) and the split glyph keeps the label "Split",
// because the resolver's `split` is true for more shapes than Gold Standard.

import type { LaunchFeatures } from "@/lib/dashboard/types";

export type ContractReadBack = "bigRed" | "zeroCap" | "goldStandard" | "bigRedNotArmed";

export function contractReadBack(f: LaunchFeatures): ContractReadBack {
  if (f.bigRed) return "bigRed";
  if (f.zeroCapGrant) return "zeroCap";
  const legacyGold = f.devBps === undefined && Boolean(f.gold || f.goldenHour);
  if ((f.holdersBps ?? 0) > 0 || legacyGold) return "goldStandard";
  return "bigRedNotArmed";
}

/** The contracts on which Big Red arming is withheld (the Enable control is
 *  not rendered, not merely disabled) — the product rule over the chain's. */
export function bigRedNotOffered(readBack: ContractReadBack): boolean {
  return readBack === "goldStandard" || readBack === "zeroCap";
}

export const CONTRACT_READ_BACK_LABEL: Record<ContractReadBack, string> = {
  bigRed: "Big Red",
  zeroCap: "Zero Capital",
  goldStandard: "Gold Standard",
  bigRedNotArmed: "Big Red — not armed",
};
