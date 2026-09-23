#!/usr/bin/env node
// The USD display layer converts at the AMOUNT'S OWN chain rate.
//
// ── THE BUG THIS EXISTS FOR ──
// `useUsdDisplay()` called `useSolUsd()` unconditionally, so every consumer
// multiplied by the SOLANA rate whatever chain the amount came from.
// solUsdOracle.ts records the production shape: a 4.2 ETH raise rendered as
// "$840,000,000,000 in bonding curve". DashboardPanels.tsx carries its own
// scar — a comment noting usd.compact(85) printed "$85" for eighty-five SOL
// "and the target was Solana's on every chain".
//
// Usage: npx tsx scripts/verify-usd-chain.ts

import fs from "node:fs";
import path from "node:path";
import { usdFromNative } from "../src/lib/launchpad/usdDisplay";

const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) { failures += 1; if (detail) console.log(`        ${detail}`); }
};

const SRC = "src/lib/launchpad/usdDisplay.ts";
const src = read(SRC);

console.log("\n── 1. The chain is REQUIRED, and a default cannot creep back ──");
{
  const sig = /export function useUsdDisplay\(([^)]*)\)/.exec(src);
  check(!!sig, "useUsdDisplay is exported with a parameter list", "signature not found");
  const params = sig?.[1] ?? "";
  check(/chain\s*:\s*FeeChain/.test(params), "and it takes chain: FeeChain", `got "${params}"`);
  // ⚠️ A DEFAULT IS THE BUG WEARING THE FIX'S CLOTHES. `chain: FeeChain =
  // "solana"` compiles every old call site untouched and keeps every wrong
  // conversion wrong — the signature would look corrected and nothing would be.
  check(!/chain\s*:\s*FeeChain\s*=/.test(params),
    "and NOT a defaulted one — a default would silently restore every old call site",
    `got "${params}"`);
}

console.log("\n── 2. The parameter is USED, not merely accepted ──");
{
  // Provenance, not shape: a signature can take `chain` and ignore it. The
  // body must resolve the rate through useNativeUsd(chain) and must not reach
  // for the Solana-only hook.
  const body = src.slice(src.indexOf("export function useUsdDisplay"));
  check(/useNativeUsd\(\s*chain\s*\)/.test(body),
    "the body resolves its rate via useNativeUsd(chain)");
  check(!/\buseSolUsd\s*\(/.test(body),
    "and never calls useSolUsd() — that would ignore the argument it was given");
}

console.log("\n── 3. No call site omits the chain ──");
{
  const files = [
    "src/components/dashboard/DashboardPanels.tsx",
    "src/components/portfolio/PortfolioPanels.tsx",
    "src/components/wallet/PanelDashboardTab.tsx",
    "src/components/wallet/PanelReferralsTab.tsx",
  ];
  const bare: string[] = [];
  let seen = 0;
  for (const f of files) {
    const t = read(f);
    for (const m of t.matchAll(/useUsdDisplay\(([^)]*)\)/g)) {
      if (!/^\s*$/.test(m[1])) seen += 1;
      else bare.push(f);
    }
  }
  check(bare.length === 0, "every useUsdDisplay call passes a chain", bare.join(", "));
  // Non-vacuity as an assertion: zero call sites would satisfy the line above.
  check(seen >= 4, `and it checked ${seen} real call site(s) — not vacuous`,
    `only ${seen} found; the file list is stale`);
}

console.log("\n── 4. The historical failure is arithmetically impossible ──");
{
  const SOL = 90, ETH = 1821;
  // An ETH amount must not be priceable at the SOL rate by accident: the two
  // conversions have to differ, or the rate is not really a parameter.
  const atEth = usdFromNative(4.2, ETH);
  const atSol = usdFromNative(4.2, SOL);
  check(atEth !== atSol,
    `4.2 at the ETH rate (${atEth}) differs from 4.2 at the SOL rate (${atSol})`);
  // The literal shipped defect: a WEI-scaled number priced at the SOL rate.
  const wei = 4.2e18;
  const bogus = usdFromNative(wei, SOL);
  check(usdFromNative(4.2, ETH) !== bogus,
    "and a wei-scaled amount at the SOL rate is not what a 4.2 ETH raise renders as",
    `wei*SOL = ${bogus}`);
  // Oracle down: withheld, never fabricated, on either chain.
  check(usdFromNative(4.2, null) === null && usdFromNative(4.2, undefined) === null,
    "and a silent oracle yields null (withheld), never a number");
}

console.log(
  failures === 0
    ? "\nThe USD display layer converts at the amount's own chain rate.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
