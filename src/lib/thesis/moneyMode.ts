import "server-only";
// Real money or play money for a new thesis market (exitCondition.ts
// THESIS_MARKET_MONEY holds the rule per category). The one server fact it
// needs is whether the Pyth plan is active, read as whether PYTH_API_KEY is
// set: the resolution spec's one name for the Hermes key, the name
// scripts/pull-pyth-calibrations.ts already reads. Founder, 2026-12-11:
// "majors stay display-only until that subscription is active, no code
// changes needed when it flips on". Setting the key is the switch.
//
// The key never leaves this file: callers get a mode, never the value.

import { moneyModeFor, type ThesisMarketCategory, type ThesisMoneyMode } from "./exitCondition";

export function pythPlanActive(): boolean {
  return (process.env.PYTH_API_KEY ?? "").trim() !== "";
}

/** The mode a market in `category` is created with right now. */
export function thesisMoneyMode(category: ThesisMarketCategory): ThesisMoneyMode {
  return moneyModeFor(category, pythPlanActive());
}

/** Every category's mode, for Create Thesis's label (GET /api/theses/market-modes). */
export function thesisMoneyModes(): Record<ThesisMarketCategory, ThesisMoneyMode> {
  const active = pythPlanActive();
  return {
    MAJOR: moneyModeFor("MAJOR", active),
    SIGMA: moneyModeFor("SIGMA", active),
    STOCK: moneyModeFor("STOCK", active),
  };
}
