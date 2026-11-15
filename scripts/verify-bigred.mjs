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
import { readBigRed, bigRedPath } from "./lib/bigred-source.mjs";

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
// ⚠️ STAGE 4 (2026-11-06): THE BUY AND ADD BODIES MOVED. SigmaPool became
// quote-generic: `swapQuoteForToken` (ETH) and `swapExactQuoteForToken`
// (ERC-20) both delegate to `_swapQuoteIn`, and `addLiquidity` /
// `addLiquidityWithQuote` to `_addLiquidity`, so the body every check below
// pins is the PRIVATE one. `bodyOf` maps a public name to the body that
// executes; section C0 proves every public twin is a pure delegation (a quote
// check and the call, nothing else), so no entry point can route around a
// pinned body.
const POOL_EXEC = { swapQuoteForToken: "_swapQuoteIn", addLiquidity: "_addLiquidity" };
const bodyOf = (src, fn) =>
  src.match(new RegExp(`function ${POOL_EXEC[fn] ?? fn}\\([\\s\\S]*?\\n    \\}`))?.[0] ?? "";
{
  const DELEGATES = [
    ["swapQuoteForToken", /^\s*if \(quote != address\(0\)\) revert QuoteMismatch\(\);\s*out = _swapQuoteIn\(msg\.value, minTokensOut, deadline\);\s*$/],
    ["swapExactQuoteForToken", /^\s*if \(quote == address\(0\)\) revert QuoteMismatch\(\);\s*out = _swapQuoteIn\(quoteIn, minTokensOut, deadline\);\s*$/],
    ["addLiquidity", /^\s*if \(quote != address\(0\)\) revert QuoteMismatch\(\);\s*minted = _addLiquidity\(msg\.value, tokensIn, minShares, deadline\);\s*$/],
    ["addLiquidityWithQuote", /^\s*if \(quote == address\(0\)\) revert QuoteMismatch\(\);\s*minted = _addLiquidity\(quoteIn, tokensIn, minShares, deadline\);\s*$/],
  ];
  console.log("\n── C0. The pool's quote twins are pure delegations to the pinned bodies ──");
  for (const [fn, shape] of DELEGATES) {
    const inner = pool.match(new RegExp(`function ${fn}\\([^{]*\\{([\\s\\S]*?)\\n    \\}`))?.[1] ?? "";
    check(inner.length > 0 && shape.test(inner), `${fn} is a quote check plus the shared body, nothing else`);
    // The shared bodies take no lock of their own: each twin must hold it, or
    // an ERC-777-style quote's pull hook re-enters mid-body.
    check(
      new RegExp(`function ${fn}\\([^)]*\\)[^{]*\\bnonReentrant\\b[^{]*\\{`).test(pool),
      `  and ${fn} holds the pool's reentrancy lock`
    );
  }
  for (const fn of ["_swapQuoteIn", "_addLiquidity"]) {
    check(new RegExp(`function ${fn}\\([^)]*\\)\\s*private`).test(pool), `${fn} is private: only the twins reach it`);
  }
}
const form = strip(read("src/components/launchpad/LaunchCreateInline.tsx"));

console.log("\n── C1. The split comes from Big Red's OWN field ──");
// ⚠️ EVERY CHECK HERE USED TO READ THE CALL SITE AND NEVER THE DEFINITION, so
// all four survived mutations that change what the creator's permanent on-chain
// split actually is. The value becomes SigmaBigRed's `immutable buybackBps` —
// no setter, no migration — so a wrong one is wrong for the life of the market.
// Each check below now binds the thing its message claims.
check(
  /buybackBps:\s*bigRedButton\s*\?\s*bigRedBuybackBps\s*:\s*0/.test(form),
  "createLaunch is passed bigRedBuybackBps, not another feature's field"
);
// The DEFINITION, not just the call site. `bigRedBuybackBps` could be redefined
// one screen earlier as `Math.round(revenuePctNum * 100)` — the Tokenized
// Agent's revenue share — and the old call-site-only check stayed green while
// the creator's 100% silently became the agent's 30%.
check(
  /const bigRedBuybackBps = Math\.round\(Number\(bigRedBuybackPct\) \* 100\);/.test(form),
  "and bigRedBuybackBps is DEFINED from bigRedBuybackPct, not from another field"
);
check(
  !/buybackBps:[^\n]*revenuePctNum/.test(form),
  "it does NOT read revenuePctNum at the call site either"
);
// A CONTROL, not an identifier. `/setBigRedBuybackPct/` was satisfied by the
// useState destructure alone, so deleting the entire slider JSX left the check
// green — and every market would ship the "100" default that no creator was
// ever shown. tsconfig sets no noUnusedLocals, so tsc would not notice either.
check(
  /type="range"[\s\S]{0,200}value=\{bigRedBuybackPct\}/.test(form) &&
    /onChange=\{\(e\) => setBigRedBuybackPct\(e\.target\.value\)\}/.test(form),
  "the creator has a real CONTROL bound to it, not just a setter that exists"
);
check(
  /\{bigRedBuybackPct\}%/.test(form),
  "and a readout, so the value they are agreeing to is on screen"
);
// ⚠️ THE READOUT MUST ACTUALLY UPDATE. The slider and its readout live inside
// the `previewNode` useMemo, whose dep array omitted bigRedBuybackPct — so the
// memo returned the same element object, the rail kept the stale node, and the
// label froze while the thumb moved. The creator saw 100% and got the immutable
// split they had dragged to. Computed, not listed: a hand-typed list is what
// was wrong in the first place.
{
  const raw = read("src/components/launchpad/LaunchCreateInline.tsx").split("\n");
  const memoStart = raw.findIndex((l) => l.includes("const previewNode = useMemo("));
  const depsStart = raw.findIndex((l, i) => i > memoStart && /^\s{4}\[\s*$/.test(l));
  const depsEnd = raw.findIndex((l, i) => i > depsStart && /^\s{4}\]$/.test(l));
  check(
    memoStart > 0 && depsStart > memoStart && depsEnd > depsStart,
    "the previewNode memo and its dep array are locatable",
    "if not, every check below passes vacuously"
  );
  const body = raw.slice(memoStart, depsStart).join("\n");
  const deps = new Set(
    raw
      .slice(depsStart + 1, depsEnd)
      .map((l) => l.trim().replace(/,$/, ""))
      .filter((l) => /^[A-Za-z_$][\w$]*$/.test(l))
  );
  const stateNames = new Set(
    [...read("src/components/launchpad/LaunchCreateInline.tsx").matchAll(
      /const \[(\w+), set\w+\] = useState/g
    )].map((m) => m[1])
  );
  const usedInBody = new Set([...body.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)].map((m) => m[1]));
  const missing = [...stateNames].filter((n) => usedInBody.has(n) && !deps.has(n)).sort();
  check(
    deps.size > 5 && stateNames.size > 5,
    `the dep/state scan found something to compare (${deps.size} deps, ${stateNames.size} state values)`
  );
  check(
    missing.length === 0,
    "every state value the preview RENDERS is in its dep array — no frozen readouts",
    missing.length ? `missing: ${missing.join(", ")}` : undefined
  );
}
// The GUARD, including its negation and its early return. The old regex matched
// only the boolean expression, so deleting `return;` (error shown, launch
// proceeds anyway) or deleting the `!` (valid splits refused, invalid ones sent)
// both left the matched substring byte-identical and the check green.
// The bounds are the product's 20–80 slider (spec §1.3 / D5), NAMED from
// programs.ts so the form and the chain builder cannot drift apart. The names
// are pinned here and their declarations right after, because a regex on the
// names alone would stay green if someone redefined MIN as 0.
check(
  /if \(bigRedButton && !\(bigRedBuybackBps >= BIG_RED_BUYBACK_BPS_MIN && bigRedBuybackBps <= BIG_RED_BUYBACK_BPS_MAX\)\) \{\s*setError\([^)]*\);\s*return;\s*\}/.test(
    form
  ),
  "an out-of-range split is REFUSED — negation, error and early return all present"
);
const programsTs = strip(read("src/lib/solana/programs.ts"));
check(
  /export const BIG_RED_BUYBACK_BPS_MIN = 2_000;/.test(programsTs) &&
    /export const BIG_RED_BUYBACK_BPS_MAX = 8_000;/.test(programsTs),
  "and the bounds the guard names are DECLARED as the 20–80 slider (2_000 / 8_000)"
);

