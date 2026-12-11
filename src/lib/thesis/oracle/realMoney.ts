// Which thesis markets may take real money — one switch per category, read
// from the environment, so turning one on needs no code change (founder
// 2026-12-11: "Pyth's paid plan is deferred — majors stay display-only until
// that subscription is active, no code changes needed when it flips on").
// Real money only on allowlisted on-chain sources (keeper and app change 13);
// everything else is play-money.

import { pythConfigured } from "@/lib/predictions/oracle/pythCrossing";
import type { ThesisAsset } from "./types";

type Env = Record<string, string | undefined>;

export type RealMoney = { enabled: true } | { enabled: false; code: string; detail: string };

export function thesisRealMoney(asset: ThesisAsset, env: Env = process.env): RealMoney {
  switch (asset.category) {
    case "MAJOR":
      return pythConfigured(env)
        ? { enabled: true }
        : { enabled: false, code: "PYTH_NOT_SUBSCRIBED", detail: "Majors are display-only until the Pyth plan is active (PYTH_API_KEY and PYTH_HERMES_URL)." };
    case "STOCK":
      return env.THESIS_STOCK_ESCROW_LIVE?.trim() === "1"
        ? { enabled: true }
        : { enabled: false, code: "STOCK_ESCROW_NOT_LIVE", detail: "Stocks settle in the OP Mainnet escrow, which is not live yet (THESIS_STOCK_ESCROW_LIVE)." };
    case "SIGMA":
      return { enabled: false, code: "POOL_ACCUMULATOR_REQUIRED", detail: "Pool-priced markets stay play-money until the on-chain price accumulator ships (decision 4)." };
  }
}
