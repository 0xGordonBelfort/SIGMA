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

import { stripComments } from "./lib/strip-comments.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
/** ONE stripper for every gate — scripts/lib/strip-comments.mjs.
 *  The two-line regex each gate used to carry runs its BLOCK pass first, so a
 *  `//` comment containing the characters `/*` (a real one describes
 *  `/api/upload/*`) opened a phantom block that swallowed 29,684 of 35,271
 *  characters — and the checks reading that file went green because what they
 *  searched for could no longer be contradicted. Six copies had also drifted:
 *  some carried the `https://` guard, some did not, one gate stripped its
 *  Robinhood source and not its Solana one. */
/** Pass the PATH so Rust sources get Rust quoting — a lifetime is not a string. */
const strip = (src, p = "") => stripComments(src, p);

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
// ⚠️ AND ITS DENOMINATOR MUST BE HONEST. A cap of 0.5% of depth is only a bound
// while depth cannot be inflated by the caller — and spot reserveQuote can be,
// with same-transaction JIT liquidity, until 0.5% of it exceeds the vault's
// whole balance.
check(
  /uint256 spotDepth = ISigmaPoolFull\(p\)\.reserveQuote\(\);/.test(bigRed) &&
    /uint256 prevDepth = ISigmaPoolFull\(p\)\.reserveQuotePrevBlock\(\);/.test(bigRed) &&
    /uint256 depth = spotDepth < prevDepth \? spotDepth : prevDepth;/.test(bigRed),
  "and it is measured against the SMALLER of spot and pre-block depth"
);
{
  const poolSrc2 = strip(read("contracts/evm/SigmaPool.sol"));
  check(
    /function reserveQuotePrevBlock\(\) public view returns \(uint256\) \{[\s\S]{0,220}?block\.number == _lastTouchBlock \? _prevBlockReserveQuote : reserveQuote;/.test(poolSrc2),
    "the pool exposes pre-block depth, and a quiet block reports the live reserve"
  );
  check(
    (poolSrc2.match(/_touch\(\);/g) ?? []).length === 5,
    "and every mutating entrypoint snapshots before it writes (seed, both swaps, add, remove)"
  );
}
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

console.log("\n── C2b. The latch cannot be burned on a firing that buys nothing ──");
// The rails the Rust has had since it was written and the Solidity port left
// behind: MIN_BIGRED_POT_LAMPORTS (constants.rs) and `require!(deployed)`
// (lib.rs). These are SOURCE checks; the EXECUTION proof — dust fires, latch
// survives, real fire still works — is scripts/evm/harness-bigred-latch.mjs,
// which fails 10 checks against the pre-fix contract.
check(
  /uint16 public constant MIN_AUTO_FIRE_BPS_OF_DEPTH = MAX_FIRE_BPS_OF_DEPTH \/ 10;/.test(bigRed),
  "the AUTO minimum fill is DERIVED from the depth clamp, not a second magic number"
);
// SCOPED to fire()'s own body. This used to run against the whole file with a
// 400-char span between the _sizeFiring destructure and the latch — and there
// are TWO destructures (canAutoFire's and fire's), 550 stripped chars apart. A
// shorter comment in fire() would have started matching canAutoFire's sizing,
// so the check went vacuous exactly when fire() stopped sizing first.
const fireBody =
  bigRed.match(/function fire\(bool auto_, uint256 minTokensOut\) external nonReentrant \{[\s\S]*?\n    \}/)?.[0] ?? "";
check(fireBody.length > 0, "fire() was found, to scope the checks below to its own body");
check(
  /\(uint256 budget, uint256 minAutoFire\) = _sizeFiring\(p\);[\s\S]*?if \(autoFired\) revert AutoAlreadyFired\(\);/.test(
    fireBody
  ),
  "fire() sizes the firing BEFORE it reaches the latch"
);
check(
  /if \(!_autoFillIsReal\(budget, minAutoFire\)\) revert FireTooSmall\(\);[\s\S]{0,200}?autoFired = true;/.test(
    fireBody
  ),
  "and refuses a dust firing BEFORE arming it"
);

console.log("\n── C2c. The two legs must not share tokens ──");
check(
  /uint256 lpBuy = toLiquidity \/ 2;/.test(fireBody),
  "the liquidity leg buys its OWN token side (mirrors lp_buy_sol = liquidity_sol / 2)"
);
check(
  !/min\(bought, balance\)|bought < balance \? bought : balance/.test(fireBody),
  "and does NOT pair against the tokens the buyback leg just bought"
);
check(
  /uint256 expectedShares = ISigmaPoolFull\(p\)\.quoteAddLiquidity\(lpQuote, lpTokens\);/.test(fireBody) &&
    /addLiquidity\{value: lpQuote\}\(lpTokens, minShares\)/.test(fireBody),
  "the LP add carries a DERIVED minShares, not the literal 1"
);
check(
  /uint256 spent = balanceBefore - address\(this\)\.balance;/.test(fireBody),
  "and `spent` is the measured balance delta, not a sum of amounts offered"
);
{
  // The pool must own the minting rule, so a derived floor cannot drift from
  // the mint that executes.
  const poolSrc = strip(read("contracts/evm/SigmaPool.sol"));
  check(
    /minted = quoteAddLiquidity\(msg\.value, tokensIn\);/.test(poolSrc),
    "addLiquidity itself mints via quoteAddLiquidity — one rule, two callers"
  );
}
check(
  /if \(!ISigmaPoolFull\(pool_\)\.seeded\(\)\) revert WrongPool\(\);/.test(bigRed),
  "setPool requires a pool the launchpad actually SEEDED, not merely a matching one"
);
check(
  /if \(spent == 0\) revert FireTooSmall\(\);/.test(bigRed),
  "a firing that deploys nothing reverts, which rolls the latch back with it"
);
check(
  (bigRed.match(/_autoFillIsReal\(/g) ?? []).length === 3,
  "canAutoFire() and fire() share ONE floor — the UI cannot advertise a button that reverts",
  "expected the helper defined once and called from both"
);
{
  // The Rust's own rails must still be there. Both chains, or the parity claim
  // is only about the chain that happens to be checked.
  const rustConsts = strip(read("programs/sigma-launchpad-bigred/src/constants.rs"), ".rs");
  const rustLib = strip(read("programs/sigma-launchpad-bigred/src/lib.rs"), ".rs");
  check(
    /pub const MIN_BIGRED_POT_LAMPORTS: u64 = 10_000_000;/.test(rustConsts),
    "Solana still carries its own AUTO minimum pot (0.01 SOL)"
  );
  check(
    // Anchored on the AUTO arm specifically: `!auto_fired && threshold_met` is
    // the branch, and the floor must be inside it. A bare grep for the constant
    // would pass on the MANUAL arm's own floor and prove nothing.
    /let manual = if !auto_fired && threshold_met[\s\S]{0,300}?require!\(pot >= MIN_BIGRED_POT_LAMPORTS, LaunchpadError::BigRedUnderfunded\);[\s\S]{0,80}?false/.test(
      rustLib
    ),
    "and checks it on the AUTO branch, not just the manual one"
  );
  check(
    // The latch moved to the BigRedState sibling PDA (`auto_fired`) when the
    // four Big Red fields came off Market — see docs/market-layout-migration.md.
    // The property is unchanged: it is written only after a fire that deployed.
    /require!\(deployed, LaunchpadError::BigRedUnderfunded\);[\s\S]{0,400}?big_red_state\.auto_fired = true;/.test(
      rustLib
    ),
    "and still writes its latch only after a fire that deployed funds"
  );

  // ── THE FLOOR AND THE CLAMP MUST BE JOINTLY SATISFIABLE ──
  // `pot` is clamped to depth_cap = 0.5% of pool depth BEFORE the floor is
  // checked. With an ABSOLUTE 0.1 SOL manual floor those two contradict below
  // 20 SOL of depth: 0.5% of anything under 20 SOL is under 0.1 SOL, so `pot`
  // can never reach the floor however much the vault holds. Graduation seeds
  // 85 SOL so a fresh pool is fine — a pool that trades down past 20 SOL is not,
  // and the creator's accrued fees then sit behind a feature they paid for.
  check(
    /let manual_floor = MIN_BIGRED_MANUAL_REFIRE_LAMPORTS\.min\(depth_cap\);/.test(rustLib) &&
      /require!\(pot >= manual_floor, LaunchpadError::BigRedUnderfunded\);/.test(rustLib),
    "rust: the MANUAL floor is capped by the depth clamp, so both hold at every depth"
  );
  check(
    /require!\(pot >= MIN_BIGRED_POT_LAMPORTS, LaunchpadError::BigRedUnderfunded\);/.test(rustLib),
    "rust: and the AUTO floor stays ABSOLUTE — failing closed there keeps the latch armed"
  );
  {
    // Arithmetic, not prose: show the contradiction the old form had across the
    // whole depth range, and that the capped form has none.
    const LAM = 1_000_000_000n;
    const cap = (sol) => (sol * LAM * 50n) / 10_000n;
    let oldBroken = 0;
    let newBroken = 0;
    for (let sol = 1n; sol <= 200n; sol += 1n) {
      if (cap(sol) < 100_000_000n) oldBroken += 1;
      if (cap(sol) < (100_000_000n < cap(sol) ? 100_000_000n : cap(sol))) newBroken += 1;
    }
    check(
      oldBroken === 19,
      `the ABSOLUTE floor was unreachable at every depth below 20 SOL (${oldBroken} of 1..200)`
    );
    check(newBroken === 0, "and the capped floor is reachable at every depth");
  }
  {
    // The EVM side is relative-vs-relative by construction and so cannot take
    // this shape — asserted rather than assumed.
    const div = Number(
      (bigRed.match(/MIN_AUTO_FIRE_BPS_OF_DEPTH = MAX_FIRE_BPS_OF_DEPTH \/ (\d+)/) ?? [])[1] ?? 0
    );
    check(
      div >= 1,
      `evm: the AUTO floor is a FRACTION of the clamp (clamp/${div}), so it cannot exceed it`
    );
  }
}
// The floor moved into helpers when the legs were separated. Checking each
// half where it now lives, rather than widening a span until it matches again —
// a regex stretched to survive a refactor is how a check stops testing anything.
const derivedFloorBody =
  bigRed.match(/function _derivedFloor\(address p, uint256 quoteIn\) private view returns \(uint256\) \{[\s\S]*?\n    \}/)?.[0] ?? "";
const swapBody =
  bigRed.match(/function _swap\(address p, uint256 quoteIn, uint256 floor_\) private returns \(uint256 out\) \{[\s\S]*?\n    \}/)?.[0] ?? "";
check(
  /quoteSwapQuoteForToken\(quoteIn\)/.test(derivedFloorBody) &&
    /AUTO_MAX_SLIPPAGE_BPS/.test(derivedFloorBody),
  "the floor is DERIVED from the pool's own quote and a fixed band"
);
check(
  /swapQuoteForToken\{value: quoteIn\}\(floor_\)/.test(swapBody) &&
    /if \(out < floor_\) revert SlippageExceeded\(\);/.test(swapBody),
  "and every swap passes that floor to the pool AND re-checks the fill"
);
check(
  /_swap\(p, toBuy, auto_ \? _derivedFloor\(p, toBuy\) : minTokensOut\)/.test(fireBody),
  "an AUTO caller does not choose it — only the creator's manual press supplies one"
);
check(
  /_swap\(p, lpBuy, _derivedFloor\(p, lpBuy\)\)/.test(fireBody),
  "and the liquidity leg's buy is ALWAYS derived, whoever fired"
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

console.log("\n── C3b. Every asset the POOL holds has an exit too ──");
{
  const poolSrc = strip(read("contracts/evm/SigmaPool.sol"));
  const skimBody =
    poolSrc.match(/function skim\(\) external nonReentrant \{[\s\S]*?\n    \}/)?.[0] ?? "";
  check(skimBody.length > 0, "skim() exists — donated assets are not stranded");
  check(
    !/onlyLaunchpad|onlyAuthority|msg\.sender != /.test(skimBody),
    "and is PERMISSIONLESS, so the exit does not depend on an operator"
  );
  check(
    /uint256 quoteOwed = reserveQuote \+ totalClaimable;/.test(skimBody),
    "surplus is balance MINUS reserves AND open claims — without the second term it eats fees"
  );
  check(
    /uint256 tokenOwed = reserveToken \+ totalClaimableToken;/.test(skimBody),
    "the token side subtracts its own open claims for the same reason"
  );
  check(
    !/reserveQuote \+=|reserveToken \+=/.test(skimBody),
    "and it does NOT fold the surplus into the reserves, which would move the price"
  );
  check(
    /claimable\[treasury\] \+= surplusQuote;/.test(skimBody) &&
      /claimableToken\[treasury\] \+= surplusToken;/.test(skimBody),
    "both legs are PULL, not a push to an address this contract cannot verify"
  );
  check(
    /function claimTokens\(\) external nonReentrant/.test(poolSrc),
    "and the token side is actually withdrawable (claimTokens)"
  );
  // seed() and skim() BOTH credit surplus. If seed does not subtract what skim
  // may already have credited, the same wei is credited twice and the pool ends
  // up owing more than it holds — claim() then reverts with no partial path.
  check(
    /uint256 excessQuote = quoteBal - expectedQuote - owedQuote;/.test(poolSrc),
    "seed() subtracts already-credited claims from its surplus — skim may have run first"
  );
  // ── THE ENUMERATION, not a spot check ──
  // Two things must hold for the double-credit to be impossible, and both are
  // structural rather than arithmetic:
  //   1. skim() is the ONLY path that can credit before seed() runs. Every other
  //      mutating entrypoint gates on `seeded`, so none of them can.
  //   2. seed() subtracts what is already owed on BOTH legs.
  // Check (1) by requiring the gate on each entrypoint, because a future
  // entrypoint without one silently re-opens it.
  for (const fn of ["swapQuoteForToken", "swapTokenForQuote", "addLiquidity"]) {
    const body =
      poolSrc.match(new RegExp(`function ${fn}\\([\\s\\S]*?\\n    \\}`))?.[0] ?? "";
    check(
      /if \(!seeded\) revert NotSeeded\(\);/.test(body),
      `${fn}() cannot run before seed(), so it cannot credit before it either`
    );
  }
  // And exactly three sites may credit at all. A fourth added without thought
  // is how the enumeration above stops being true.
  check(
    (poolSrc.match(/totalClaimable \+=/g) ?? []).length === 3,
    "exactly three sites credit the ETH claim total (seed, skim, _routeFee)",
    `found ${(poolSrc.match(/totalClaimable \+=/g) ?? []).length}`
  );
  check(
    (poolSrc.match(/totalClaimableToken \+=/g) ?? []).length === 1,
    "and exactly one credits the token total (skim) — seed defers to it entirely"
  );
  check(
    /if \(quoteBal < expectedQuote \+ owedQuote \|\| tokenBal < expectedTokens \+ owedToken\)/.test(poolSrc),
    "and its delivery floor counts them too, so an inflated balance cannot pass it"
  );
  // The totals have to move with every credit and debit or they stop being
  // totals — and skim's subtraction is only honest while they are.
  check(
    (poolSrc.match(/totalClaimable \+=/g) ?? []).length >= 3 &&
      /totalClaimable -= amount;/.test(poolSrc),
    "totalClaimable is maintained on every credit AND on claim()"
  );
  check(
    /function removeLiquidity\(uint256 shareAmount, uint256 minQuoteOut, uint256 minTokensOut\)/.test(poolSrc) &&
      /if \(quoteOut < minQuoteOut \|\| tokensOut < minTokensOut\) revert SlippageExceeded\(\);/.test(poolSrc),
    "removeLiquidity carries min_sol_out / min_token_out, which the Rust has and the port did not"
  );
  const dexRs = strip(read("programs/sigma-dex/src/lib.rs"), ".rs");
  check(
    /require!\(sol_out >= min_sol_out && token_out >= min_token_out, DexError::SlippageExceeded\);/.test(dexRs),
    "and the Rust still enforces both, so this is parity rather than invention"
  );
}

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
// ⚠️ CHECK THE CALLERS, NOT THE DEFINITION.
// This grepped mintParam.ts for the 0x pattern and stopped — so the validator
// could keep telling the truth while every route ignored it. It did: a fifth
// [mint] route carried its own base58-only regex and served EMPTY for every
// Robinhood token. The definition being right is necessary and proves nothing.
const mintParam = strip(read("src/lib/launchpad/mintParam.ts"));
check(
  /0x\[0-9a-fA-F\]\{40\}/.test(mintParam),
  "the shared mint validator accepts a 0x EVM address"
);
{
  const routes = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (e.name === "route.ts" && rel.includes("[mint]")) routes.push(rel);
    }
  };
  walk("src/app/api");
  check(routes.length >= 5, `found ${routes.length} routes under a [mint] segment to check`);
  const base58Only = routes.filter((r) => /1-9A-HJ-NP-Za-km-z/.test(strip(read(r))));
  check(
    base58Only.length === 0,
    "and NO by-mint route hard-codes a base58-only mint, so Robinhood rows are reachable",
    `still base58-only: ${base58Only.join(", ")}`
  );
}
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
