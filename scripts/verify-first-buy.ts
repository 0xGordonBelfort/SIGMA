// verify-first-buy — the Create modal's first-buy math (src/lib/launchpad/
// firstBuy.ts) against the program's pins in curve.rs
// `creator_atomic_buy_pays_exactly_trade_fee_and_zero_snipe`.
//
// Usage: npm run verify:first-buy   (tsx; no chain, no RPC)

import assert from "node:assert/strict";
import * as fb from "../src/lib/launchpad/firstBuy";
import * as pf from "../src/lib/priorityFee";
import * as sm from "../src/lib/launchpad/sniperMode";
import { ATOMIC_CREATE_BUY_COMPUTE_UNITS } from "../src/lib/solana/atomicLaunch";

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

// ── The priority fee is the budget, not limit/200k times it ──
// A 0.003 SOL budget on the atomic launch: the price is spread over the real
// limit, so price × limit is the budget (the old 200k assumption charged
// limit/200k times it). The limit is READ from atomicLaunch.ts, never restated:
// 450k since 2026-11-06 (measured worst 297,371 CU), 900k before.
const ATOMIC_CU = ATOMIC_CREATE_BUY_COMPUTE_UNITS;
ok(ATOMIC_CU === 450_000, `the atomic launch requests 450k CU (got ${ATOMIC_CU})`);
const exactCfg = { level: "turbo" as const, mode: "exactFee" as const, maxCapSol: 0.01, exactFeeSol: 0.003 };
const capCfg = { level: "ultra" as const, mode: "maxCap" as const, maxCapSol: 0.003, exactFeeSol: 0 };
const exactPrice = pf.getComputeUnitPriceMicroLamports(exactCfg, ATOMIC_CU);
const capPrice = pf.getComputeUnitPriceMicroLamports(capCfg, ATOMIC_CU);
const exactFee = fb.executionFeeLamports({ computeUnitPriceMicroLamports: exactPrice, tipLamports: 0 }, ATOMIC_CU, 1) - 5_000n;
const capFee = fb.executionFeeLamports({ computeUnitPriceMicroLamports: capPrice, tipLamports: 0 }, ATOMIC_CU, 1) - 5_000n;
ok(exactFee === 3_000_000n, `exactFee 0.003 SOL at ${ATOMIC_CU} CU pays 0.003 SOL (got ${exactFee})`);
// maxCap: the tier's price, capped so price × limit never passes the cap.
// Ultra's 1,000,000 µL/CU × 450k = 0.00045 SOL is under a 0.003 cap, so it is
// charged as is (it was 0.0009 at 900k — the limit is what that mode pays
// for); a 0.0003 cap binds and is honored exactly.
ok(capFee === 450_000n, `maxCap: ultra's tier price under a 0.003 cap at ${ATOMIC_CU} CU (got ${capFee})`);
const tightPrice = pf.getComputeUnitPriceMicroLamports({ ...capCfg, maxCapSol: 0.0003 }, ATOMIC_CU);
const tightFee = fb.executionFeeLamports({ computeUnitPriceMicroLamports: tightPrice, tipLamports: 0 }, ATOMIC_CU, 1) - 5_000n;
ok(tightFee <= 300_000n && tightFee >= 299_000n, `maxCap 0.0003 SOL at ${ATOMIC_CU} CU stays within the cap (got ${tightFee})`);
const oldPrice = pf.getComputeUnitPriceMicroLamports({ ...capCfg, maxCapSol: 0.0005 });
ok(BigInt(oldPrice) * 900_000n / 1_000_000n === 900_000n, "the old 200k pricing charged 0.0009 SOL against a 0.0005 cap at 900k (the bug)");
ok(pf.getComputeUnitPriceMicroLamports(exactCfg) === 15_000_000, "no limit given ⇒ the 200k assumption, unchanged");
ok(sm.priorityFeeSolToMicroLamportsPerCu(0.003, ATOMIC_CU) === exactPrice, "per-trade override spreads over the same limit");
ok(sm.priorityFeeSolToMicroLamportsPerCu(0.003) === 15_000_000, "per-trade override without a limit, unchanged");
ok(sm.priorityFeeSolToMicroLamportsPerCu(0, ATOMIC_CU) === 1, "a 0 budget floors at 1 µLamport/CU");

// ── One transaction's cost: priority (ceil) + tip + 5,000 per signature ──
ok(fb.executionFeeLamports({ computeUnitPriceMicroLamports: 1, tipLamports: 0 }, ATOMIC_CU) === 1n + 10_000n, `1 µL × ${ATOMIC_CU} rounds up to 1 lamport, + 2 signatures`);
ok(fb.executionFeeLamports({ computeUnitPriceMicroLamports: exactPrice, tipLamports: 1_000_000 }, ATOMIC_CU) === 3_000_000n + 1_000_000n + 10_000n, "tip and both signatures counted");

const launchFee = fb.executionFeeLamports({ computeUnitPriceMicroLamports: exactPrice, tipLamports: 0 }, ATOMIC_CU);
const reserve = fb.createReserveLamports(launchFee);
ok(reserve === 33_010_000n, `reserve = 0.03 rent estimate + ONE launch tx (0.003 priority + 2 signatures) (got ${reserve})`);
ok(fb.createReserveLamports(-1n) === 30_000_000n, "a negative fee never lowers the rent reserve");
const v = (l: bigint, bal: bigint | null) =>
  fb.validateFirstBuy({ lamports: l, cfg, balanceLamports: bal, reserveLamports: reserve });
ok(v(0n, 10n ** 10n) !== null, "0 refused");
ok(v(999_999n, 10n ** 10n) !== null, "below MIN_BUY_LAMPORTS refused");
ok(v(1_000_000n, 10n ** 10n) === null, "MIN_BUY_LAMPORTS accepted");
ok(v(2_000_000_000n, 2_000_000_000n) !== null, "balance minus reserve enforced");
ok(v(1_966_990_000n, 2_000_000_000n) === null, "exactly balance - reserve accepted");
ok(v(1_966_990_001n, 2_000_000_000n) !== null, "one lamport past balance - reserve refused");
const curveMax = fb.firstBuyCurveMaxLamports(cfg);
ok(curveMax === 86_124_983_848n, "fresh-curve max useful = 86.124983848 SOL");
ok(curveMax !== null && v(curveMax + 1n, 10n ** 12n) !== null && v(curveMax, 10n ** 12n) === null, "curve max enforced");
ok(v(1_000_000n, null) !== null, "unreadable balance refused");
ok(fb.validateFirstBuy({ lamports: 1_000_000n, cfg: null, balanceLamports: 1n, reserveLamports: 0n }) !== null, "unreadable config refused");
ok(fb.fmtSol(1_485_588_309n) === "1.485588" && fb.fmtTokens(50_462_238_528_612n) === "50,462,238.52", "formatting");

console.log(`verify-first-buy: ${n} passed`);
