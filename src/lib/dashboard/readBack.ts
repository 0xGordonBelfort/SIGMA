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
//   holdersBps > 0, or a LEGACY gold/goldenHour  → Gold Standard — Big Red
//     row (no split columns: the whole leg          is not offered
//     reflected to holders)
//   otherwise                                    → "Big Red — not armed",
//                                                   arming offered (Solana)
//
// Armed wins first on purpose: a row the chain already carries Big Red for
// keeps its Disable / Reclaim controls whatever else it says.
//
// The badge resolver is NOT changed by this: its key set stays split | bigRed
// (verify-fee-invariants §4c) and the split glyph keeps the label "Split",
// because the resolver's `split` is true for more shapes than Gold Standard.

import type { LaunchFeatures } from "@/lib/dashboard/types";

export type ContractReadBack = "bigRed" | "goldStandard" | "bigRedNotArmed";

export function contractReadBack(f: LaunchFeatures): ContractReadBack {
  if (f.bigRed) return "bigRed";
  const legacyGold = f.devBps === undefined && Boolean(f.gold || f.goldenHour);
  if ((f.holdersBps ?? 0) > 0 || legacyGold) return "goldStandard";
  return "bigRedNotArmed";
}

export const CONTRACT_READ_BACK_LABEL: Record<ContractReadBack, string> = {
  bigRed: "Big Red",
  goldStandard: "Gold Standard",
  bigRedNotArmed: "Big Red — not armed",
};