console.log("\n── C1b. The EVM trigger is signed in the MARKET'S quote units ──");
// `autoTriggerMarketCap` is immutable and the vault compares it against
// marketCapQuote() in quote BASE units — wei on native ETH, 1e-6 on a 6-decimal
// stable. The same USD target is 1e12 apart between the two, and a trigger
// computed for one quote and signed into a market in another never arms or arms
// at the thinnest depth there will ever be. Each check binds one link of the
// chain: the conversion, the screen's use of it, and the signer's refusal.
const triggerTs = strip(read("src/lib/evm/bigRedTrigger.ts"));
const evmLaunchTs = strip(read("src/lib/evm/useEvmLaunch.ts"));
check(
  /BigInt\(targetMcapUsd\)\s*\*\s*10n\s*\*\*\s*BigInt\(quote\.decimals\)\s*\*\s*BigInt\(MICROS\)\)\s*\/\s*usdMicros/.test(triggerTs),
  "the conversion scales by the QUOTE'S OWN decimals and divides by the quote's own USD price"
);
check(
  /if \(quote\.usdFeed === "assumed-dollar"\) return 1;/.test(triggerTs) &&
    /return quoteUsd != null && Number\.isFinite\(quoteUsd\) && quoteUsd > 0 \? quoteUsd : null;/.test(triggerTs),
  "only a dollar-pegged quote skips the rate; any other quote with no live rate gets none (fail closed)"
);
check(
  /if \(raw === 0n\)\s*\{\s*return \{ ok: false/.test(triggerTs),
  "a target that rounds to 0 is REFUSED — 0 on chain means Manual"
);
check(
  /return \{ ok: true, trigger: \{ quoteKey: quote\.key, raw \} \};/.test(triggerTs),
  "the result carries the quote key it was computed for"
);
check(
  /const evmMarketQuote: QuoteAsset \| null = isRobinhood \? quoteAssetByKey\(quoteAssetKey\) : null;/.test(form) &&
    /evmBigRedTriggerRaw\(\{\s*quote: evmMarketQuote,\s*targetMcapUsd: bigRedTargetNum,\s*quoteUsd: evmQuoteUsdPrice\(\s*evmMarketQuote,\s*evmMarketQuote\.class === "native" \? readFreshNativeUsdSync\("robinhood"\) : null\s*\),?\s*\}\)/.test(form),
  "the SIGNED conversion uses the MARKET'S quote and a FRESH Robinhood (ETH/USD) rate read at submit"
);
// The display hook keeps its last good price through an oracle outage. That is
// right for a label and wrong for a constructor argument with no setter.
const usdHookTs = strip(read("src/lib/launchpad/useSolUsd.ts"));
check(
  /export const IMMUTABLE_RATE_MAX_AGE_MS = 2 \* REFRESH_MS;/.test(usdHookTs) &&
    /return c\.price !== null && Date\.now\(\) - c\.fetchedAt < maxAgeMs \? c\.price : null;/.test(usdHookTs),
  "and that read returns NULL for a rate older than two refresh windows — a stale rate is refused, not signed"
);
check(
  /const \{ price: createEthUsd \} = useNativeUsd\("robinhood"\);/.test(form) &&
    /evmQuoteUsdPrice\(evmMarketQuote, evmMarketQuote\.class === "native" \? createEthUsd : null\)/.test(form),
  "the preview reads the ROBINHOOD (ETH/USD) rate too, never the SOL one"
);
check(
  /autoTrigger: bigRedButton && bigRedMode === "TARGET_MCAP" \? bigRedTrigger : null,/.test(form) &&
    /quoteKey: quoteAssetKey,/.test(form) &&
    !/autoTriggerMcapWei/.test(form + evmLaunchTs),
  "the screen sends that trigger with the market's quote key — no wei-named or hardcoded trigger left"
);
check(
  /if \(!t\.ok\)\s*\{\s*setError\([\s\S]{0,120}\);\s*return;\s*\}/.test(form),
  "a target that cannot be converted is REFUSED at submit, not signed as Manual"
);
check(
  /if \(bigRed\.autoTrigger && bigRed\.autoTrigger\.quoteKey !== a\.quoteKey\)\s*\{\s*throw new EvmLaunchError\(/.test(evmLaunchTs) &&
    /if \(a\.quoteKey !== NATIVE_QUOTE_KEY\)\s*\{\s*throw new EvmLaunchError\(/.test(evmLaunchTs) &&
    // The refusal is only as good as what "native" means: pin the key itself.
    /const NATIVE_QUOTE_KEY = "robinhood:native";/.test(evmLaunchTs),
  "the signer refuses a trigger in another quote's units, and a non-native quote on the native-only curve"
);
check(
  /const autoTriggerRaw = bigRed\.buybackBps > 0 && bigRed\.autoTrigger \? bigRed\.autoTrigger\.raw : 0n;/.test(evmLaunchTs) &&
    /bigRed\.buybackBps,\s*autoTriggerRaw,\s*\]/.test(evmLaunchTs),
  "and what it encodes as autoTriggerMarketCap IS that checked trigger"
);

console.log("\n── C1c. The EVM keeper: auto-only, sized by the contract, never wasteful ──");
// scripts/evm/bigred-keeper.ts + src/lib/evm/bigRedKeeper.ts. Each check names
// a defect that was real on the fork or in review before it was fixed.
const keeperLib = strip(read("src/lib/evm/bigRedKeeper.ts"));
const keeperCli = strip(read("scripts/evm/bigred-keeper.ts"));
check(
  /sendWithMargin\(client, wallet, p\.vault, "fire", \[true, 0n\]\)/.test(keeperLib) && !/"fire", \[false/.test(keeperLib + keeperCli),
  "the keeper only ever sends fire(true, 0) — the AUTO path; manual firing stays the creator's"
);
check(
  /await client\.estimateContractGas\(call\)/.test(keeperLib) && !/client\.estimateGas\(/.test(keeperLib),
  "gas is estimated with estimateContractGas (estimateGas priced an EMPTY call and every fire ran out of gas)"
);
check(
  /await client\.simulateContract\(call\)/.test(keeperLib),
  "every send is simulated first, so a refusal costs nothing"
);
check(
  /if \(await at<boolean>\(vault, KEEPER_VAULT_ABI, "canAutoFire"\)\) return \{ \.\.\.read, status: "READY" \};/.test(keeperLib),
  "READY is the vault's OWN canAutoFire() — the keeper never decides a firing is due by itself"
);
check(
  /if \(depth === 0n\) return \{ \.\.\.read, status: "NO_PRIOR_BLOCK_DEPTH" \};/.test(keeperLib),
  "a vault with no prior-block depth (its pool's seed block) is skipped, not tried"
);
check(
  /if \(budgetSwept === 0n \|\| budgetSwept < floor \|\| \(budgetSwept \* BigInt\(buybackBps\)\) \/ BPS === 0n\)/.test(keeperLib),
  "no sweep is paid for when even the swept budget cannot clear the contract's auto floor"
);
check(
  /if \(budgetSwept > budgetNow\) return \{ \.\.\.read, status: "NEEDS_SWEEP" \};/.test(keeperLib) &&
    keeperLib.indexOf('status: "NEEDS_SWEEP"') < keeperLib.indexOf('status: "READY" }'),
  "the one-shot is never spent on a smaller balance than a sweep would give (sweep is decided BEFORE ready)"
);
check(
  /opts\.onFound\(v\);\s*\}\s*from = to \+ 1n;\s*cursors\.set\(s\.address, from\);/.test(keeperLib),
  "discovery hands each vault on BEFORE its cursor moves past it"
);
check(
  /fs\.statSync\(raw\)\.isFile\(\)/.test(keeperCli) && !/readFileSync\(raw, "utf8"\)\.trim\(\)\) as Hex/.test(keeperCli) &&
    !/BIGRED_EVM_KEEPER_PRIVATE_KEY[^\n]*\$\{raw\}/.test(keeperCli),
  "the hot key never reaches an error message (a non-path value is not handed to readFileSync)"
);
check(
  !/EVM_DEPLOYER_PRIVATE_KEY\s*\?\?|process\.env\.EVM_DEPLOYER_PRIVATE_KEY/.test(keeperCli),
  "and there is no fallback to the deployer's key"
);
check(
  /if \(process\.env\.BIGRED_EVM_KEEPER_ENABLED !== "1"\)/.test(keeperCli) && /--interval without --execute/.test(keeperCli),
  "the sidecar loop is opt-in and refuses to run as a dry-run that looks alive"
);
check(
  /const wait = strike\(vault\);/.test(keeperCli) && /swept, then:[^\n]*backing off \$\{strike\(vault\)\}/.test(keeperCli),
  "a failed send, and a sweep that did not lead to a fire, back the vault off instead of retrying every pass"
);
check(
  /instanceof WaitForTransactionReceiptTimeoutError/.test(keeperCli) && /still pending — not re-sending/.test(keeperCli),
  "a receipt timeout is tracked as in-flight, never re-sent and never counted as a failure"
);

console.log("\n── C2. The safety rails that were dropped once ──");
// Bare `/MAX_FIRE_BPS_OF_DEPTH/` could not fail while C2b's check pins the
// literal declaration `... = MAX_FIRE_BPS_OF_DEPTH / 10;`, which CONTAINS it —
// so it added no discrimination while its message read like coverage of the
// clamp. Pin the DECLARATION and its value instead.
check(
  /uint16 public constant MAX_FIRE_BPS_OF_DEPTH = 50;/.test(bigRed),
  "the depth clamp constant is declared, at 0.50% of depth"
);
// ⚠️ AND ITS DENOMINATOR MUST BE HONEST. A cap of 0.5% of depth is only a bound
// while depth cannot be inflated by the caller — and spot reserveQuote can be,
// with same-transaction JIT liquidity, until 0.5% of it exceeds the vault's
// whole balance.
// ⚠️ min(spot, prevBlock) WAS NOT ENOUGH, AND THIS CHECK USED TO PIN IT.
// The pre-block snapshot is refreshed to the END of the previous block, so JIT
// depth added ONE BLOCK EARLIER is laundered straight into the "honest"
// denominator — measured at 94.76x the organic cap, with the vault spending its
// entire balance on a permissionless AUTO firing. The old comment ("cannot be
// moved by anything inside this block") was true and irrelevant: the depth did
// not have to be moved, only waited out.
check(
  /uint256 depth = ISigmaPoolFull\(p\)\.reserveQuoteForSizeBound\(\);/.test(bigRed),
  "the bound is taken from the pool's MATURITY-AWARE depth, not from spot or one block back"
);
check(
  !/uint256 depth = spotDepth < prevDepth \? spotDepth : prevDepth;/.test(bigRed),
  "and the one-block-only min() is gone — it is the thing that was evadable"
);
{
  const poolSrc4 = strip(read("contracts/evm/SigmaPool.sol"));
  check(
    /function reserveQuoteForSizeBound\(\) public view returns \(uint256\)/.test(poolSrc4),
    "the pool exposes it"
  );
  const boundBody =
    poolSrc4.match(/function reserveQuoteForSizeBound\(\)[\s\S]*?\n    \}/)?.[0] ?? "";
  check(boundBody.length > 0, "  and its body was found, to scope the checks below");
  // All three terms must be MINIMA, or the bound could be raised rather than
  // only lowered.
  check(
    /uint256 depth = reserveQuote;/.test(boundBody) &&
      /if \(prev < depth\) depth = prev;/.test(boundBody) &&
      /if \(_preAddReserveQuote < depth\) depth = _preAddReserveQuote;/.test(boundBody),
    "  and every term is a MINIMUM — it can only shrink the cap, never raise it"
  );
  check(
    /block\.number - _lastAddBlock < LIQUIDITY_MATURITY_BLOCKS/.test(boundBody),
    "  and immature liquidity is excluded by BLOCK AGE, not by a flag someone sets"
  );
  check(
    /uint256 public constant LIQUIDITY_MATURITY_BLOCKS = 600;/.test(poolSrc4),
    "  with the maturity window pinned (600 blocks ~ 60s at 0.1009 s/block)"
  );
  // Tranche laundering: a second add must not inherit the first tranche's depth
  // as its "pre-add" figure.
  const addBody = bodyOf(poolSrc4, "addLiquidity");
  check(
    /_preAddReserveQuote < preAdd\s*\)\s*\{\s*preAdd = _preAddReserveQuote;/.test(addBody),
    "  and a split add keeps the OLDER, lower pre-add figure — tranches cannot launder it"
  );
  // ⚠️ -1 IS LESS THAN EVERY INDEX. Deleting the snapshot write made indexOf
  // return -1, and `-1 < anything` printed OK under "the snapshot is taken
  // BEFORE the reserve grows" — the check protecting the write was satisfied by
  // its absence, while `_preAddReserveQuote` stayed 0 and clamped every firing
  // to nothing for 600 blocks after each add. Both must be present, in order.
  const snapAt = addBody.indexOf("_preAddReserveQuote = preAdd;");
  const growAt = addBody.indexOf("reserveQuote += quoteUsed;");
  check(
    snapAt >= 0 && growAt >= 0 && snapAt < growAt,
    "  and the snapshot is taken BEFORE the reserve grows",
    `snapshot write at ${snapAt}, reserve growth at ${growAt}`
  );
  // ⚠️ AND THE RESTART. Every check above reads the CARRY branch. Nothing read
  // the else branch, which snapshotted the LIVE reserve — the expiring chain's
  // tranches included — so depth added one block before a restart counted as
  // mature at the restart. The restart must subtract what the chain added while
  // its newest addition is still maturing, and a withdrawal must take a
  // provider's own tranche back out. BY SOURCE; harness-bigred-latch §5 and §6
  // execute both.
  check(
    /_preAddBlock != 0 && block\.number - _lastAddBlock < LIQUIDITY_MATURITY_BLOCKS\s*\?\s*_chainAddedQuote\s*:\s*0;\s*preAdd = preAdd > immature \? preAdd - immature : 0;/.test(addBody),
    "  and a chain RESTART subtracts the expiring chain's still-maturing tranches"
  );
  check(
    /_chainAddedQuote \+= quoteUsed;/.test(addBody) && /_chainAddedBy\[msg\.sender\] \+= quoteUsed;/.test(addBody),
    "  and every add is counted into that total, and into its provider's share of it"
  );
  const removeBody = poolSrc4.match(/function removeLiquidity\([\s\S]*?\n    \}/)?.[0] ?? "";
  check(
    /_chainAddedQuote = _chainAddedQuote > taken \? _chainAddedQuote - taken : 0;/.test(removeBody) &&
      /uint256 taken = quoteOut < mine \? quoteOut : mine;/.test(removeBody),
    "  and a withdrawal takes back only the provider's OWN tranche"
  );
}
{
  const poolSrc2 = strip(read("contracts/evm/SigmaPool.sol"));
  check(
    /function reserveQuotePrevBlock\(\) public view returns \(uint256\) \{[\s\S]{0,220}?block\.number == _lastTouchBlock \? _prevBlockReserveQuote : reserveQuote;/.test(poolSrc2),
    "the pool exposes pre-block depth, and a quiet block reports the live reserve"
  );
  // ⚠️ FIVE `_touch();` ANYWHERE IS NOT "EVERY ENTRYPOINT, BEFORE IT WRITES".
  // A bare count passed with the call moved below the reserve write in one
  // function and doubled in another. Each named entrypoint must OPEN with it.
  for (const fn of ["seed", "swapQuoteForToken", "swapTokenForQuote", "addLiquidity", "removeLiquidity"]) {
    const target = POOL_EXEC[fn] ?? fn;
    const body = poolSrc2.match(new RegExp(`function ${target}\\([^{]*\\{([\\s\\S]*?)\\n    \\}`))?.[1] ?? "";
    check(
      /^\s*_touch\(\);/.test(body),
      `and ${fn} snapshots pre-block depth as its FIRST statement, before any write`
    );
  }
}
// ⚠️ THE CAP MUST BE DERIVED FROM THE CONSTANT, NOT MERELY NAMED depthCap.
// This matched any variable spelled depthCap within 200 chars of the clamp, so
// `uint256 depthCap = depth;` — the entire MEV bound deleted — passed all 13
// checks in C1/C2/C2b. With that mutation a vault holding 2 ETH fires 2 ETH
// into a 4.2 ETH pool instead of 0.021 ETH, at a price the attacker set in the
// same transaction, once and permanently (one-shot latch).
check(
  /uint256 depthCap = \(depth \* MAX_FIRE_BPS_OF_DEPTH\) \/ BPS_DENOMINATOR;/.test(bigRed),
  "the cap is DERIVED from MAX_FIRE_BPS_OF_DEPTH, not just named depthCap"
);
check(
  /if \(budget > depthCap\) budget = depthCap;/.test(bigRed),
  "and fire() actually clamps the budget to it"
);
check(/bool public autoFired/.test(bigRed), "the one-shot auto latch exists");
check(
  // 260, not 200: the EVM-9 TWAP guard (_requireSpotNearTwap) sits between
  // the check and the set since the 2026-11-01 review.
  /if \(autoFired\) revert AutoAlreadyFired\(\);[\s\S]{0,260}?autoFired = true;/.test(bigRed),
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
// Hoisted: the approval check under C2 reads the `_swap` body before the
// `swapBody` constant below is declared.
function swapBodyForApprovals() {
  return bigRed.match(/function _swap\(address p, uint256 quoteIn, uint256 floor_\) private returns \(uint256 out\) \{[\s\S]*?\n    \}/)?.[0] ?? "";
}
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
// ⚠️ THIS WAS A NOT-PRESENT CHECK FOR SOMETHING UNSPELLABLE. It forbade
// `min(bought, balance)` / `bought < balance ? ... ` — but this file imports
// only IERC20, so there is no `min` helper, and fire() has no local named
// `balance`. Neither string could appear in any compilable version, so the
// check could never fail; the only occurrences were in a comment, which strip()
// removes before the test. Meanwhile `lpTokens += bought;` — one line, the
// exact bug the section is named for — passed everything.
//
// So assert the SEPARATION positively: the LP leg's tokens come from its own
// swap of its own half, and nothing adds to them afterwards.
check(
  /uint256 lpTokens = lpBuy > 0 \? _swap\(p, lpBuy, _derivedFloor\(p, lpBuy\)\) : 0;/.test(fireBody),
  "LEG B's tokens come from LEG B's OWN swap of its own half"
);
check(
  !/lpTokens\s*(\+=|=[^;]*\bbought\b)/.test(fireBody.replace(/uint256 lpTokens = lpBuy > 0[^;]*;/, "")),
  "and nothing folds LEG A's buyback tokens into them afterwards"
);
check(
  /uint256 expectedShares = ISigmaPoolFull\(p\)\.quoteAddLiquidity\(lpQuote, lpTokens\);/.test(fireBody) &&
    // The pool's deadline (EVM-5, 2026-11-01) is `block.timestamp` from a
    // contract caller: the vault's own call executes now or not at all.
    /addLiquidity\{value: lpQuote\}\(lpTokens, minShares, block\.timestamp\)/.test(fireBody) &&
    // Stage 4: the ERC-20 twin carries the SAME floor, and there is exactly
    // one add of each shape — so a stock-paired vault cannot lose the floor
    // while the ETH call keeps this check green.
    /addLiquidityWithQuote\(lpQuote, lpTokens, minShares, block\.timestamp\)/.test(fireBody) &&
    [...bigRed.matchAll(/\.addLiquidity(WithQuote)?[\s{(]/g)].length === 2,
  "the LP add carries a DERIVED minShares, not the literal 1 — on ETH and on an ERC-20 quote"
);
// Stage 4: every ERC-20 approval the vault grants the pool is cleared after
// the call it was granted for. An exact pull already drives an allowance to 0,
// so execution cannot see a missing clear; the source can.
{
  const grants = [...bigRed.matchAll(/IERC20\(quote\)\.forceApprove\(p, (?!0\))[^;]*;/g)].length;
  const clears = [...bigRed.matchAll(/IERC20\(quote\)\.forceApprove\(p, 0\);/g)].length;
  check(
    grants === 2 && clears === 2 &&
      /forceApprove\(p, quoteIn\);\s*out = ISigmaPoolFull\(p\)\.swapExactQuoteForToken\(quoteIn, floor_, block\.timestamp\);\s*IERC20\(quote\)\.forceApprove\(p, 0\);/.test(swapBodyForApprovals()) &&
      /forceApprove\(p, lpQuote\);\s*ISigmaPoolFull\(p\)\.addLiquidityWithQuote\(lpQuote, lpTokens, minShares, block\.timestamp\);\s*IERC20\(quote\)\.forceApprove\(p, 0\);/.test(fireBody),
    `each ERC-20 quote approval to the pool is exact and cleared right after its call (${grants} grants, ${clears} clears)`
  );
}
// ⚠️ AND THE DERIVATION ITSELF, PLUS THE POOL'S ENFORCEMENT. The pair above
// only proves a variable spelled minShares is passed and that expectedShares is
// assigned somewhere — `uint256 minShares = 1;` between them passed both, and 1
// is identical to 0 to the pool, which reverts on `minted == 0` before it ever
// compares `minted < minShares`. A floor nobody computes and a floor nobody
// enforces are the same floor.
check(
  /uint256 minShares =\s*\(expectedShares \* \(BPS_DENOMINATOR - AUTO_MAX_SLIPPAGE_BPS\)\) \/ BPS_DENOMINATOR;/.test(
    fireBody
  ),
  "and minShares is COMPUTED from expectedShares and the band"
);
{
  const poolSrc3 = strip(read("contracts/evm/SigmaPool.sol"));
  check(
    /if \(minted < minShares\) revert SlippageExceeded\(\);/.test(poolSrc3),
    "and the pool actually ENFORCES it — a floor nobody checks is no floor"
  );
}
check(
  // Stage 4: the vault's QUOTE balance (address(this).balance on ETH).
  /uint256 spent = balanceBefore - _quoteBalance\(\);/.test(fireBody) &&
    /function _quoteBalance\(\) private view returns \(uint256\) \{\s*return quote == address\(0\) \? address\(this\)\.balance : IERC20\(quote\)\.balanceOf\(address\(this\)\);/.test(bigRed),
  "and `spent` is the measured balance delta, not a sum of amounts offered"
);
// ⚠️ AND THE DELTA MUST SPAN THE WHOLE FIRING. The subtraction was pinned; the
// READ was not. Moving `balanceBefore = address(this).balance` to after LEG A
// makes `spent` cover only LEG B — and for a creator who chose buybackBps =
// 10_000 (a 100% buyback, an ordinary choice) toLiquidity is 0, LEG B is
// skipped, spent evaluates to 0, and `if (spent == 0) revert FireTooSmall();`
// bricks every firing for that split. The emit underflows before that.
check(
  /uint256 toLiquidity = budget - toBuy;\s*uint256 balanceBefore = _quoteBalance\(\);/.test(
    fireBody
  ),
  "and balanceBefore is read BEFORE leg A, so the delta spans the whole firing"
);
{
  // The pool must own the minting rule, so a derived floor cannot drift from
  // the mint that executes.
  const poolSrc = strip(read("contracts/evm/SigmaPool.sol"));
  check(
    /minted = quoteAddLiquidity\(quoteIn, tokensIn\);/.test(bodyOf(poolSrc, "addLiquidity")),
    "addLiquidity itself mints via quoteAddLiquidity — one rule, two callers"
  );
}
check(
  /if \(!ISigmaPoolFull\(pool_\)\.seeded\(\)\) revert PoolNotSeeded\(\);/.test(bigRed),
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
// ⚠️ COUNTING MENTIONS IS NOT SHARING A FLOOR. The only way the two floors can
// drift is the ARGUMENTS, and nothing compared them: `_autoFillIsReal(budget,
// minAutoFire / 2)` in canAutoFire keeps the count at 3. For any budget between
// minAutoFire/2 and minAutoFire the UI then offers the auto-fire button while
// fire(true, ...) reverts FireTooSmall — an anonymous caller burning gas on a
// button the contract will never honour, verbatim the failure this claims to
// prevent.
{
  const callArgs = [...bigRed.matchAll(/_autoFillIsReal\(([^)]*)\)/g)]
    .map((m) => m[1].trim())
    .filter((a) => !/^uint256/.test(a)); // drop the declaration's parameter list
  check(
    callArgs.length === 2,
    `both call sites were found (${callArgs.length})`,
    "if not 2, the comparison below is vacuous"
  );
  check(
    callArgs.length === 2 && callArgs[0] === callArgs[1],
    "and BOTH pass identical arguments, so the floors cannot drift",
    callArgs.join("  vs  ")
  );
}
{
  // The Rust's own rails must still be there. Both chains, or the parity claim
  // is only about the chain that happens to be checked.
  // RESOLVED, not hard-coded: Phase C merges Big Red into sigma-launchpad and
  // deletes this crate. See scripts/lib/bigred-source.mjs.
  const rustConsts = strip(readBigRed("constants.rs"), ".rs");
  const rustLib = strip(readBigRed("lib.rs"), ".rs");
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
// ⚠️ AND THE ARITHMETIC, AND THE BAND'S VALUE. The pair above is bare
// identifier presence, so an inversion typo —
//   (expected * (BPS_DENOMINATOR - AUTO_MAX_SLIPPAGE_BPS)) / BPS_DENOMINATOR
//   -> (expected * AUTO_MAX_SLIPPAGE_BPS) / BPS_DENOMINATOR
// — turned a 99% floor into a 1% one and passed everything. And the constant
// itself was pinned by no gate in the repo: setting it to 10_000 makes the
// floor literally zero AND collapses minShares (which reuses the same band) to
// the `if (minShares == 0) minShares = 1;` fallback. Both floors on the whole
// firing, gone, silently.
check(
  /uint16 public constant AUTO_MAX_SLIPPAGE_BPS = 100;/.test(bigRed),
  "and the band is pinned at 1.00% — no gate checked its VALUE before"
);
check(
  /return \(expected \* \(BPS_DENOMINATOR - AUTO_MAX_SLIPPAGE_BPS\)\) \/ BPS_DENOMINATOR;/.test(bigRed),
  "and the floor is quote MINUS the band, not the band itself"
);
// The referrer argument is PINNED, not merely tolerated. The buyback has no
// referrer, so address(0) takes _routeFee's `creatorCut += referralCut` arm:
// the 10 bps referral leg goes back inside the CREATOR's leg, which is where
// it was carved from, so the creator's leg is whole at 70 bps and Sigma's
// 40 bps is untouched. Solana mirrors that shape — an unreferred standard-tier
// swap returns the slice to the creator, not to the treasury.
// A THIRD-PARTY address there would divert that leg on every firing,
// forever. Big Red's own address would not: _routeFee folds on
// `referrer == msg.sender`, and msg.sender at the pool IS Big Red, so
// address(this) is a self-referral that lands in the same place — SigmaBigRed
// says exactly that at its own call site. It is still rejected here, because
// the call has to say what it means rather than arrive somewhere correct by
// accident. A regex widened to accept any second argument would wave the
// third-party case through, which is the failure mode the note above describes.
//
// EVERY swap, not just this one. The message says "every", and this file
// already learned once — see the seed() enumeration further down — that a
// body-scoped regex lets a SECOND call site be added elsewhere while the
// original keeps matching and the claim quietly stops being true. So count
// them rather than trusting the scope.
// Stage 4: TWO shapes — the ETH swap and the ERC-20 twin — inside the one
// `_swap` body, each exactly once; both counted, both held to `floor_`.
const poolSwapCalls = [
  ...bigRed.matchAll(/swapQuoteForToken\{value: [^}]*\}\(([\s\S]*?)\);/g),
].map((m) => m[1].trim());
const poolSwapCallsQuote = [
  // `.name(` — a CALL; the interface declaration has no receiver.
  ...bigRed.matchAll(/\.swapExactQuoteForToken\(([\s\S]*?)\);/g),
].map((m) => m[1].trim());
check(
  poolSwapCalls.length === 1 && poolSwapCallsQuote.length === 1 &&
    swapBody.includes("swapQuoteForToken{value:") && swapBody.includes("swapExactQuoteForToken("),
  `Big Red swaps against the pool from exactly ONE call site per quote shape, both in _swap (found ${poolSwapCalls.length} ETH, ${poolSwapCallsQuote.length} ERC-20)`,
  [...poolSwapCalls, ...poolSwapCallsQuote].join("  |  ")
);
check(
  poolSwapCalls.length === 1 &&
    /^floor_,\s*address\(0\),\s*block\.timestamp$/.test(poolSwapCalls[0]) &&
    poolSwapCallsQuote.length === 1 &&
    /^quoteIn,\s*floor_,\s*block\.timestamp$/.test(poolSwapCallsQuote[0]) &&
    /if \(out < floor_\) revert SlippageExceeded\(\);/.test(swapBody),
  "and every swap passes that floor to the pool (ETH: with NO referrer) AND re-checks the fill"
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
// ⚠️ A DECLARATION IS NOT AN EXIT. This tested only that the function EXISTS,
// so a body replaced with `revert NothingToClaim();` — or gated on a market cap
// the launch may never reach — passed every check while the creator's ETH
// became permanently unrecoverable. That is precisely the lpFeeReserve shape
// SigmaBigRed's own header says this section exists to forbid.
//
// So: the body must exist, must move value, and must carry NO threshold gate.
const EXIT_MOVES = {
  // Stage 4: in the vault's quote — ETH by call, an ERC-20 by transfer.
  withdrawQuote: /SigmaQuoteTransfer\.push\(quote, creator, amount\)/,
  withdrawTokens: /IERC20\(token\)\.transfer\(creator, amount\)/,
  removeLiquidityToCreator: /removeLiquidity\(/,
  claimFromPool: /claim\(\)|claimTokens\(\)/,
};
for (const [fn, what] of [
  ["withdrawQuote", "ETH"],
  ["withdrawTokens", "tokens"],
  ["removeLiquidityToCreator", "LP shares"],
  ["claimFromPool", "pool fees"],
]) {
  const body =
    bigRed.match(new RegExp(`function ${fn}\\([^)]*\\)[^{]*\\{[\\s\\S]*?\\n    \\}`))?.[0] ?? "";
  check(body.length > 0, `${what} can be recovered (${fn})`);
  check(
    body.length > 0 && EXIT_MOVES[fn].test(body),
    `  and ${fn} actually MOVES the asset, not just declares an exit`
  );
  // No trigger, target or market-cap condition may stand between the creator
  // and their own funds. This is the lpFeeReserve defect by another name.
  check(
    body.length > 0 && !/autoTriggerMarketCap|marketCapQuote\(\)|TargetNotReached/.test(body),
    `  and is not gated on a threshold the launch may never reach`
  );
}
// ── THE DASHBOARD'S ABI MUST BE THE CONTRACT'S ──────────────────────────────
// Found 2026-11-06 in the pre-mainnet audit: review 2026-11-01 appended a
// `deadline` to removeLiquidityToCreator and the hook kept encoding the
// 3-argument selector, which no longer exists on the vault — "Redeem LP" would
// have reverted on every vault deployed from that tree, and no check here or in
// forge looked at the hook. So: for every creator exit the dashboard encodes,
// the hook's ABI entry must list exactly the contract's parameters, in order,
// and the encoder must pass that many arguments. Compared by name and count
// against the Solidity signature, not against a copy of it.
{
  const hook = strip(read("src/lib/evm/useEvmBigRed.ts"), "src/lib/evm/useEvmBigRed.ts");
  const solParams = (fn) => {
    const m = bigRed.match(new RegExp(`function ${fn}\\(([^)]*)\\)`));
    if (!m) return null;
    return m[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => s.split(/\s+/).pop());
  };
  const hookInputs = (fn) => {
    const m = hook.match(new RegExp(`name: "${fn}",[\\s\\S]*?inputs: \\[([\\s\\S]*?)\\]`));
    if (!m) return null;
    return [...m[1].matchAll(/name: "([a-zA-Z0-9_]+)"/g)].map((x) => x[1]);
  };
  const encodedArgCount = (fn) => {
    const at = hook.search(new RegExp(`functionName: "${fn}",\\s*args: \\[`));
    if (at < 0) return null;
    // Walk the bracket from `args: [` to its own `]` — a regex up to the next
    // `],` ran past a one-line `args: [x] }` into a later entry. Count
    // top-level commas only: the deadline argument is a call with its own.
    const open = hook.indexOf("[", hook.indexOf("args:", at));
    // Split into segments at depth-1 commas and count the NON-EMPTY ones, so a
    // trailing comma after the last argument is not a fifth argument.
    let depth = 0;
    const segments = [""];
    for (let i = open; i < hook.length; i++) {
      const ch = hook[i];
      if (ch === "(" || ch === "[") {
        depth++;
        if (depth > 1) segments[segments.length - 1] += ch;
      } else if (ch === ")" || ch === "]") {
        depth--;
        if (depth === 0) break;
        segments[segments.length - 1] += ch;
      } else if (ch === "," && depth === 1) segments.push("");
      else segments[segments.length - 1] += ch;
    }
    return segments.filter((s) => s.trim().length > 0).length;
  };
  for (const fn of ["fire", "pull", "setPool", "withdrawQuote", "withdrawTokens", "removeLiquidityToCreator"]) {
    const sol = solParams(fn);
    const abi = hookInputs(fn);
    check(sol !== null && abi !== null, `the dashboard hook declares ${fn} and the vault has it`);
    check(
      sol !== null && abi !== null && sol.join(",") === abi.join(","),
      `  and the hook's ABI for ${fn} is the contract's parameter list, in order`,
      sol && abi ? `contract (${sol.join(", ")}) vs hook (${abi.join(", ")})` : undefined
    );
    const n = encodedArgCount(fn);
    if (n !== null) {
      check(
        sol !== null && n === sol.length,
        `  and the hook encodes ${fn} with ${sol?.length ?? "?"} argument(s)`,
        `encoder passes ${n}`
      );
    }
  }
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
// ⚠️ TWO SEPARATE REVERTS, NOT TWO EXPRESSIONS IN A SPAN. The check above
// matches the comparisons in order and says nothing about `revert` — so merging
// them with `&&` (a plausible one-line tidy-up where `||` is meant) left both
// substrings adjacent, inside the span, and green. setPool would then revert
// only when BOTH are wrong, accepting a pool built by the same launchpad for a
// DIFFERENT token. setPool is one-shot: every later fire() spends the vault's
// ETH in the wrong pool for an ERC20 withdrawTokens() cannot return.
check(
  /if \(ISigmaPoolFull\(pool_\)\.token\(\) != token\) revert WrongPoolToken\(\);/.test(bigRed) &&
    /if \(ISigmaPoolFull\(pool_\)\.launchpad\(\) != curve\) revert WrongPoolLaunchpad\(\);/.test(bigRed),
  "and EACH mismatch reverts on its own — not merged behind one &&"
);
// ⚠️ AND WITH ITS OWN ERROR, WHICH IS WHAT MAKES THE HARNESS DECOYS MEAN
// ANYTHING. All three setPool guards used to revert `WrongPool()`. Both
// identity decoys in harness-bigred-latch are ALSO unseeded, so with a shared
// error each one still reverted `WrongPool` after the guard it exists to drive
// was deleted — the guards were pinned by SOURCE here and by nothing at all in
// execution. Three distinct errors make each independently observable.
{
  const errs = ["WrongPoolToken", "WrongPoolLaunchpad", "PoolNotSeeded"];
  for (const e of errs) {
    check(new RegExp(`error ${e}\\(\\);`).test(bigRed), `SigmaBigRed declares ${e}`);
  }
  const setPoolBody = bigRed.slice(
    bigRed.indexOf("function setPool"),
    bigRed.indexOf("emit PoolSet")
  );
  const used = errs.filter((e) => setPoolBody.includes(`revert ${e}()`));
  check(
    used.length === 3,
    `and setPool's three guards use three DIFFERENT errors (${used.length}/3)`,
    used.join(", ")
  );
}

console.log("\n── C3b. Every asset the POOL holds has an exit too ──");
{
  const poolSrc = strip(read("contracts/evm/SigmaPool.sol"));
  const skimBody =
    poolSrc.match(/function skim\(\) external nonReentrant \{[\s\S]*?\n    \}/)?.[0] ?? "";
  check(skimBody.length > 0, "skim() exists — donated assets are not stranded");
  // ⚠️ TWO OF THE THREE FORBIDDEN STRINGS COULD NOT APPEAR HERE. `onlyLaunchpad`
  // / `onlyAuthority` are modifiers — they sit in the SIGNATURE, which this
  // body regex starts after — and `msg.sender != ` catches exactly one spelling.
  // `if (!(msg.sender == launchpad)) revert NotLaunchpad();` passed, and the
  // donated-asset exit then depended on an operator, which is the dependency
  // the message says it rules out.
  const skimSig =
    poolSrc.match(/function skim\(\)[^{]*\{/)?.[0] ?? "";
  check(
    !/only[A-Z]\w*/.test(skimSig),
    "and its SIGNATURE carries no access modifier"
  );
  check(
    !/msg\.sender/.test(skimBody),
    "and its body never reads msg.sender at all — PERMISSIONLESS in any spelling"
  );
  check(
    /uint256 quoteOwed = reserveQuote \+ totalClaimable;/.test(skimBody),
    "surplus is balance MINUS reserves AND open claims — without the second term it eats fees"
  );
  check(
    /uint256 tokenOwed = reserveToken \+ totalClaimableToken;/.test(skimBody),
    "the token side subtracts its own open claims for the same reason"
  );
  // ⚠️ AND THE SUBTRACTION MUST USE THEM. Both checks above anchor on the
  // DECLARATIONS, so computing the surplus against `reserveQuote` directly —
  // leaving quoteOwed assigned and unused, which Solidity treats as a warning —
  // passed both. With 5 ETH of unclaimed creator/house legs outstanding, skim()
  // then credits that same 5 ETH to the treasury a SECOND time: 10 ETH of
  // claims against 5 ETH of real fee money, and the difference comes out of the
  // reserves' backing until a later swap or withdrawal reverts in _send.
  check(
    /uint256 surplusQuote = quoteHeld > quoteOwed \? quoteHeld - quoteOwed : 0;/.test(skimBody),
    "and the ETH surplus is computed from quoteOwed, not from the reserve alone"
  );
  check(
    /uint256 surplusToken = tokenHeld > tokenOwed \? tokenHeld - tokenOwed : 0;/.test(skimBody),
    "and the token surplus from tokenOwed, for the same reason"
  );
  // ⚠️ ONE SPELLING WAS FORBIDDEN, AND THE NATURAL ONE IS THE OTHER. A
  // Uniswap-style `reserveQuote = quoteHeld; reserveToken = tokenHeld;` sync
  // passed — and then anyone can move the pool's price at will: send 10 ETH to
  // receive(), call the permissionless skim(), and reserveQuote jumps while
  // reserveToken does not. That re-opens, after graduation, the exact
  // donation-sets-the-price vector seed() was rewritten to close.
  check(
    !/\breserve(Quote|Token)\s*(=|\+=|-=)/.test(skimBody),
    "and it does NOT write the reserves at all — any sync would move the price"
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
    const body = bodyOf(poolSrc, fn);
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
  // The token total needs the same, and its debit was checked nowhere. Without
  // `totalClaimableToken -= amount`, tokenOwed never grows, so the SAME donated
  // tokens are re-credited on every skim — and once the total is behind the
  // per-address claims, claimTokens() underflows and reverts under checked
  // arithmetic, permanently stranding the very donations skim() exists to free.
  check(
    /totalClaimableToken -= amount;/.test(poolSrc),
    "and totalClaimableToken is decremented on claimTokens() — its debit side"
  );
  check(
    /function removeLiquidity\(uint256 shareAmount, uint256 minQuoteOut, uint256 minTokensOut, uint256 deadline\)/.test(poolSrc) &&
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
// ⚠️ AND IT MUST BE THE ONLY SEED CALL. The check above is a file-wide
// substring search with no function scoping, so adding an unreachable helper
// containing the original expression let the LIVE call at the migration site be
// changed to `seed(lpQuote, lpTokens, msg.sender)` with everything green. For
// migrateStalled — which is permissionless — that names an arbitrary bystander
// as the recipient of the creator's entire post-graduation fee stream.
{
  // `[^)]*` stopped at the `)` inside `address(0)` — the argument list contains
  // nested parens, so match to the statement's own `);` instead.
  const seedCalls = [...curve.matchAll(/ISigmaPool\(pool\)\.seed\(([\s\S]*?)\);/g)].map((m) =>
    m[1].trim()
  );
  check(
    seedCalls.length === 1,
    `the curve seeds a pool from exactly ONE call site (found ${seedCalls.length})`,
    seedCalls.join("  |  ")
  );
  check(
    seedCalls.length === 1 &&
      /m\.bigRed == address\(0\) \? m\.creator : m\.bigRed/.test(seedCalls[0]),
    "and that call names the MARKET's own creator/bigRed, never the caller"
  );
}
// `devCut`, not the whole leg (fee-split pivot O3): the recipient the curve
// hands over is the DEV share's — the team wallet and the Gold token are
// credited their shares beside it, from the split the pool reads itself.
check(
  /claimable\[creatorLegRecipient\] \+= devCut;/.test(pool),
  "and the pool pays the DEV share to that recipient, not an operator-supplied address"
);
// ⚠️ AND NOTHING MAY RE-POINT IT. The check above reads the CONSUMER of
// creatorLegRecipient and says nothing about its writers. The field is a plain
// `address public`, not `immutable` — the contract's own comment claims
// write-once but the property is enforced only by the ABSENCE of a setter, and
// absence is exactly what was untested. Adding
// `function setCreatorLegRecipient(address r) external { ... }` lets the
// launchpad authority re-point every Big Red vault's creator leg after
// migration, and every check stayed green.
{
  const writes = [...pool.matchAll(/creatorLegRecipient\s*=/g)].length;
  check(
    writes === 1,
    `creatorLegRecipient is assigned EXACTLY once (found ${writes})`,
    "a second writer is a re-point of every market's creator fee stream"
  );
  // ⚠️ AND THE PARAMETER IS NOT REWRITTEN BEFORE THAT WRITE. It used to be,
  // twice — to the Gold token on a Gold pool, to the pool itself on a Cashback
  // pool — so a one-recipient splitter could credit "the leg" to one slot. The
  // fee-split pivot (2026-10-11) gave the pool THREE recipients: the holders'
  // is `goldToken`'s own field and the team's is the split's wallet, so this
  // slot is the DEV share's and is written as the curve handed it. A rewrite
  // reappearing here is a re-point by another spelling — on a 0/35/35 launch,
  // the Gold rewrite alone would hand the dev share to the holders — which the
  // write count above cannot see.
  const paramRewrites = [...pool.matchAll(/creatorLegRecipient_\s*=(?!=)/g)].length;
  check(
    paramRewrites === 0,
    `and its parameter is never rewritten before it — the dev recipient is written as handed (found ${paramRewrites} rewrite(s))`
  );
  const seedFn =
    pool.match(
      /function seed\(uint256 expectedQuote, uint256 expectedTokens, address creatorLegRecipient_\)[\s\S]*?\n    \}/
    )?.[0] ?? "";
  check(
    seedFn.length > 0 && /creatorLegRecipient = creatorLegRecipient_;/.test(seedFn),
    "and that one write is inside seed(), which is launchpad-only and one-shot"
  );
}

console.log("\n── C4b. Neither side of the pool accepts a zero-output trade ──");
{
  const poolSrc5 = strip(read("contracts/evm/SigmaPool.sol"));
  // The BUY side had `if (out == 0) revert ZeroAmount();` and the SELL side did
  // not — so a sell whose gross floored to 0 SUCCEEDED: the trader's tokens
  // were absorbed into reserveToken and they received nothing, with
  // minQuoteOut = 0 the default. programs/sigma-dex guards `out_gross > 0`.
  const sellBody =
    poolSrc5.match(/function swapTokenForQuote\([\s\S]*?\n    \}/)?.[0] ?? "";
  const buyBody = bodyOf(poolSrc5, "swapQuoteForToken");
  check(sellBody.length > 0 && buyBody.length > 0, "both swap functions were found");
  check(
    /if \(out == 0\) revert ZeroAmount\(\);/.test(buyBody),
    "the BUY side rejects a zero-output trade"
  );
  check(
    /if \(gross == 0\) revert ZeroAmount\(\);/.test(sellBody),
    "and so does the SELL side — on the GROSS, mirroring sigma-dex's out_gross > 0"
  );
  check(
    sellBody.indexOf("if (gross == 0)") < sellBody.indexOf("uint256 fee ="),
    "  before the fee is taken, so a trade eaten entirely by the fee is refused too"
  );
}

console.log("\n── C4c. A render job can be claimed by ONE worker ──");
{
  const worker = strip(read("src/lib/mint/traits/renderWorker.ts"));
  // The comment said "two concurrent workers cannot both take the same job" and
  // the predicate matched RUNNING, so a second worker claimed a job the first
  // was rendering: both wrote the same items and the later total overwrote the
  // earlier.
  check(
    !/where: \{ id: jobId, status: \{ in: \[\.\.\.ACTIVE_STATUSES\] \} \},\s*data: \{ status: "RUNNING"/.test(
      worker
    ),
    "the claim does not match a RUNNING job unconditionally"
  );
  check(
    /status: "RUNNING", startedAt: \{ lt: leaseCutoff \}/.test(worker),
    "and RUNNING is claimable only once its LEASE has expired"
  );
  check(
    /const RENDER_LEASE_MS = /.test(worker),
    "with the lease window named, so a crashed worker's job is still recoverable"
  );
  // ⚠️ AND THE RESULT MUST BE READ. Every check above binds the SHAPE of the
  // claim predicate; none of them binds what happens when it matches nothing.
  // Delete the `claimed.count === 0` refusal and the worker proceeds to render
  // a job another worker holds — the exact mutual exclusion this section's
  // title asserts — with all three checks above still green. A predicate whose
  // answer is discarded is not a lock.
  check(
    /if \(claimed\.count === 0\) \{/.test(worker),
    "and the claim's RESULT is read — a predicate nobody checks is not a lock"
  );
  check(
    /if \(claimed\.count === 0\) \{[\s\S]{0,200}?return \{[^}]*status: "CLAIMED_ELSEWHERE"/.test(worker),
    "and it RETURNS on a failed claim rather than rendering anyway"
  );
  // The lease window must be a real window. `new Date()` as the cutoff makes
  // every RUNNING job instantly claimable, which restores the original race
  // while leaving the regex above satisfied.
  check(
    /const leaseCutoff = new Date\(Date\.now\(\) - RENDER_LEASE_MS\);/.test(worker),
    "and the cutoff is NOW MINUS the lease, not now"
  );
  // ⚠️ AND IT MUST BE GIVEN BACK. THIS SECTION PROVED THE LEASE WAS TAKEN AND
  // NEVER THAT IT WAS RELEASED — so the fix above, which these three checks
  // certified, throttled the whole render pipeline.
  //
  // `startedAt` had exactly one writer: the claim. The page-end write left it
  // set, so a job that finished a page went back to the pool still holding its
  // own lease and was refused by its own predicate for the full window. The
  // cron loop breaks on CLAIMED_ELSEWHERE, so each tick did ONE page and the
  // next ten minutes of ticks did nothing.
  //
  // MODELLED AGAINST THE REAL PREDICATE AND THE REAL CONSTANT — the route's
  // MAX_PAGES_PER_RUN = 4 and the strict `startedAt < now - RENDER_LEASE_MS`
  // claim — over 1440 one-minute ticks, 10,000 pieces at pageSize 100: never
  // released -> complete in 991 to 1,090 minutes (a ten- or eleven-minute cycle
  // per page, on sub-second tick timing); released at page end -> 25 minutes.
  // A ~40x throttle, not a subtlety. (This said "1090 versus 10, a 109x
  // throttle": that model ran ten pages a tick, a value the route never had.)
  check(
    /status: giveUp \? "FAILED" : "RUNNING",[\s\S]{0,1400}?startedAt: null,/.test(worker),
    "and the page-end write RELEASES it, so the job's own next page is not refused"
  );
}

console.log("\n── C5. The seed cannot be set by a donor ──");
check(
  /function seed\(uint256 expectedQuote, uint256 expectedTokens, address creatorLegRecipient_\)/.test(pool),
  "seed takes the amounts the launchpad actually sent"
);
// ⚠️ THE SECTION IS TITLED "the seed cannot be set by a donor" AND NOTHING
// CHECKED THE CALLER. The four checks asserted the SIGNATURE and the RESERVE
// SOURCE; no gate in scripts/ asserted `msg.sender != launchpad` or the
// `seeded` one-shot. Reading arguments instead of the balance stops a donation
// moving the opening price — it does not stop anyone else calling seed at all.
// ⚠️ SCOPED TO seed()'s OWN BODY. `if (msg.sender != launchpad) revert
// NotLaunchpad();` appears TWICE in this contract (seed and one other), so a
// whole-file test passes with seed's gate deleted — it matches the OTHER
// function's. Caught by running exactly that mutation: 0 failures until this
// was scoped.
const seedBody =
  pool.match(
    /function seed\(uint256 expectedQuote, uint256 expectedTokens, address creatorLegRecipient_\)[\s\S]*?\n    \}/
  )?.[0] ?? "";
check(seedBody.length > 0, "seed() was found, to scope the caller checks to its own body");
check(
  /if \(msg\.sender != launchpad\) revert NotLaunchpad\(\);/.test(seedBody),
  "and ONLY the launchpad may call it — the caller gate the title claims"
);
check(
  /if \(seeded\) revert AlreadySeeded\(\);/.test(seedBody),
  "and it is one-shot, so a second seed cannot re-price a live pool"
);
// The three sub-regexes below are unanchored to each other, so a reassignment
// between the declaration and the use would defeat all three at once. Anchored
// explicitly: nothing may touch `quote`/`tokens` between the two.
check(
  // Stage 4: the local is `seedQuote` (`quote` is now the pool's quote asset).
  /uint256 seedQuote = expectedQuote;[\s\S]{0,400}?reserveQuote = seedQuote;/.test(pool) &&
    !/\bseedQuote =(?! expectedQuote)/.test(
      pool.slice(pool.indexOf("uint256 seedQuote = expectedQuote;"), pool.indexOf("reserveQuote = seedQuote;"))
    ),
  "the ETH reserve reaches the assignment unmodified from the argument"
);
check(
  /reserveQuote = seedQuote;[\s\S]{0,80}?reserveToken = tokens;/.test(pool) &&
    /uint256 seedQuote = expectedQuote;/.test(pool) &&
    // The TOKEN side too. Checking only the quote side left the other half of
    // the donation vector — a token transfer moves the opening ratio just as an
    // ETH one does, in the opposite direction.
    /uint256 tokens = expectedTokens;/.test(pool),
  "BOTH reserves come from those arguments, not from the contract's balance"
);
// ⚠️ A COMPARISON IS NOT A GUARD. `/tokenBal < expectedTokens/` matched a bare
// EXPRESSION: it never required the comparison to revert, nor that it be
// combined with the ETH side disjunctively (`&&` would let an under-delivery on
// ONE side through). The full statement is pinned instead.
check(
  /if \(quoteBal < expectedQuote \+ owedQuote \|\| tokenBal < expectedTokens \+ owedToken\) \{\s*revert/.test(
    pool
  ),
  "and EITHER under-delivery REVERTS — a floor on both legs, not one"
);
// "counted in totalShares, credited to no address" — and only the second half
// was checked, by forbidding ONE spelling of the old bug. Both halves now.
check(
  /lockedShares = minted;\s*totalShares = minted;/.test(pool),
  "seed shares are counted in totalShares, so every later LP share dilutes against them"
);
check(
  !/shares\[address\(this\)\]|shares\[launchpad\]|shares\[treasury\]/.test(pool),
  "and are credited to NO address — burned, not held by anyone"
);

console.log("\n── D. Chain-aware surfaces and the EVM record path ──");
const record = strip(read("src/app/api/launchpad/evm/record/route.ts"));
// ⚠️ A DECLARATION IS NOT A CALL, AND A STRING IS NOT A CHECK.
// `/verifyMarketOnChain/` matched the local `async function` declaration, so it
// passed whether or not anything ever called it. `/CREATOR_NOT_YOUR_WALLET/`
// matched an error string, saying nothing about the query behind it. Together
// they are the whole defence against squatting a listing — its name, art and
// community room — for a market the poster did not create.
check(
  /const verified = await verifyMarketOnChain\(contractAddress, creatorAddress\);/.test(record),
  "record CALLS the on-chain verification, not just declares it"
);
check(
  /if \(!verified\.ok\) \{\s*return NextResponse\.json\(\{ error: verified\.error \}, \{ status: 400 \}\);/.test(
    record
  ),
  "and REFUSES when it fails, rather than reading the result and continuing"
);
// The ownership proof has to BIND the wallet to the calling user. An error
// string proves nothing; the query's `userId: user.id` is the whole guarantee.
check(
  /await prisma\.wallet\.findFirst\(\{[\s\S]{0,300}?userId: user\.id,[\s\S]{0,200}?address: creatorAddress,/.test(
    record
  ),
  "record binds creatorAddress to the CALLING user's own linked wallets"
);
check(
  /if \(!ownsWallet\) \{\s*return NextResponse\.json\(\{ error: "CREATOR_NOT_YOUR_WALLET" \}, \{ status: 403 \}\);/.test(
    record
  ),
  "and 403s when it is not theirs — the string alone was the old check"
);
// ⚠️ CHECK THE CALLERS, NOT THE DEFINITION.
// This grepped mintParam.ts for the 0x pattern and stopped — so the validator
// could keep telling the truth while every route ignored it. It did: a fifth
// [mint] route carried its own base58-only regex and served EMPTY for every
// Robinhood token. The definition being right is necessary and proves nothing.
// ⚠️ GREPPING FOR THE PATTERN TEXT CANNOT FAIL. The string `0x[0-9a-fA-F]{40}`
// lives in a module-scope constant that a SECOND exported function keeps alive,
// so deleting the EVM branch from isValidMintParam left the text — and the
// check — untouched. Ask the function instead of reading it.
{
  const mp = await import(`file://${path.join(ROOT, "src/lib/launchpad/mintParam.ts")}`).catch(
    () => null
  );
  if (mp) {
    check(
      mp.isValidMintParam("0x1234567890abcdef1234567890abcdef12345678") === true,
      "isValidMintParam ACCEPTS a 0x EVM address — asked, not grepped"
    );
    check(
      mp.isValidMintParam("So11111111111111111111111111111111111111112") === true,
      "and still accepts a base58 Solana mint"
    );
    check(
      mp.isValidMintParam("0xnope") === false && mp.isValidMintParam("") === false,
      "and refuses a malformed one, so it is not a rubber stamp"
    );
  } else {
    // Node cannot import .ts directly; fall back to the source check and SAY so
    // rather than reporting a stronger guarantee than was obtained.
    const mintParam = strip(read("src/lib/launchpad/mintParam.ts"));
    check(
      /return BASE58_MINT\.test\(mint\) \|\| EVM_ADDRESS\.test\(mint\);/.test(mintParam),
      "isValidMintParam returns base58 OR EVM (by source — no TS loader here)"
    );
    check(
      /const EVM_ADDRESS = \/\^0x\[0-9a-fA-F\]\{40\}\$\//.test(mintParam),
      "and EVM_ADDRESS is the anchored 20-byte pattern"
    );
  }
}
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
  // ⚠️ A `>=` FLOOR ONE BELOW THE TRUE COUNT TOLERATES SILENT LOSS OF COVERAGE.
  // With six routes and a floor of five, deleting one left the gate green — a
  // by-mint route could leave coverage without the gate noticing. Exact count,
  // so both losing and adding one is a decision someone has to make explicitly.
  // Eight since the token-contracts pass (2026-10-03): /api/launchpad/[mint]/bigred
  // (the Big Red chain read behind the dashboard panel) and
  // /api/launchpad/[mint]/gold-hour (the Gold Save window) joined the six.
  // Thirteen since the pre-launch marketing build (2026-10-17): the creator's
  // Pre-launch section reads and writes through five routes under
  // /api/launchpad/[mint]/pre-launch — the view + intent (route.ts),
  // participants (POST), participants/[wallet] (DELETE / PATCH), register
  // (an allocation with no campaign) and curated/record (the founder's
  // published slices). All five authorise through preLaunchAuth, which
  // validates the mint with isValidMintParam like the rest.
  // Seventeen as of 2026-11-15. The pin had been left at thirteen while four
  // routes arrived, so this check was already red at sixteen before the last
  // one was written:
  //   • /api/communities/[mint]/create, /api/launchpad/[mint]/thesis and
  //     /api/launchpad/[mint]/thesis-markets (the beta pass, 2026-10-23).
  //     These three test `mint.length` themselves and do NOT reach the shared
  //     validator, which is what the next check reports. Counting them here
  //     does not excuse that: the count says which routes exist, the next
  //     check says which of them comply, and it stays red until they do.
  //   • /api/launchpad/[mint]/graduation (permissionless graduation,
  //     2026-11-15), which validates with isValidMintParam and isEvmMintParam
  //     before it builds a PublicKey.
  check(
    routes.length === 17,
    `found ${routes.length} routes under a [mint] segment (expected exactly 17)`,
    routes.join(", ")
  );
  // ⚠️ THIS FILTER LOOKED FOR A STRING THAT IS IN NONE OF THESE FILES. Once the
  // routes were fixed, `/1-9A-HJ-NP-Za-km-z/` matched nothing anywhere, so the
  // collection it filtered was permanently empty and the check reported OK
  // about a property it was no longer able to observe. A route that
  // reintroduced the restriction by ANY other spelling — a length test, a
  // startsWith("0x") rejection, a different character class — passed too.
  //
  // The positive property is what matters: every by-mint route reaches the ONE
  // shared validator, and none carries a private mint pattern.
  // The property is "no by-mint route REJECTS an EVM mint". A route that never
  // parses the param cannot reject it — /api/communities/[mint]/join uses it
  // only as a DB lookup key (`where: { launch: { mint } }`) and is chain-
  // agnostic by construction. Demanding the validator there was my own
  // over-widening: it would push someone to add a parse that isn't needed.
  //
  // So the rule binds only routes that DO something mint-shaped with the param.
  const parsesMint = (src) =>
    /new PublicKey\(\s*mint/.test(src) ||
    /mint\.length\s*[<>=]/.test(src) ||
    /mint\.startsWith\(/.test(src) ||
    /\/\^?\[?[1-9A-Za-z-]*\]?\{(?:32|43|44)/.test(src);
  const unguarded = routes.filter((r) => {
    const src = strip(read(r));
    return parsesMint(src) && !/isValidMintParam|isEvmMintParam/.test(src);
  });
  check(
    unguarded.length === 0,
    "every by-mint route that PARSES the mint goes through the shared validator",
    `parses it privately: ${unguarded.join(", ")}`
  );
  // Non-vacuity: at least one route must actually reach the validator, or the
  // rule above holds trivially over an empty set.
  check(
    routes.some((r) => /isValidMintParam|isEvmMintParam/.test(strip(read(r)))),
    "and at least one route reaches it, so the rule is not vacuous"
  );
  const ownRegex = routes.filter((r) => {
    const src = strip(read(r));
    // Any locally-declared mint-shaped pattern, whatever its character class.
    return /\/\^?\[?[1-9A-Za-z-]*\]?\{(?:32|43|44)/.test(src) || /1-9A-HJ-NP-Za-km-z/.test(src);
  });
  check(
    ownRegex.length === 0,
    "and NONE carries its own mint pattern, whatever spelling it would use",
    `private pattern in: ${ownRegex.join(", ")}`
  );
}
// ⚠️ `/toFeeChain\(/` MATCHES THE CALL TOKEN, NOT ITS ARGUMENT. `toFeeChain("solana")`
// — or toFeeChain of any constant — passed, which is the exact defect the check
// exists to prevent: a fee schedule that says it asks the chain and doesn't.
for (const f of [
  "src/components/launchpad/TokenTradingView.tsx",
  "src/components/launchpad/TerminalTokenRow.tsx",
  "src/components/launchpad/DexScreener.tsx",
]) {
  const src = strip(read(f));
  const calls = [...src.matchAll(/toFeeChain\(([^)]*)\)/g)].map((m) => m[1].trim());
  check(calls.length > 0, `${f.split("/").pop()} resolves fees per chain`);
  check(
    calls.length > 0 && calls.every((a) => /\.chain\b/.test(a)),
    `  and reads a ROW's own .chain, never a constant`,
    calls.filter((a) => !/\.chain\b/.test(a)).map((a) => `toFeeChain(${a})`).join(", ")
  );
}

console.log("\n── 7. The in-place upgrade must not brick existing markets ──");
// ⚠️ RELOCATED FROM verify-fork-parity §4f, and it had to move before that gate
// could be retired. This is the ONLY automated assertion anywhere in the repo
// that `init_big_red_state` exists — a repo-wide grep for the instruction
// returns this block and the Rust that defines it, nothing else. Phase C's
// backfill depends on it, and Phase C is the commit that deletes the crate
// fork-parity reads, so leaving it there would have deleted the check in the
// same change that made the backfill load-bearing.
{
  // Its own read: the section above scopes `rustLib` to its own block.
  const rustLib = strip(readBigRed("lib.rs"), ".rs");
  // ⚠️ OPTION A TRADED ONE MIGRATION BREAK FOR ANOTHER, AND ONLY ONE WAS CLOSED.
  // Moving the Big Red fields off Market made the LAYOUT break unrepresentable.
  // But buy/sell now REQUIRE the ["bigred_state", mint] PDA — correctly, since
  // reading its absence as "disabled" is a routing bypass a caller could forge
  // by omission — and only `create_launch` could `init` it. This fork deploys at
  // the SAME program id as sigma-launchpad, so every market that already exists
  // has no such PDA: after the upgrade every buy and sell on it fails with
  // AccountNotInitialized, permanently, with no instruction able to fix it.
  check(
    /pub fn init_big_red_state\(ctx: Context<InitBigRedState>\)/.test(rustLib),
    "a backfill instruction exists, so a pre-existing market can be unbricked"
  );
  {
    const ctxBlock =
      rustLib.match(/pub struct InitBigRedState<'info> \{[\s\S]*?\n\}/)?.[0] ?? "";
    check(ctxBlock.length > 0, "its Accounts context was found");
    check(
      /init,\s*payer = payer,[\s\S]{0,160}?seeds = \[BIG_RED_STATE_SEED, market\.mint\.as_ref\(\)\]/.test(
        ctxBlock
      ),
      "and it INITS the PDA at the seed buy/sell read"
    );
    // It must prove the mint is a real launch of this program, or the PDA could
    // be created against an arbitrary key.
    check(
      /seeds = \[MARKET_SEED, market\.mint\.as_ref\(\)\], bump = market\.bump/.test(ctxBlock),
      "and requires the MARKET PDA, so it cannot be created for an arbitrary mint"
    );
    // Permissionless is the point — anyone may unbrick — but it must grant
    // nothing, so it may not be gated on the creator AND may not enable.
    check(
      !/has_one = creator/.test(ctxBlock),
      "and is permissionless — a brick nobody can clear is the same as a brick"
    );
    check(
      !/init_if_needed/.test(ctxBlock),
      "and uses init, not init_if_needed — no re-initialisation path over a live latch"
    );
  }
  {
    const body =
      rustLib.match(/pub fn init_big_red_state[\s\S]*?\n    \}/)?.[0] ?? "";
    check(
      /brs\.enabled = false;/.test(body) &&
        /brs\.buyback_bps = 0;/.test(body) &&
        /brs\.auto_fired = false;/.test(body),
      "and it writes the DISABLED state — identical to what create_launch writes"
    );
    check(
      !/enabled = true/.test(body),
      "so an anonymous caller cannot switch Big Red on for a market they do not own"
    );
  }
  // Enabling stays creator-only.
  {
    const cfg =
      rustLib.match(/pub struct ConfigureBigRed<'info> \{[\s\S]*?\n\}/)?.[0] ?? "";
    check(
      /has_one = creator/.test(cfg),
      "configure_big_red is still has_one = creator — the backfill grants nothing"
    );
  }
}

console.log("\n── 4c. The fork's PROSE must not describe a dead fee model ──");
{
  const forkConsts = readBigRed("constants.rs");
  // The constants drifted to 45/15/70 once and were fixed; the docblock above
  // them drifted at the same moment and was not. A comment is the only source
  // of truth a compiler cannot check, which is why it needs a gate.
  check(
    !/0\.45%|45 bps\)|Referral\s+0\.15%|House\s+0\.70%/.test(forkConsts),
    "no 45/15/70 split survives in the fork's comments"
  );
  // ⚠️ ONE HISTORICAL SENTENCE FRAGMENT WAS BANNED while the message claims the
  // far broader property. Any rewording of the same false idea passes. Ban the
  // IDEA: the fee is split four ways, so no comment may describe it arriving
  // whole at one destination.
  check(
    !/routes it to platform_treasury|entire fee to (the )?treasury|whole fee to (the )?treasury|one undivided|single transfer to (the )?treasury/i.test(
      forkConsts
    ),
    "and it no longer claims the fee is taken in one undivided transfer, in any wording"
  );
  check(
    !/^pub const HOUSE_FEE_BPS/m.test(strip(forkConsts, ".rs")),
    "the dead HOUSE_FEE_BPS alias is gone — it had no readers in the crate"
  );
  // ⚠️ THIS LOOP BUILT A REGEXP AND NEVER USED IT. `const re = new RegExp(...)`
  // was dead code, so the section under the heading "The fork's PROSE must not
  // describe a dead fee model" performed ZERO prose-versus-value verification —
  // its four checks asserted only that the constants are DECLARED, which the
  // section above already covers. The whole point is that the trailing comment
  // on each line agrees with the number beside it; that is now what is checked.
  for (const name of ["CREATOR_FEE_BPS", "REFERRAL_FEE_BPS", "LP_FEE_BPS", "TREASURY_FEE_BPS"]) {
    const decl = forkConsts.match(
      new RegExp(`pub const ${name}: u16 = (\\d+);([^\\n]*)`)
    );
    check(!!decl, `${name} is still declared in the fork`);
    if (decl) {
      const bps = Number(decl[1]);
      const prose = decl[2] ?? "";
      const stated = prose.match(/(\d+\.\d\d)%/);
      check(
        !!stated,
        `${name}: its comment states a percentage, so prose and value can be compared`,
        prose.trim()
      );
      check(
        !!stated && Math.abs(Number(stated[1]) - bps / 100) < 1e-9,
        `${name}: and that percentage MATCHES the value (${bps} bps = ${(bps / 100).toFixed(2)}%)`,
        stated ? `comment says ${stated[1]}%` : undefined
      );
    }
  }
}

// Labelled §4f in verify-fork-parity until it was relocated here; before that
// it was §4e, colliding with the Market-layout section. Citations to
// "fork-parity §4f" mean this block.

console.log(
  failures === 0
    ? "\nBig Red, the seed, and the chain-aware surfaces all hold.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
