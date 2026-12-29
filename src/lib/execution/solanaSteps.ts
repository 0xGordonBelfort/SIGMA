// The two steps around a launch's trade on Solana (silentSwap.ts), made with what
// buys and sells everything else for dollars.

import { PublicKey } from "@solana/web3.js";
import type { Step, Steps } from "@/lib/execution/silentSwap";
import { WSOL_MINT } from "@/lib/execution/solana/venues";
import type { DollarSaleEngine } from "@/lib/execution/useDollarSale";
import { getConnection } from "@/lib/solanaConfig";
import type { StockBuyEngine } from "@/lib/stocks/useStockBuy";

/** What either may slip, in percent. The server holds it to SOL's price as well. */
const SLIPPAGE_PCT = 1;

/** Refusals that are about the owner's balance or wallet, and theirs to read. */
const THEIRS = new Set(["INSUFFICIENT_BALANCE", "INSUFFICIENT_CUSTODY_ON_CHAIN", "NO_SOLANA_WALLET", "OTHER_WALLET"]);

type Ended = { ok: true } | { ok: false; code: string; detail: string; mayHaveSent: boolean };
const step = (r: Ended): Step => {
  if (r.ok) return { ok: true };
  if (r.code === "NOT_SENT") return { ok: false, why: "closed" };
  if (r.mayHaveSent) return { ok: false, why: "unknown" };
  return { ok: false, why: "refused", ...(THEIRS.has(r.code) ? { detail: r.detail } : {}) };
};

/** `owner`: the wallet the trade itself is made by. Both steps are held to it. */
export function solanaSteps(owner: string, buyer: StockBuyEngine, seller: DollarSaleEngine): Steps {
  const wallet = new PublicKey(owner);
  const sol = { address: WSOL_MINT, symbol: "SOL", conversion: owner };
  return {
    holds: async () => {
      try {
        return BigInt(await getConnection().getBalance(wallet, "confirmed"));
      } catch {
        return null; // the caller asks again, or says that it is not known
      }
    },
    into: async (usd) => {
      const r = await buyer.buy({ ...sol, chain: "solana", name: "Solana", decimals: 9 }, usd, SLIPPAGE_PCT, {
        amountIsTotal: true,
        untilFinal: true,
      });
      return r.ok && r.state === "pending" ? { ok: false, why: "unknown" } : step(r);
    },
    back: async (raw) => step(await seller.sell(sol, { raw }, SLIPPAGE_PCT)),
    pause: (ms) => new Promise((done) => setTimeout(done, ms)),
  };
}
