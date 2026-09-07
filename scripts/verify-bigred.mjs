#!/usr/bin/env node
// Phases B, C and D asserted mechanically — the safety rails that were dropped
// once and must not be dropped again.
//
// ── WHY A GATE AND NOT A REVIEW ──
// The Rust→Solidity port lost the depth clamp and the auto latch the FIRST time
// it was written: the mechanism came across and the safety rails did not. Both
// were already solved in the Anchor program. A reading found them; a reading
// will not find them again next time, so they are checks now.
//
// Usage: node scripts/verify-bigred.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
/** `[^:]` guard so `https://` inside a string survives the strip. */
const strip = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

const bigRed = strip(read("contracts/evm/SigmaBigRed.sol"));
const curve = strip(read("contracts/evm/SigmaBondingCurve.sol"));
const pool = strip(read("contracts/evm/SigmaPool.sol"));
const form = strip(read("src/components/launchpad/LaunchCreateInline.tsx"));

console.log("\n── C1. The split comes from Big Red's OWN field ──");
check(
  /buybackBps:\s*bigRedButton\s*\?\s*bigRedBuybackBps\s*:\s*0/.test(form),
  "createLaunch is passed bigRedBuybackBps, not another feature's field"
);
check(
  !/buybackBps:[^\n]*revenuePctNum/.test(form),
  "it does NOT read revenuePctNum (the Tokenized Agent's revenue share)"
);
check(
  /setBigRedBuybackPct/.test(form),
  "the creator has a control for it — the value is immutable on chain"
);
check(
  /bigRedBuybackBps > 0 && bigRedBuybackBps <= 10_000/.test(form),
  "an out-of-range split is REFUSED, not rounded into something permanent"
);

console.log("\n── C2. The safety rails that were dropped once ──");
check(/MAX_FIRE_BPS_OF_DEPTH/.test(bigRed), "the depth clamp constant exists");
check(
  /depthCap[\s\S]{0,200}?if \(budget > depthCap\) budget = depthCap;/.test(bigRed),
  "and fire() actually clamps the budget to it"
);
check(/bool public autoFired/.test(bigRed), "the one-shot auto latch exists");
check(
  /if \(autoFired\) revert AutoAlreadyFired\(\);[\s\S]{0,200}?autoFired = true;/.test(bigRed),
  "and fire() checks AND sets it, so auto cannot repeat"
);
check(
  /if \(autoFired\) return false;/.test(bigRed),
  "canAutoFire() reports the latch, so the UI cannot offer a spent trigger"
);
check(
  /quoteSwapQuoteForToken\(toBuy\)[\s\S]{0,240}?AUTO_MAX_SLIPPAGE_BPS/.test(bigRed),
  "an AUTO caller does not choose the slippage floor — it is derived"
);
check(
  /bought = ISigmaPoolFull\(p\)\.swapQuoteForToken\{value: toBuy\}\(floor_\)/.test(bigRed),
  "and the derived floor is the one actually passed to the pool"
);

console.log("\n── C3. Every asset the vault holds has an exit ──");
for (const [fn, what] of [
  ["withdrawQuote", "ETH"],
  ["withdrawTokens", "tokens"],
  ["removeLiquidityToCreator", "LP shares"],
  ["claimFromPool", "pool fees"],
]) {
  check(new RegExp(`function ${fn}\\(`).test(bigRed), `${what} can be recovered (${fn})`);
}
check(
  /if \(pool != address\(0\)\) revert AlreadySet\(\);/.test(bigRed),
  "setPool is one-shot and says so with the right error"
);
check(
  /ISigmaPoolFull\(pool_\)\.token\(\) != token[\s\S]{0,160}?ISigmaPoolFull\(pool_\)\.launchpad\(\) != curve/.test(
    bigRed
  ),
  "setPool validates the pool is for THIS token and THIS launchpad"
);

console.log("\n── C4. The redirect survives graduation ──");
check(
  /ISigmaPool\(pool\)\.seed\(lpQuote, lpTokens, m\.bigRed == address\(0\) \? m\.creator : m\.bigRed\)/.test(
    curve
  ),
  "migrate hands the pool the market's creator-leg recipient"
);
check(
  /claimable\[creatorLegRecipient\] \+= creatorCut;/.test(pool),
  "and the pool pays that recipient, not an operator-supplied address"
);

console.log("\n── C5. The seed cannot be set by a donor ──");
check(
  /function seed\(uint256 expectedQuote, uint256 expectedTokens, address creatorLegRecipient_\)/.test(pool),
  "seed takes the amounts the launchpad actually sent"
);
check(
  /reserveQuote = quote;[\s\S]{0,80}?reserveToken = tokens;/.test(pool) &&
    /uint256 quote = expectedQuote;/.test(pool) &&
    // The TOKEN side too. Checking only the quote side left the other half of
    // the donation vector — a token transfer moves the opening ratio just as an
    // ETH one does, in the opposite direction.
    /uint256 tokens = expectedTokens;/.test(pool),
  "BOTH reserves come from those arguments, not from the contract's balance"
);
check(
  /tokenBal < expectedTokens/.test(pool),
  "and the token balance is checked as a floor, so an under-delivery fails loudly"
);
check(/lockedShares = minted;/.test(pool) && !/shares\[address\(this\)\]/.test(pool),
  "seed shares are BURNED — counted in totalShares, credited to no address");

console.log("\n── D. Chain-aware surfaces and the EVM record path ──");
const record = strip(read("src/app/api/launchpad/evm/record/route.ts"));
check(/verifyMarketOnChain/.test(record), "record verifies the market on chain");
check(/CREATOR_NOT_YOUR_WALLET/.test(record), "record proves the caller owns the creator wallet");
const mintParam = strip(read("src/lib/launchpad/mintParam.ts"));
check(
  /0x\[0-9a-fA-F\]\{40\}/.test(mintParam),
  "by-mint routes accept a 0x EVM address, so Robinhood rows are reachable"
);
for (const f of [
  "src/components/launchpad/TokenTradingView.tsx",
  "src/components/launchpad/TerminalTokenRow.tsx",
  "src/components/launchpad/DexScreener.tsx",
]) {
  check(/toFeeChain\(/.test(strip(read(f))), `${f.split("/").pop()} resolves fees per chain`);
}

console.log(
  failures === 0
    ? "\nBig Red, the seed, and the chain-aware surfaces all hold.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
