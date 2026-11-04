// verify-first-buy — the Create modal's first-buy math (src/lib/launchpad/
// firstBuy.ts) against the program's pins in curve.rs
// `creator_atomic_buy_pays_exactly_trade_fee_and_zero_snipe`.
//
// Usage: npm run verify:first-buy   (tsx; no chain, no RPC)

import assert from "node:assert/strict";
import * as fb from "../src/lib/launchpad/firstBuy";

const cfg = {
  initVirtualSol: 30_000_000_000n,
  initVirtualToken: 1_073_000_000_000_000n,
  curveTokens: 793_100_000_000_000n,
  tradeFeeBps: 130,
};
let n = 0;
const ok = (c: boolean, m: string) => {
  assert.ok(c, m);
  n++;
};

// (sol_in, fee = ceil(1.3%), curve leg, tokens out) — the Rust test's figures.
const PINS: Array<[bigint, bigint, bigint, bigint]> = [
  [1_500_000_000n, 19_500_000n, 1_480_500_000n, 50_462_238_528_612n],
  [1_485_588_309n, 19_312_649n, 1_466_275_660n, 50_000_000_005_720n],
];
for (const [sol, fee, leg, out] of PINS) {
  const p = fb.previewFirstBuy(cfg, sol)!;
  ok(p.snipeFee === 0n && p.taxBps === 0, `${sol}: no snipe fee for the creator`);
  ok(p.fee === fee && p.solForCurve === leg && p.tokensOut === out, `${sol}: exact fill`);
  ok(fb.atomicFirstBuyMinOut(cfg, sol) === out - 1n, `${sol}: atomic floor = exact - 1`);
}
ok(Math.abs(fb.previewFirstBuy(cfg, 1_485_588_309n)!.pctOfSupply - 5) < 1e-6, "5% of supply");
ok(Math.abs(fb.previewFirstBuy(cfg, 1_485_588_309n, 1000)!.pctOfSupply - 5 / 1.1) < 1e-5, "marketing supply");

ok(fb.parseSolToLamports("1.5") === 1_500_000_000n && fb.parseSolToLamports(".001") === 1_000_000n, "parse");
ok(fb.parseSolToLamports("1.0000000001") === null && fb.parseSolToLamports("abc") === null && fb.parseSolToLamports("") === null, "parse refusals");
ok(Math.round(fb.lamportsToSol(1_485_588_309n) * 1e9) === 1_485_588_309, "round trip through the callers' Math.round");

const reserve = fb.createReserveLamports(0.003, 2);
ok(reserve === 36_000_000n, "reserve = 0.03 rent estimate + 2 x 0.003 priority");
const v = (l: bigint, bal: bigint | null) =>
  fb.validateFirstBuy({ lamports: l, cfg, balanceLamports: bal, reserveLamports: reserve });
ok(v(0n, 10n ** 10n) !== null, "0 refused");
ok(v(999_999n, 10n ** 10n) !== null, "below MIN_BUY_LAMPORTS refused");
ok(v(1_000_000n, 10n ** 10n) === null, "MIN_BUY_LAMPORTS accepted");
ok(v(2_000_000_000n, 2_000_000_000n) !== null, "balance minus reserve enforced");
ok(v(1_964_000_000n, 2_000_000_000n) === null, "exactly balance - reserve accepted");
const curveMax = fb.firstBuyCurveMaxLamports(cfg);
ok(curveMax === 86_124_983_848n, "fresh-curve max useful = 86.124983848 SOL");
ok(curveMax !== null && v(curveMax + 1n, 10n ** 12n) !== null && v(curveMax, 10n ** 12n) === null, "curve max enforced");
ok(v(1_000_000n, null) !== null, "unreadable balance refused");
ok(fb.validateFirstBuy({ lamports: 1_000_000n, cfg: null, balanceLamports: 1n, reserveLamports: 0n }) !== null, "unreadable config refused");
ok(fb.fmtSol(1_485_588_309n) === "1.485588" && fb.fmtTokens(50_462_238_528_612n) === "50,462,238.52", "formatting");

console.log(`verify-first-buy: ${n} passed`);
