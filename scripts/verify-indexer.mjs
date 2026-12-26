#!/usr/bin/env node
// The data-layer rules: fail closed, one writer per column, and never publish a
// number you did not measure.
//
// ── WHY A GATE ──
// Every defect asserted below was live in this repo and none of them was
// visible from the UI: a wrong figure and a right one look identical on a card.
// They were found by reading, and reading does not repeat.
//
// Usage: node scripts/verify-indexer.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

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
const strip = stripComments;
// The TypeScript parser, for what a regex cannot see: whether one statement
// DOMINATES another is a property of the syntax tree, not of character offsets.
const ts = createRequire(import.meta.url)("typescript");

let failures = 0;
const check = (ok, msg, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}${!ok && detail ? `\n        ${detail}` : ""}`);
};

const sweep = strip(read("src/lib/launchpad/aggregateSweep.ts"));
const janitor = strip(read("src/lib/launchpad/janitor.ts"));
const evmIndex = strip(read("src/lib/evm/indexMarkets.ts"));
const cron = strip(read("src/app/api/launchpad/evm/cron/sync/route.ts"));

console.log("\n── 1. One writer per column, partitioned by chain ──");
// Two jobs run in the SAME indexer tick and both walk TokenLaunch. The sweep
// got its partition and the janitor did not, which is the one-of-N shape.
// ⚠️ A WHOLE-FILE GREP FOR ONE WHERE-CLAUSE SPELLING. It is not bound to the
// findMany whose rows are actually iterated, so a SECOND, unpartitioned read
// feeding the same loop satisfied the section while reintroducing exactly the
// cross-chain overlap it exists to prevent. Every findMany in the file must
// carry the partition.
{
  // ⚠️ THE SCAN WINDOW WAS 400 CHARS AND THE REAL CALL WAS 383. SEVENTEEN
  //    CHARACTERS OF HEADROOM, AND ADDING THREE `select` FIELDS SPENT THEM.
  // The window is a regex bound, not part of what this section asserts — the
  // claim is "every tokenLaunch.findMany in the sweep carries the chain
  // partition". But a body that outgrew the window produced NO match, and the
  // check below then reported "aggregateSweep has 0 tokenLaunch.findMany
  // call(s)" — which reads as "the call is missing" when the call is right there
  // and merely longer than the scanner. Failing closed was correct; blaming the
  // wrong thing was not, and a future reader would go looking for a deleted
  // query. Widened well past any plausible select, and the zero case now says
  // what actually happened. Non-greedy `}\)` still stops at the first one, so a
  // wider window cannot make one match span two calls.
  const WINDOW = 4000;
  const finds = [...sweep.matchAll(/prisma\.tokenLaunch\.findMany\(\{([\s\S]{0,4000}?)\}\)/g)].map(
    (m) => m[1]
  );
  check(
    finds.length > 0,
    `aggregateSweep has ${finds.length} tokenLaunch.findMany call(s)`,
    `no call matched within ${WINDOW} characters. Either the query was removed — ` +
      `in which case this section no longer guards anything — or one body is now ` +
      `longer than the scan window and needs it widened. Check the file before ` +
      `assuming the former.`
  );
  const unpartitioned = finds.filter((f) => !/chain:\s*"solana"/.test(f));
  check(
    unpartitioned.length === 0,
    "and EVERY one reads Solana rows only — it cannot null what the EVM indexer wrote",
    unpartitioned.map((f) => f.replace(/\s+/g, " ").slice(0, 100)).join("  |  ")
  );
}
check(
  /where: \{ status: \{ in: \["LIVE", "GRADUATED"\] \}, chain: "solana" \}/.test(janitor),
  "refreshHolderCounts does too — a 0x mint would throw into its silent catch"
);
check(
  /where: \{ chain: "robinhood"/.test(evmIndex),
  "and the EVM indexer reads only chain 4663, so the partition has no overlap"
);

console.log("\n── 2. A graduated market is never priced off the frozen curve ──");
// graduate() and migrate() never touch virtualSol/virtualToken, so they freeze
// at the graduation price. Falling back to them writes a stale number with a
// fresh timestamp — which is worse than writing nothing, because nothing about
// it looks stale.
check(
  // isGraduated now comes from the CHAIN (§2b), with the mirror only as
  // fallback — a strictly stronger source than the DB read this used to pin.
  // The property under test is unchanged: a graduated market never falls back
  // to the frozen curve.
  /const isGraduated = chainGraduated \?\? launch\.status === "GRADUATED";/.test(sweep) &&
    /!isGraduated && virtualToken > 0n/.test(sweep),
  "aggregateSweep: the curve fallback is gated OFF once a market has graduated"
);
// ⚠️ AND NOTHING MAY BE APPENDED AFTER THE GATE. Both regexes above prove two
// strings EXIST; neither ties the boolean to the expression that selects the
// price. Appending one `?? reserveSpotPriceSol(virtualSol, virtualToken)` to
// the end of the ternary — a plausible "graduated tokens show no price, restore
// the fallback" revert — leaves both matching character-for-character while a
// graduated market whose pool read fails is pinned to its graduation price
// again. Pin the WHOLE expression.
check(
  /const priceSol =\s*ammPriceSol \?\?\s*\(!isGraduated && virtualToken > 0n\s*\? reserveSpotPriceSol\(virtualSol, virtualToken\)\s*: null\);/.test(
    sweep
  ),
  "and the price expression ENDS at that null — no fallback appended after the gate"
);
// ⚠️ THE LABEL IS NOT THE SKIP. `/reason: "X"/` proves a string exists; the
// `continue;` is what makes it a skip. Deleting the continue leaves the push in
// place — the market is REPORTED as skipped and then priced anyway, which is
// worse than either outcome alone. Every skip reason must be followed by one.
{
  const REASONS = [
    "GRADUATED_POOL_UNKNOWN",
    "POOL_NOT_SEEDED",
    "ZERO_TOKEN_RESERVE",
    "RATE_UNAVAILABLE",
    "NOT_A_SIGMA_MARKET",
  ];
  for (const r of REASONS) {
    const at = evmIndex.indexOf(`reason: "${r}"`);
    check(at >= 0, `indexMarkets: ${r} is a named skip reason`);
    // The continue must be the next statement, not merely somewhere below.
    const after = at >= 0 ? evmIndex.slice(at, at + 200) : "";
    check(
      /\}\);\s*continue;/.test(after),
      `indexMarkets: and ${r} actually CONTINUES — the label is not the skip`,
      after.replace(/\s+/g, " ").slice(0, 90)
    );
  }
}

console.log("\n── 2b. Graduation is read from the CHAIN, not the mirror ──");
{
  // computePatch decodes snap.finalized / snap.status and then used to ask the
  // DB whether the market had graduated, 100 lines later. A dropped Graduated
  // event is enough to desync the row — sigma-indexer logs and DISCARDS one for
  // an unindexed mint — and the market was then priced off virtual reserves
  // graduate() never touches: frozen at the graduation price, rewritten every
  // sweep with a fresh updatedAt so nothing looked stale.
  check(
    // Moved deliberately (platform-fixes F211): graduated = status graduated
    // AND migrated — `finalized` flips at curve SELLOUT, before any pool exists.
    /chainGraduated = snap\.status === "graduated" && snap\.migrated;/.test(sweep),
    "the sweep derives graduation from the decoded Market account (graduated AND migrated)"
  );
  check(
    /const isGraduated = chainGraduated \?\? launch\.status === "GRADUATED";/.test(sweep),
    "and the pricing decision uses it, with the mirror only as fallback"
  );
  check(
    !/const isGraduated = launch\.status === "GRADUATED";/.test(sweep),
    "the mirror is no longer the primary source"
  );
  // The pool fetch must agree, or a desynced row skips the pool read AND falls
  // through to the curve — the same wrong answer twice, from two places.
  check(
    /const graduated = chainGraduated \?\? launch\.status === "GRADUATED";/.test(sweep) &&
      /fetchDexPoolPriceSol\(launch, connection, chainGraduated\)/.test(sweep),
    "fetchDexPoolPriceSol is handed the same truth rather than reading the mirror itself"
  );
  // A failed read is NOT "not graduated". Null must stay null.
  check(
    /let chainGraduated: boolean \| null = null;/.test(sweep),
    "an unreadable Market account is NULL, not false"
  );
  // And the sweep HEALS the mirror rather than leaving it wrong for the next
  // reader. Additive: a status correction, never a delete.
  check(
    /patch\.status = "GRADUATED";/.test(sweep) &&
      /is graduated on chain but the row says/.test(read("src/lib/launchpad/aggregateSweep.ts")),
    "and a desynced row is corrected and logged, not silently worked around"
  );
  check(
    /else if \(!chainGraduated && launch\.status === "GRADUATED"\) \{[\s\S]{0,400}?patch\.status = "LIVE";/.test(sweep),
    "and a row marked GRADUATED with no migrated pool is walked back to LIVE (F211)"
  );
  // The indexer applies the SAME rule (graduated AND migrated): neither the
  // Graduated event nor the crash-recovery bootstrap may flip a row to
  // GRADUATED before the DEX pool exists.
  const indexer = strip(read("scripts/sigma-indexer.ts"));
  check(
    /status:\s*snapshot\.status === "graduated" && snapshot\.migrated\s*\?\s*"GRADUATED"\s*:\s*"LIVE"/.test(indexer) &&
      !/status: snapshot\.finalized \? "GRADUATED"/.test(indexer),
    "sigma-indexer bootstrap: GRADUATED only when graduated AND migrated, never at finalized"
  );
  const gradFn = indexer.slice(indexer.indexOf("async function handleGraduated"));
  const gradBody = gradFn.slice(0, gradFn.indexOf("\nasync function ") > 0 ? gradFn.indexOf("\nasync function ", 10) : undefined);
  check(
    /migrated = !!snap && snap\.status === "graduated" && snap\.migrated;/.test(gradBody) &&
      /\.\.\.\(migrated \? \{ status: "GRADUATED" as const \} : \{\}\)/.test(gradBody) &&
      !/^\s*status: "GRADUATED",/m.test(gradBody),
    "sigma-indexer handleGraduated: status flips only when the chain already says migrated"
  );
}

console.log("\n── 3. A failed read never becomes a number ──");
for (const [name, src, reasons] of [
  ["indexMarkets", evmIndex, ["RATE_UNAVAILABLE", "POOL_NOT_SEEDED", "ZERO_TOKEN_RESERVE"]],
]) {
  for (const r of reasons) {
    check(new RegExp(`reason: "${r}"`).test(src), `${name}: ${r} is a skip, with a name`);
  }
}
check(
  /volumeUsd === null \? \{\} : \{ volume24hUsd:/.test(evmIndex),
  "an unmeasured volume is OMITTED from the update, leaving the last good figure"
);
// ⚠️ THE NEGATED CONJUNCT WAS UNSATISFIABLE. `!/volumeUsd = 0;\s*\/\/ *fallback/`
// tests a STRIPPED source — stripComments deletes the `// fallback` before the
// regex ever runs — so that half of the check was always true and purely
// decorative. And the ternary above proves only that its TEXT exists, not that
// volumeUsd can still be null when that line runs: any coercion inserted
// between the catch and the update (`if (volumeUsd === null) volumeUsd = 0;`)
// leaves both green while a refused getLogs writes a confident $0.
check(
  /volumeUsd = null;/.test(evmIndex),
  "the catch sets null — a refused getLogs is not a quiet day"
);
{
  // Nothing between the declaration and the update may coerce the null away.
  const declAt = evmIndex.indexOf("let volumeUsd: number | null = null;");
  const updateAt = evmIndex.indexOf("volumeUsd === null ? {} : { volume24hUsd:");
  check(
    declAt >= 0 && updateAt > declAt,
    "the volume variable and its update site were both located"
  );
  const between = declAt >= 0 && updateAt > declAt ? evmIndex.slice(declAt, updateAt) : "";
  // `volumeUsd = 0;` IS legitimate at one site — a genuinely empty window — but
  // only when guarded by the covered/no-trades branch, never as a null coercion.
  const coercions = [...between.matchAll(/volumeUsd\s*=\s*0\b/g)].map((m) => {
    const at = m.index ?? 0;
    return between.slice(Math.max(0, at - 200), at);
  });
  check(
    coercions.every((ctx) => !/volumeUsd === null|volumeUsd == null|!volumeUsd/.test(ctx)),
    "and nothing coerces that null to 0 between the catch and the write",
    `${coercions.length} assignment(s) of 0 checked`
  );
  check(
    !/volume24hUsd:\s*\(volumeUsd \?\? 0\)/.test(evmIndex) &&
      !/volume24hUsd:\s*\(?volumeUsd \|\| 0\)?/.test(evmIndex),
    "and the write never defaults it either"
  );
}

console.log("\n── 4. The 24h window is measured, and paged without double-counting ──");
// ⚠️ THIS TESTED PROSE. It read the file RAW and matched the string
// "0.1009 s/block" — which lives in a COMMENT — so rewording it to
// "0.1009 sec per block" FAILED the gate while changing zero code bytes, and
// changing the CONSTANT the measurement justifies did not fail it at all. The
// measurement is documentation; the checkable property is the constant it
// produced, and that is asserted below from the stripped source.
check(
  /VOLUME_TOTAL_BLOCKS = 860_000n/.test(evmIndex),
  "the 24h window is the MEASURED 860,000 blocks, not a figure copied from another chain"
);
check(
  !/90_000n|9_000n\s*\*\s*10/.test(evmIndex.replace(/VOLUME_PAGE_BLOCKS = 9_000n;/, "")),
  "and the 90,000-block figure — 2.5 hours, once labelled 24h — is gone"
);
{
  const total = BigInt((evmIndex.match(/VOLUME_TOTAL_BLOCKS = ([\d_]+)n/) ?? [])[1]?.replace(/_/g, "") ?? "0");
  // 24h / 0.1009s = ~856,300 blocks. Anything materially under that is a window
  // shorter than the column's own name.
  check(
    total >= 850_000n,
    `VOLUME_TOTAL_BLOCKS covers a real 24 hours (${total} blocks)`,
    "at 0.1009 s/block, 24h is ~856,300 blocks"
  );
}
check(
  /to = from - 1n;/.test(evmIndex) && !/cursor = from;/.test(evmIndex),
  "pages hand off EXCLUSIVELY — getLogs is inclusive at both ends, so a shared boundary block double-counts"
);
// Three independent facts, not one wide span. A span stretched until it matches
// is a check that has stopped testing the thing it names.
check(
  /let covered = false;/.test(evmIndex) && !/let covered = true;/.test(evmIndex),
  "coverage starts PESSIMISTIC — it used to start true and be argued down"
);
check(
  /if \(from <= oldest\) \{/.test(evmIndex),
  "and is only granted by a page that actually reaches the oldest block"
);
check(
  /if \(!covered\) \{/.test(evmIndex),
  "and an uncovered window writes no volume at all"
);

check(
  /const volumeWindowReachable =\s*\n?\s*BigInt\(MAX_VOLUME_PAGES\) \* VOLUME_PAGE_BLOCKS >= VOLUME_TOTAL_BLOCKS;/.test(evmIndex),
  "reachability is COMPUTED from the constants, so restoring coverage re-enables paging with no other edit"
);
check(
  /if \(!volumeWindowReachable\) throw new SkipVolume\(\);/.test(evmIndex),
  "and an unreachable window skips the getLogs entirely rather than paging for a result it will discard"
);

console.log("\n── 4b. Reads that feed a money figure fail closed and do not leak ──");
{
  const report = strip(read("src/lib/treasury/report.ts"));
  // The Prisma read must be INSIDE the try. Outside it, a transient DB error
  // throws past the whole leg and discards reads that already succeeded.
  const solStart = report.indexOf("async function solanaHeldLamports");
  const solEnd = report.indexOf("\nexport async function treasuryReport", solStart);
  const solLeg = solStart >= 0 && solEnd > solStart ? report.slice(solStart, solEnd) : "";
  check(solLeg.length > 0, "solanaHeldLamports() was found, to scope the checks below");
  // ⚠️ THE -1 SENTINEL DEFEATS THIS ORDERING. String.indexOf returns -1 when the
  // needle is ABSENT, and -1 is less than every valid index — so deleting the
  // `try {` entirely made the check pass, which is the exact opposite of what it
  // exists to prove. Both needles must be PRESENT before their order means
  // anything.
  {
    const tryAt = solLeg.indexOf("try {");
    const readAt = solLeg.indexOf("prisma.tokenLaunch.findMany");
    check(tryAt >= 0, "solanaHeldLamports() has a try block at all");
    check(readAt >= 0, "and a prisma read for the try to contain");
    check(
      tryAt >= 0 && readAt >= 0 && tryAt < readAt,
      "its DB read sits INSIDE the try, like its EVM sibling"
    );
  }
  check(
    /where: \{ chain: "solana", status: "LIVE" \}/.test(solLeg),
    "and selects only LIVE rows — PENDING/FAILED have no Market PDA to read"
  );
  check(
    /orderBy: \{ createdAt: "desc" \}/.test(solLeg),
    "with an explicit order, so the scan is deterministic rather than arbitrary"
  );
  // ⚠️ THE MESSAGE NAMED `take(100)` AND NOTHING ASSERTED IT. Deleting the
  // `take:` line entirely left every solLeg check matching character for
  // character — and an unbounded scan on a long-lived indexer is the thing the
  // bound exists to prevent.
  check(
    /take: HELD_SCAN_LIMIT,/.test(solLeg),
    "and the scan is BOUNDED — take: HELD_SCAN_LIMIT, not unbounded"
  );

  const priceCache = strip(read("src/lib/execution/priceEvmToken.ts"));
  check(
    /const MAX_CACHE_ENTRIES = /.test(priceCache) && /function prune</.test(priceCache),
    "the amount-keyed price caches are bounded — the indexer process is long-lived"
  );
  // ⚠️ A `>=` THRESHOLD BELOW THE TRUE COUNT IS SLACK, AND THE SLACK GREW. There
  // are 7 prune() call sites; the floor was 5, so BOTH failureCache prunes
  // could be deleted and the count landed exactly on it. Every cache must be
  // pruned wherever it is written — checked per cache, not by a total.
  for (const cache of ["priceCache", "failureCache", "tierCache"]) {
    const writes = (priceCache.match(new RegExp(`${cache}\\.set\\(`, "g")) ?? []).length;
    const prunes = (priceCache.match(new RegExp(`prune\\(${cache},`, "g")) ?? []).length;
    check(writes > 0, `${cache} is written (${writes} site(s))`);
    check(
      prunes >= writes,
      `  and pruned at every one of them (${prunes} prune(s) for ${writes} write(s))`
    );
  }
}

console.log("\n── 5d. Every bound the treasury report has is REPORTED ──");
{
  const rep = strip(read("src/lib/treasury/report.ts"));
  // The held leg already returned `truncated` when it hit HELD_SCAN_LIMIT; the
  // POOL scan was bounded the same way and said nothing, so fees past the 100th
  // graduated market vanished from the total with no signal at all.
  check(/poolsTruncated: boolean;/.test(rep), "the pool leg carries a truncation flag");
  // ⚠️ SCOPED TO THE POOL SCAN, NOT BOUND BY A COMMA. This grepped the whole
  // file and reached the pool leg only because prettier wrapped that one return
  // object — the held and Solana legs make the same assignment with no trailing
  // comma. Collapsing the pool leg's return onto one line failed it on correct
  // code, and a wrapped copy anywhere else would answer for a pool leg that had
  // lost its own. Read the function the message is about.
  const poolScan = rep.match(/async function evmPoolFeesWei\([\s\S]*?\n\}/)?.[0] ?? "";
  check(poolScan.length > 0, "the pool scan function was found");
  check(
    /truncated:\s*rows\.length\s*>=\s*HELD_SCAN_LIMIT\b/.test(poolScan),
    "and its truncation flag is set from the scan's own bound, not hardcoded"
  );
  // ⚠️ AND IT MUST REACH THE LEG. The flag being DECLARED and being SET says
  // nothing about the value travelling from the scan to the object the caller
  // reads. `poolsTruncated: pools.truncated` is the one line that carries it,
  // and no gate in the repo named it — the one-of-N counting built for the
  // held leg's twin was never applied here.
  check(
    /poolsTruncated: pools\.truncated,/.test(rep),
    "and the scan's flag is carried onto the leg the caller reads"
  );
  check(
    /l\.poolsTruncated/.test(rep.slice(rep.indexOf("const degraded = legs.some("), rep.indexOf("const degraded = legs.some(") + 400)),
    "and it DEGRADES the total — a bounded scan is not a complete one"
  );
  // ⚠️ AND IT MUST REACH THE CALLER, WITH A REASON. The chain above stopped one
  // hop short of the object anyone reads: /api/treasury/summary, the report's
  // only consumer, mapped each leg to {chain, unclaimed, held,
  // heldMarketsScanned, heldTruncated, reason} and dropped every pool field,
  // while the leg's reason ignored truncation. A report degraded only by a
  // truncated pool scan returned `total: null, degraded: true, reason: null`.
  const summaryRoute = strip(read("src/app/api/treasury/summary/route.ts"));
  for (const field of ["poolsScanned", "poolsUnaccounted", "poolsTruncated", "heldTruncated"]) {
    check(
      new RegExp(`\\b${field}: l\\.${field},`).test(summaryRoute),
      `the summary route carries ${field} to the caller`
    );
  }
  check(
    /if \(pools\.truncated\) \{\s*reasons\.push\(/.test(rep) && /if \(held\.truncated\) \{\s*reasons\.push\(/.test(rep),
    "and a scan truncated at its bound gives the leg a REASON, pool and held alike"
  );
  // ⚠️ AND THE SOLANA LEG'S REASON NAMES WHAT FAILED. It was one string, "SOL/USD
  // rate unavailable.", for every missing held figure — a failed database read,
  // an undecodable market, no RPC — including when the same oracle had just
  // priced the balance beside it; and a truncated held scan had no reason at all.
  check(
    /held\.failure === "no-rpc"/.test(rep) &&
      /held\.failure === "undecodable"/.test(rep) &&
      !/\{ reason: "SOL\/USD rate unavailable\." \}/.test(rep),
    "and the Solana leg's reason names the failed read, not the oracle every time"
  );
  check(
    (rep.match(/if \(held\.truncated\) \{\s*reasons\.push\(/g) ?? []).length === 2,
    "and a truncated held scan gives a reason on BOTH chains"
  );
  // ⚠️ AND THE ABI'S FIELD NAMES MUST MATCH THE CONTRACT. This decode is
  // positional, so a mislabelled slot is latent rather than broken — until
  // somebody reads the field by the name it was given. `lastActivityAt` sat
  // where the contract declares `createdAt`, and both sibling copies of the
  // same ABI had it right.
  const curveStruct =
    strip(read("contracts/evm/SigmaBondingCurve.sol")).match(/struct Market \{[\s\S]*?\n    \}/)?.[0] ?? "";
  // ⚠️ THE PARSER RECOGNISED THREE TYPES AND SILENTLY DROPPED THE REST.
  // `address|uint\d+|bool` covers every field the struct happens to hold TODAY,
  // which is exactly why the gap is invisible: a field of any other Solidity
  // type (bytes32, int256, an enum, a nested struct) would vanish from BOTH
  // sides of the comparison, so a field added to the contract and omitted from
  // the ABI would pass the alignment check while the real positional decode
  // shifted underneath it. Match any declaration, then prove the parse is
  // complete by counting the struct's own lines.
  const onChainOrder = [...curveStruct.matchAll(/^\s{8}([A-Za-z_][\w.\[\]]*)\s+(\w+);/gm)].map(
    (m) => m[2]
  );
  {
    // Every non-blank, non-comment, non-brace line inside the struct should
    // have produced exactly one field. If it did not, the parser is dropping
    // something and the comparison below is over a subset.
    const declLines = curveStruct
      .split("\n")
      .slice(1, -1)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("//") && !l.startsWith("/*") && !l.startsWith("*") && l !== "}");
    check(
      onChainOrder.length === declLines.length,
      `the struct parser reads EVERY field (${onChainOrder.length} parsed of ${declLines.length} declaration lines)`,
      declLines.filter((l) => !onChainOrder.some((n) => l.includes(` ${n};`))).join(" | ")
    );
  }
  const abiBlock = rep.match(/outputs: \[([\s\S]*?)\],\s*\}/)?.[1] ?? "";
  const abiOrder = [...abiBlock.matchAll(/name: "(\w+)"/g)].map((m) => m[1]);
  check(onChainOrder.length > 10, `the Market struct declares ${onChainOrder.length} fields`);
  check(
    abiOrder.length === onChainOrder.length,
    `and the report's ABI declares the same count (${abiOrder.length} vs ${onChainOrder.length})`,
    `abi: ${abiOrder.join(",")}`
  );
  // ⚠️ THE DETAIL NAMED THE WRONG ABI FIELD, AND SO MISDIRECTED THE FIX.
  // `onChainOrder.filter(...)` produces a COMPACTED array, and the detail then
  // indexed `abiOrder` with the position inside THAT array — not the position
  // in the struct. With a mismatch at struct index 12, the message reported
  // whatever the ABI has at index 0. On a positional-tuple decode, the whole
  // point of the message is to say WHICH slot moved; naming the wrong one sends
  // the reader to a field that is fine. Keep the real index.
  const mismatch = onChainOrder
    .map((n, i) => ({ i, n }))
    .filter(({ i, n }) => abiOrder[i] !== n);
  check(
    mismatch.length === 0,
    "and every field is at the same INDEX with the same NAME",
    mismatch.map(({ i, n }) => `[${i}] struct ${n} vs abi ${abiOrder[i] ?? "(missing)"}`).join(", ")
  );
  // ⚠️ AND EVERY OTHER CONSUMER OF THE SAME POSITIONAL TUPLE.
  // The alignment above read report.ts alone. Three files decode `markets()` by
  // position: report.ts, indexMarkets.ts and api/launchpad/evm/record/route.ts.
  // indexMarkets derives MARKET_POOL_INDEX from its OWN ABI, so a drifted ABI
  // there was self-consistent: `findIndex("pool")` returned the wrong slot and
  // both this section and §5c stayed green.
  // A consumer may legitimately declare a PREFIX — record/route.ts declares 15
  // of 17 and reads only m[0] and m[1] — so the rule is: every declared name
  // matches the struct at its index, and no positional read reaches past what
  // the consumer declared. Demanding the full tuple of all three would fail on
  // correct code.
  for (const f of ["src/lib/treasury/report.ts", "src/lib/evm/indexMarkets.ts", "src/app/api/launchpad/evm/record/route.ts"]) {
    const src = strip(read(f));
    const outs = /name:\s*"markets"[\s\S]*?outputs:\s*\[([\s\S]*?)\]\s*,?\s*\}/.exec(src)?.[1] ?? "";
    const names = [...outs.matchAll(/name:\s*"(\w+)"/g)].map((m) => m[1]);
    check(names.length > 0, `${f}: its markets() ABI was found`);
    const drift = names.map((n, i) => ({ i, n })).filter(({ i, n }) => onChainOrder[i] !== n);
    check(
      drift.length === 0,
      `  and its ${names.length} declared field(s) are a correct PREFIX of the ${onChainOrder.length}-field struct`,
      drift.map(({ i, n }) => `[${i}] abi ${n} vs struct ${onChainOrder[i] ?? "(none)"}`).join(", ")
    );
    const reads = [...src.matchAll(/\bm\[(\d+)\]/g)].map((m) => Number(m[1]));
    const maxRead = reads.length ? Math.max(...reads) : -1;
    check(
      maxRead < names.length,
      `  and no positional read reaches past it (max m[${maxRead}] of ${names.length})`
    );
  }
}

console.log("\n── 5e. The creator leg is DIVIDED by three sliders summing to the leg — no destination radio ──");
{
  // ⚠️ INVERTED AGAIN, DELIBERATELY (docs/fee-split-pivot-2026-10-11.md §6.7).
  // This section pinned a refusal, then the opposite — a one-of destination
  // radio (`FeeDestination`) whose DEFAULT was the retired rebate kind. The
  // founder scrapped that kind and the whole one-of model with it: the
  // creator leg is not sent to ONE place any more, it is DIVIDED at creation
  // across the team wallet, the dev and holders by three whole-bps sliders
  // whose sum must equal the chain's leg (50 Solana / 70 EVM), gated LIVE in
  // the form and AGAIN at submit, through the one rule in fees.ts
  // (`splitSumIsValid` / `creatorLegBpsFor`). Stream C2 builds the form; this
  // pins its shape, and is red until that lands — which is the point.
  const form = strip(read("src/components/launchpad/LaunchCreateInline.tsx"));
  check(
    !/type FeeDestination\b/.test(form) && !/setDestination\(/.test(form) && !/cashback/i.test(form),
    "the destination radio is GONE — no FeeDestination union, no setDestination, and the retired kind is not named"
  );
  check(
    /teamBps/.test(form) && /devBps/.test(form) && /holdersBps/.test(form),
    "and the form carries the three shares — teamBps, devBps, holdersBps"
  );
  const rangeInputs = (form.match(/type="range"/g) ?? []).length;
  check(
    rangeInputs >= 3,
    `and at least three range inputs exist for them (${rangeInputs} found — the Big Red and Marketing sliders may add to the count, never subtract)`
  );
  check(
    /creatorLegBpsFor\(/.test(form) || /splitSumIsValid\(/.test(form),
    "and the slider bounds / sum gate read the chain's leg from fees.ts (creatorLegBpsFor / splitSumIsValid), never a typed 50 or 70"
  );
  // The sum gate twice: once LIVE (the `valid` / disabled state) and once in
  // the submit handler, so a stale button state cannot let an invalid split
  // through to a signature.
  const sumGates = (form.match(/splitSumIsValid\(/g) ?? []).length;
  check(sumGates >= 2, `and the sum rule is applied at least twice — live and at submit (${sumGates} call(s) to splitSumIsValid)`);
  const subStart = form.search(/(async )?function handleSubmit|const handleSubmit/);
  const body = subStart < 0 ? "" : form.slice(subStart, subStart + 12000);
  check(subStart >= 0, "the submit handler was located");
  check(/splitSumIsValid\(/.test(body), "and the submit handler itself refuses a split that does not sum to the leg");
}

console.log("\n── 5c. The permissionless migrate path is discoverable ──");
{
  // ⚠️ THE FALLBACK DEPLOYED A POOL NOBODY COULD FIND. migrateStalled() creates
  // its own pool through the factory and only EMITTED the address; nothing here
  // indexes that event, and TokenLaunch.poolAddress has exactly one writer —
  // scripts/evm/deploy-pool.ts, the AUTHORITY flow migrateStalled exists to
  // replace. So a market that took the fallback had a real, seeded pool no
  // off-chain reader could learn: GRADUATED_POOL_UNKNOWN forever, unpriced, and
  // stuck at LIVE because the `continue` sat before the only status write —
  // which also hid it from the treasury's pool scan, since that selects on
  // status GRADUATED.
  const curveSrc2 = strip(read("contracts/evm/SigmaBondingCurve.sol"));
  check(
    /address pool;/.test(curveSrc2),
    "the Market records its pool on chain"
  );
  // ⚠️ INSIDE _migrateInto, AND BOTH PATHS THROUGH IT. This was a whole-file
  // grep for one assignment used to assert a property of TWO code paths. Moving
  // `m.pool = pool;` into migrate() alone kept it matching while
  // migrateStalled() — the permissionless exit — recorded nothing again.
  const fnBody = (name) => {
    const at = curveSrc2.indexOf(`function ${name}(`);
    if (at < 0) return "";
    const next = curveSrc2.indexOf("\n    function ", at + 1);
    return curveSrc2.slice(at, next < 0 ? curveSrc2.length : next);
  };
  check(/m\.pool = pool;/.test(fnBody("_migrateInto")), "and _migrateInto itself writes it");
  check(
    /_migrateInto\(/.test(fnBody("migrate")) && /_migrateInto\(/.test(fnBody("migrateStalled")),
    "and BOTH migrate() and migrateStalled() go through _migrateInto"
  );
  // Appended, never inserted: the getter returns a tuple read positionally.
  const structBody = curveSrc2.match(/struct Market \{[\s\S]*?\n    \}/)?.[0] ?? "";
  check(structBody.length > 0, "the Market struct was found");
  // ⚠️ THE TAIL, IN ORDER — AND THE BRITTLENESS IS THE POINT.
  // This pinned `address pool;` as the last field. E3 appended
  // `uint64 tradingStartsAt;` and this check went red, which is exactly what it is
  // for: it forces whoever grows the struct to come here and say so, rather than
  // letting an append slide past and an INSERT slide past with it. Naming the last
  // two rather than only the last means an insertion between them is caught too.
  //
  // Growing the struct means appending to this list. Reordering it to make a red
  // check green would be reordering the struct's positional contract.
  const STRUCT_TAIL = ["address pool;", "uint64 tradingStartsAt;"];
  const tailFound = [...structBody.matchAll(/^\s*(address|bool|uint\d+|uint256)\s+\w+;/gm)]
    .map((m) => m[0].trim())
    .slice(-STRUCT_TAIL.length);
  check(
    JSON.stringify(tailFound) === JSON.stringify(STRUCT_TAIL),
    `and the struct's last ${STRUCT_TAIL.length} fields are unchanged and in order — an inserted one silently re-indexes every positional reader`,
    `expected [${STRUCT_TAIL.join(" | ")}], found [${tailFound.join(" | ")}]`
  );

  check(
    /\{ name: "pool", type: "address" \}/.test(evmIndex),
    "the indexer's ABI declares it"
  );
  check(
    /const MARKET_POOL_INDEX = \(\(\) => \{/.test(evmIndex) &&
      /outs\.findIndex\(\(o\) => o\.name === "pool"\)/.test(evmIndex),
    "and its tuple index is DERIVED from that ABI, not typed — a hand-written index is how a positional reader drifts"
  );
  check(
    // ⚠️ WHICH SIDE OF THE `??`. This was `/const knownPool =/` plus an
    // adjacency test for the two names, satisfied identically when the
    // preference is INVERTED — the row winning over the chain, which is the
    // defect the check exists to prevent. Pin the ternary's shape: the chain
    // value is the condition and the consequent, the row is the fallback.
    // ⚠️ AND THE SPAN MUST NOT CROSS A `?`. My first version used
    // `[\s\S]{0,200}?` between the condition and the ternary, so
    // `? row.poolAddress ?? onChainPool` MATCHED IT: the `\?` bound the SECOND
    // `?` of the `??`, leaving " onChainPool :" to satisfy the rest. The
    // inverted preference — the row winning over the chain, exactly the defect
    // this guards against — passed. `[^?]*` cannot reach past the ternary's
    // own `?`.
    /const knownPool =\s*onChainPool &&[^?]*\?\s*onChainPool\s*:\s*row\.poolAddress/.test(
      evmIndex
    ),
    "the indexer prefers the chain and falls back to the row"
  );
  check(
    /patchPoolAddress = onChainPool\.toLowerCase\(\);/.test(evmIndex),
    "and HEALS the row when the chain knows a pool it does not"
  );
  // The dead end must flip the status BEFORE it gives up.
  const deadEnd = evmIndex.slice(
    evmIndex.indexOf("} else if (graduated) {"),
    evmIndex.indexOf('reason: "GRADUATED_POOL_UNKNOWN"')
  );
  check(
    /status: "GRADUATED"/.test(deadEnd),
    "and a market it still cannot price is at least marked GRADUATED, so the treasury scan can see it"
  );
}

console.log("\n── 5f. A migrated market's pool is confirmed against PoolCreated ──");
{
  // Phase 2 (2026-11-13). markets().pool is the curve's word and the row is
  // ours; neither proves the pool was deployed FOR THIS TOKEN BY THIS CURVE.
  // The one log that does is PoolCreated(pool, token, launchpad) from the
  // factory the curve names in poolFactory(). A mismatch must be a SKIP that
  // writes nothing — a wrong pool on the row prices the market off someone
  // else's reserves and routes trades into it.
  const pe = strip(read("src/lib/evm/poolEvents.ts"));
  // ONE copy of the event ABIs: tradeAbi.ts (pinned against the compiled
  // contracts by verify-trade-abi §6). poolEvents takes its three from there
  // and declares no event literal of its own, so the indexer's topics and the
  // trade core's receipt decoders cannot drift apart.
  const tabi = strip(read("src/lib/evm/tradeAbi.ts"));
  check(
    /event PoolCreated\(address indexed pool, address indexed token, address indexed launchpad\);/.test(
      strip(read("contracts/evm/SigmaPoolFactory.sol"))
    ) &&
      /name: "pool", type: "address", indexed: true \},\s*\{ name: "token", type: "address", indexed: true \},\s*\{ name: "launchpad", type: "address", indexed: true \}/.test(tabi),
    "tradeAbi's PoolCreated ABI is the factory's, field for field"
  );
  check(
    /event Swap\(address indexed trader, bool quoteIn, uint256 amountIn, uint256 amountOut, uint256 fee\);/.test(
      strip(read("contracts/evm/SigmaPool.sol"))
    ) &&
      /name: "trader", type: "address", indexed: true \},\s*\{ name: "quoteIn", type: "bool", indexed: false \},\s*\{ name: "amountIn", type: "uint256", indexed: false \},\s*\{ name: "amountOut", type: "uint256", indexed: false \},\s*\{ name: "fee", type: "uint256", indexed: false \}/.test(tabi),
    "and its Swap ABI is the pool's, field for field"
  );
  check(
    /import \{[^}]*\bPOOL_FACTORY_EVENTS_ABI\b[^}]*\} from "\.\/tradeAbi"/.test(pe) &&
      /POOL_CREATED_EVENT = POOL_FACTORY_EVENTS_ABI\[0\]/.test(pe) &&
      /POOL_SWAP_EVENT = POOL_EVENTS_ABI\[1\]/.test(pe) &&
      /CURVE_TRADE_EVENT = CURVE_EVENTS_ABI\[0\]/.test(pe) &&
      !/type: "event"/.test(pe),
    "poolEvents takes all three event ABIs from tradeAbi.ts and declares none of its own (one copy)"
  );
  {
    const core = strip(read("src/lib/evm/evmTradeCore.ts"));
    // One exception since 2026-12-24: walletTrades looks for the one trade this
    // wallet just sent. It names the venue and the trader, and spans the blocks
    // between the send and the trade's own deadline, so no chunk is needed.
    const own = core.slice(core.indexOf("async function walletTrades("), core.indexOf("async function walletTrades(") + 900);
    check(
      (core.match(/client\.getLogs\(/g) ?? []).length === 2 &&
        (own.match(/client\.getLogs\(\{ \.\.\.range, event: \w+, args: \{[^}]*\btrader: ctx\.account \} \}\)/g) ?? []).length === 2 &&
        /const range = \{ address: t\.venue\.address, fromBlock: t\.since \+ 1n, toBlock: upTo, strict: true \} as const;/.test(own) &&
        !/export async function readPool(Created|Swaps)\b/.test(core),
      "the trade core reads no logs but this wallet's own trade at one venue since its send (ranged reads go through poolEvents)"
    );
  }
  // The factory comes from the CURVE, never a constant.
  // The one place the address may appear is the deploy-block TABLE, keyed by
  // (chain, factory): it bounds the scan, it never supplies the factory. The
  // lookup is fed the factory read from the curve, so a redeployed factory
  // misses the table and is scanned from 0 (slow, never wrong).
  const peNoTable = pe.replace(/export const FACTORY_DEPLOY_BLOCKS[^;]*;/, "");
  check(
    /functionName: "poolFactory"/.test(pe) && !/0xB4D08a34cf649a5c6dc18cc80f446E218ad33304/i.test(peNoTable + evmIndex),
    "the factory address is read from curve.poolFactory(), not hardcoded (outside the deploy-block table)"
  );
  check(
    /factoryDeployBlock\(args\.chainId, factory\)/.test(pe) &&
      pe.indexOf('functionName: "poolFactory"') < pe.indexOf("factoryDeployBlock(args.chainId, factory)"),
    "the provenance scan starts at the deploy block of the factory the CURVE names (one request, not 16)"
  );
  check(
    /args: \{ curve: Address; token: Address; pool: Address/.test(pe) &&
      /token: args\.token,\s*launchpad: args\.curve,/.test(pe),
    "and the PoolCreated scan filters on BOTH the token and the launchpad topic (the factory is permissionless)"
  );
  check(
    /reason: "POOL_CREATED_MISMATCH"/.test(pe) && /reason: "POOL_CREATED_AMBIGUOUS"/.test(pe),
    "a different pool, or more than one, is a named refusal — never a pick"
  );
  // In indexMarkets: inside the priced-from-pool branch, BEFORE the reserves
  // read and before patchPoolAddress, and the failure CONTINUES.
  const branch = evmIndex.slice(evmIndex.indexOf("if (graduated && knownPool) {"), evmIndex.indexOf("} else if (graduated) {"));
  const provAt = branch.indexOf("confirmPoolProvenanceCached(");
  check(provAt >= 0, "indexMarkets confirms the pool inside the graduated-with-pool branch");
  check(
    provAt >= 0 && provAt < branch.indexOf('functionName: "reserveQuote"') && provAt < branch.indexOf("patchPoolAddress ="),
    "and before it reads the pool's reserves or heals the row's poolAddress"
  );
  check(
    /if \(!prov\.ok\) \{\s*skipped\.push\(\{ mint: row\.mint, reason: `POOL_PROVENANCE_\$\{prov\.reason\}[^`]*` \}\);\s*continue;/.test(branch),
    "and a failed confirmation is a skip WITH ITS REASON that CONTINUES — nothing is written"
  );
  check(
    /reason: "POOL_PROVENANCE_DEFERRED" \}\);\s*continue;/.test(branch),
    "and a deferred (over-budget) confirmation also continues rather than pricing unconfirmed"
  );
  // Still one writer for poolAddress in src/: this file.
  const writers = (() => {
    const out = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        const rel = path.join(d, e.name);
        if (e.isDirectory()) walk(rel);
        else if (/\.(ts|tsx)$/.test(e.name) && /poolAddress:\s*patchPoolAddress|data:\s*\{[^}]*poolAddress:/.test(strip(read(rel)))) out.push(rel);
      }
    };
    walk("src");
    return out;
  })();
  check(
    writers.length === 1 && writers[0] === "src/lib/evm/indexMarkets.ts",
    "TokenLaunch.poolAddress still has ONE writer under src/ (indexMarkets)",
    writers.join(", ")
  );

  // The trades route: a Robinhood tape may now be served, but STATS stay null
  // and the unsupported answer still names why.
  const tradesRoute = strip(read("src/app/api/launchpad/[mint]/trades/route.ts"));
  const feed = strip(read("src/lib/evm/evmTradesFeed.ts"));
  check(
    /stats: null,\s*statsUnsupported: "EVM_STATS_NOT_INDEXED"/.test(feed) && !/stats: \{/.test(feed),
    "the EVM tape never fills `stats` — a ~6 h scan cannot back a 24h/7d/all card"
  );
  check(
    /usdAtReadTime/.test(feed) && /nativeSpotToMicroUsd\("ROBINHOOD"/.test(feed) && !/\bsol: /.test(feed),
    "its USD is ETH × the spot rate AT READ TIME (named so), and no ETH figure sits in a `sol` slot"
  );
  check(
    /confirmPoolProvenanceCached\(/.test(feed) && /EVM_ERC20_QUOTE_POOL_NOT_SUPPORTED/.test(feed),
    "it reads only a provenance-confirmed pool, and refuses an ERC-20-quote pool by name"
  );
  check(
    tradesRoute.indexOf("readEvmTradeTape(") > tradesRoute.indexOf("isEvmMintParam(mint)") &&
      tradesRoute.indexOf("readEvmTradeTape(") < tradesRoute.indexOf("prisma."),
    "the route reaches the EVM tape inside its chain branch, before any Solana table read"
  );
}

console.log("\n── 5b. The market cap is the whole coin, on both chains ──");
{
  // Founder 2026-12-25: a coin's market cap is its price × every token it has.
  // It used to leave out what the curve and the pool hold. A new coin read $0,
  // one at its $30K unlock read about $22K, and the Robinhood half had to be
  // guarded against a +26.09% jump at graduation and against a stranger's
  // liquidity moving the /dex board. The whole supply moves with nothing but the
  // price, so neither can come back.
  check(
    /const marketCapUsd = priceUsd \* Number\(TOTAL_SUPPLY_WHOLE\);/.test(evmIndex) &&
      /const TOTAL_SUPPLY_WHOLE = 1_000_000_000n;/.test(evmIndex),
    "Robinhood: the price times all 1,000,000,000 tokens"
  );
  check(
    !/circulatingWhole|notCirculating|poolLocked|lpAllocation/.test(evmIndex),
    "  and nothing the curve or the pool holds is taken off it"
  );
  // The figure is only right while the token can neither be minted again nor
  // burned: the supply is fixed in the constructor.
  const evmToken = strip(read("contracts/evm/SigmaLaunchToken.sol"));
  check(
    /_mint\(launchpad_, totalSupply_\);/.test(evmToken) && (evmToken.match(/_mint\(/g) ?? []).length === 1 && !/_burn\(/.test(evmToken),
    "  and that supply is minted once and never burned"
  );
  check(
    /const supply = await fetchMintSupply\(launch\.mint, connection\);/.test(sweep) &&
      /if \(supply !== null\) \{\s*const marketCap = \(Number\(supply\) \/ 10 \*\* TOKEN_DECIMALS\) \* priceUsd;/.test(sweep),
    "Solana: the price times the mint's own supply, and nothing is written when it can't be read"
  );
  check(!/Number\(launch\.circulatingRaw\)/.test(sweep), "  and not the running total of tokens bought");
}

console.log("\n── 6. Bonding progress is measured against the launch's OWN chain ──");
{
  // Six surfaces each carried their own `85` (and two carried `116`, a figure
  // neither chain has ever used) plus their own `raisedLamports / 1e9`. Every
  // Robinhood market was therefore rendered as a fraction of SOLANA's
  // threshold, in SOLANA's unit, from a column no EVM writer populated — a bar
  // that could not move, on the wrong chain's denominator.
  const prog = strip(read("src/lib/launchpad/bondingProgress.ts"));
  check(
    /solana: 85_000_000_000n/.test(prog) && /robinhood: 4_200_000_000_000_000_000n/.test(prog),
    "one module holds both graduation points, in each chain's own raw units"
  );
  check(
    /return null;/.test(prog) && !/return 0;/.test(prog),
    "and an unmeasurable progress is NULL, never 0"
  );

  // ⚠️ NO SURFACE MAY DIVIDE THE RAW COLUMN BY 1e9 ON ITS OWN. That column holds
  // lamports on Solana and wei on Robinhood; a bare /1e9 is a wrong number by a
  // factor of a billion on one of them.
  //
  // ⚠️⚠️ THE SURFACE LIST IS DISCOVERED, NOT TYPED. It used to be five paths
  // written out by hand — the five that were fixed when this check was added.
  // A SIXTH, src/app/(app)/trade-view-v2/[mint]/page.tsx, was never in the list
  // and still carried `Number(row.raisedLamports) / 1e9`, so a 4.2 ETH raise
  // reached the trade view as 4,200,000,000 and its bonding footer rendered
  // "$840,000,000,000 in bonding curve" at the SOL rate. The check was green
  // the whole time: it was asked about five files and answered about five files.
  //
  // So the tree is walked. Any file under src/ that mentions the column is in
  // scope automatically, which is the only version of this check that a NEW
  // surface cannot be added behind.
  // ── EXEMPTIONS, EACH CONDITIONAL ON THE PROPERTY THAT MAKES IT SAFE ──
  // A bare list of names is exactly the enumeration that failed above, so an
  // exemption is only honoured while the reason for it still holds in the file.
  // If someone widens the Solana sweep to EVM rows, its exemption evaporates
  // and this section fails — which is the behaviour a hand-written skip list
  // cannot have.
  const EXEMPT = {
    // Owns both chains' scales — this is where the knowledge lives.
    "src/lib/launchpad/bondingProgress.ts": (src) =>
      /NATIVE_RAW_PER_UNIT/.test(src) && /robinhood: 1_000_000_000_000_000_000n/.test(src),
    // Writes wei into the column; speaks EVM units by definition.
    "src/lib/evm/indexMarkets.ts": (src) => /raisedLamports: realQuoteReserves/.test(src),
    // ⚠️ aggregateSweep.ts USED TO BE EXEMPT HERE AND NO LONGER IS — IT PASSES THE
    //    RULE. The exemption read `/chain: "solana"/` and gave as its reason
    // "reads ONLY Solana rows, so lamports is the fact here, not an assumption".
    // That premise stopped being true: a Solana market can be QUOTE-DENOMINATED,
    // because the QuoteConfig PDA reinterprets the same u64 as the pair asset's
    // base units. `chain: "solana"` establishes the CHAIN and says nothing about
    // the DENOMINATION — a condition testing a property the claim does not rest
    // on, which is how an exemption outlives its reason silently.
    //
    // The first attempt at a repair was to make the condition assert the quote
    // guard instead (`/if \(!isQuoteMarket && /`). That was ALSO wrong, and
    // measurably: deleting the guard from the SOL-scaled block left the gate
    // green, because the file has three `isQuoteMarket` branches and a file-wide
    // regex cannot tell which site it matched. Presence somewhere is not the
    // relation.
    //
    // The right answer turned out to be that the file needs no exemption. Its two
    // divides are `oldestRaw / 1e12 / 1e9` (dividend `1e12`) and
    // `Number(oldestSwap.solLamports) / LAMPORTS_PER_SOL` — neither dividend names
    // the raise, so the structural per-divide rule below clears both on their own
    // merits. An exemption that exempts nothing is a door left open for whatever
    // gets written in that file next.
  };
  const tsFiles = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") continue;
        walk(rel);
      } else if (/\.tsx?$/.test(entry.name)) {
        tsFiles.push(rel);
      }
    }
  })("src");
  // src/app/audit/ is the findings ARCHIVE: prose describing defects that were
  // already fixed, including the stale 116 figure by name. Quoting a defect is
  // not committing it, and a gate that cannot tell the difference would push
  // the next author to delete the record rather than the bug.
  // ⚠️ ONE VOCABULARY FOR BOTH HALVES OF THE SCAN.
  // The walk selected files by `/raisedLamports/` alone while the per-divide
  // test below accepted SEVEN spellings. So a file that handles the raw raise
  // under any of the other six — `raisedRaw`, `raisedNative`, a bare `lamports`,
  // `wei`, `rawRaise`, `realQuoteReserves` — was never opened at all, and the
  // careful per-divide judgement never ran on it. The narrower half decided the
  // scope; the wider half only decided what to say about files already in it.
  // ⚠️ AND IT NAMES THE RAISE, NOT ANY NATIVE BALANCE. The per-divide list used
  // to include a bare `lamports` and a bare `wei`. That was invisible while the
  // walk only opened files matching `raisedLamports`; widening the walk exposed
  // it immediately, flagging five correct files that convert a WALLET BALANCE
  // for display (`lamports / LAMPORTS_PER_SOL` in privy/balances, the bounty
  // modal, the diamonds provider…). This section's own comment says the rule is
  // "no surface scales the RAW RAISE", and a wallet balance is not the raise.
  // Both halves now use the same raise-specific vocabulary — which is the point
  // of hoisting it, and would have been wrong to hoist without narrowing.
  const NATIVE_SUBJECT =
    /raisedLamports|raisedRaw|raisedNative|raisedWei|rawRaise|realQuoteReserves|real_sol_reserves/;
  // ⚠️ AND THE WALK READS WHAT THE JUDGEMENT READS — STRIPPED SOURCE.
  // The walk tested RAW text while every divide below is judged on stripped
  // text, so a file could be selected, or skipped, by its comments. Measured:
  // 24 files selected over raw source, 19 over stripped — five selected only
  // because a COMMENT names the raise (PreSaleCueCard, cuecards/seeds,
  // cuecards/types, marketDecode, useSigma). Scope and judgement now read the
  // same input.
  const touchers = tsFiles
    .filter((f) => !f.startsWith("src/app/audit/"))
    .filter((f) => NATIVE_SUBJECT.test(strip(read(f))));
  check(
    touchers.length >= 6,
    `the walk finds the surfaces that touch the column (found ${touchers.length})`,
    "a walk that finds nothing would pass every check below vacuously"
  );
  // Walk left from a `/` across ONE balanced expression and return the dividend.
  // Stops at a paren/bracket it did not open, or at any depth-0 operator or
  // statement delimiter — so `Number(row.raisedLamports)`, `raw`, and
  // `launch.raisedLamports` each come back whole, and a preceding `=` or `,` is
  // not swallowed. This is the operand, not a neighbourhood: it is the whole
  // point of the change below.
  // ⚠️ NEWLINE IS NOT A BOUNDARY, AND INCLUDING IT MADE THIS RULE A NET
  //    REGRESSION AGAINST THE 240-CHARACTER WINDOW IT REPLACED.
  // The break set used to contain "\n". Prettier wraps a long expression before
  // its operator, so `Number(row.raisedLamports)\n  / 1e9` — which is what this
  // codebase's own formatter produces once the line passes printWidth — left the
  // walk with an EMPTY dividend, the rule never armed, and the divide was missed.
  // Measured over ten spellings against the old proximity rule: two regressions,
  // zero improvements, on exactly the two line-wrapped forms. The commit that
  // introduced this helper claimed it was strictly better; it was not.
  //
  // A newline is whitespace in an expression, so the walk crosses it and stops at
  // a real delimiter instead: `;`, a brace, or a depth-0 operator. Statements are
  // still bounded because `;` is in the set. If a file with no semicolons ever let
  // the walk run into a preceding statement, the dividend grows and the rule
  // becomes MORE likely to flag — false-FAIL polarity, which is loud, not silent.
  // Measured after the change: the nine benign divides in the tree are still
  // clean, so that over-reach is theoretical here.
  //
  // MUST_DETECT below carries both wrapped forms, because the self-test that
  // shipped with this helper had four cases and none of them wrapped — blind to
  // precisely the spellings the helper broke.
  const dividendOf = (text, at) => {
    let depth = 0;
    let i = at - 1;
    while (i >= 0) {
      const c = text[i];
      if (c === ")" || c === "]") depth++;
      else if (c === "(" || c === "[") {
        if (depth === 0) break;
        depth--;
      } else if (
        depth === 0 &&
        (c === ";" || c === "{" || c === "}" || c === "," || c === "=" ||
         c === "?" || c === ":" || c === "<" || c === ">" || c === "+" ||
         c === "-" || c === "*" || c === "/" || c === "&" || c === "|")
      ) break;
      i--;
    }
    return text.slice(i + 1, at).trim();
  };
  const dividers = [];
  for (const f of touchers) {
    const src = strip(read(f));
    const exemption = EXEMPT[f];
    if (exemption) {
      check(exemption(src), `${f}: its exemption from the scale rule still holds`);
      continue;
    }
    // The divide and the column need not be adjacent — `const raw =
    // row.raisedLamports` on one line and `Number(raw) / 1e9` a few lines later
    // is the same defect. So: does this file scale the RAW RAISE by a native
    // unit at all?
    //
    // ⚠️ THERE IS NO HELPER ESCAPE ANY MORE, BECAUSE IT EXEMPTED NOTHING CORRECT.
    // It began file-wide (`viaHelper`), was narrowed to a 240-character
    // neighbourhood, then to the divide's physical line — and every version was
    // still a PROXIMITY test: a helper's NAME on the same line exempted a divide
    // that did not go through it (`if (bondingProgressPct(x) > 0) y = raw / 1e9`).
    // Before tightening it a fourth time, the scan was run over every toucher in
    // the tree: the escape exempted ZERO divides. A helper takes the raw figure
    // and scales it internally, so a divide that genuinely sits inside a helper
    // call is dividing TWICE — a defect, not an exemption. The escape protected
    // no correct code; it only left a door. A file that genuinely needs a divide
    // belongs in EXEMPT above, by name, with a reason the gate re-checks.
    // ⚠️ AND BIGINT DIVISORS. The `\b` added when this alternation was widened
    // to include `1000000000` made `1_000_000_000n` and `1000000000000000000n`
    // INVISIBLE: `n` is a word character, so there is no boundary after the
    // digits. The regex it replaced had no `\b` and matched them by prefix. A
    // raise is a BigInt through most of this code, so the likeliest spelling of
    // the defect was exactly the one the widening removed.
    for (const m of src.matchAll(
      /\/\s*(1e9|1_000_000_000|1000000000|LAMPORTS_PER_SOL|1e18|1_000_000_000_000_000_000|1000000000000000000)(?:n\b|\b)/g
    )) {
      const at = m.index ?? 0;
      // ⚠️ THIS WAS A 240-CHARACTER PROXIMITY TEST AND IT EXCUSED EVERY SINGLE
      //    DIVIDE IN THE TREE. Measured before replacing it: 9 divides in the
      // nine in-scope touchers, and `NATIVE_SUBJECT.test(near)` was false for
      // ALL NINE — so `dividers` was unconditionally empty and the assertion
      // below had NO detection power whatever. It printed OK because nothing
      // could ever reach it, which is indistinguishable from a clean tree.
      //
      // The comment above already records three attempts to fix the helper
      // escape by shrinking its window, and notes each was "still a PROXIMITY
      // test". The subject test was the same mistake in the opposite polarity:
      // proximity deciding an EXEMPTION rather than an excuse.
      //
      // So ask the structural question instead — what is being divided?
      // `dividendOf` walks left across one balanced expression, and the rule is
      // whether THAT names the raise. Distance leaves the decision entirely:
      // `const raw = row.raisedLamports` fifty lines above `Number(raw) / 1e9`
      // is caught, because the alias is resolved at its declaration rather than
      // hoped to be nearby. The four known-bad spellings, and the two
      // legitimate ones, are pinned in the self-test below.
      const dv = dividendOf(src, at);
      let why = null;
      if (NATIVE_SUBJECT.test(dv)) {
        why = "the dividend names the raise";
      } else {
        for (const id of dv.match(/[A-Za-z_$][\w$]*/g) ?? []) {
          // Exactly one declaration, or none: two same-named locals in one file
          // mean the resolution is a guess, and a guess must not excuse.
          const decls = [...src.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${id}\\b`, "g"))];
          if (decls.length !== 1) continue;
          const from = decls[0].index ?? 0;
          const semi = src.indexOf(";", from);
          // ⚠️ AND WHEN THE DECLARATION OUTRUNS THE BOUND, SAY SO — DO NOT SKIP.
          // A declaration is read to its `;`, which is structural, not a
          // character count. The 4,000-char cap below exists only to stop a
          // file with no semicolons from swallowing the rest of itself, and
          // hitting it is REPORTED as unresolvable rather than silently passed.
          // That is the branch the 240-character window never had: three
          // outcomes (names the raise / provably does not / could not tell),
          // not two.
          const span = semi < 0 || semi - from > 4000 ? src.slice(from, from + 4000) : src.slice(from, semi);
          if (semi < 0 || semi - from > 4000) {
            why = `alias ${id}'s declaration could not be delimited — unresolvable, not excused`;
            break;
          }
          if (NATIVE_SUBJECT.test(span)) {
            why = `via alias ${id} = ${span.replace(/\s+/g, " ").slice(0, 60)}`;
            break;
          }
        }
      }
      if (!why) continue;
      dividers.push(
        `${f} :: ${dv.replace(/\s+/g, " ").slice(-60)} / ${m[1]}  — ${why}`
      );
    }
  }
  check(
    dividers.length === 0,
    "no surface scales the raw raise by a native unit on its own",
    dividers.join("\n        ")
  );

  // ⚠️ AND THE DETECTOR IS EXERCISED, BECAUSE THE VERSION IT REPLACED HAD ZERO
  //    DETECTION POWER AND SAID OK. A violation count of zero cannot distinguish
  // a clean tree from a scanner that matches nothing — and for the 240-character
  // window, it was the second. Fire the detector at known-bad and known-good
  // input so its power is observable instead of assumed.
  //
  // `aliased at distance` is the case the window could never reach: the
  // declaration sits eighty lines above the divide. It is in this list because
  // the section's own comment claims that defect is covered, and until now the
  // claim was false.
  const detects = (code) => {
    const t = strip(code);
    for (const mm of t.matchAll(
      /\/\s*(1e9|1_000_000_000|1000000000|LAMPORTS_PER_SOL|1e18|1_000_000_000_000_000_000|1000000000000000000)(?:n\b|\b)/g
    )) {
      const dv = dividendOf(t, mm.index ?? 0);
      if (NATIVE_SUBJECT.test(dv)) return true;
      for (const id of dv.match(/[A-Za-z_$][\w$]*/g) ?? []) {
        const decls = [...t.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${id}\\b`, "g"))];
        if (decls.length !== 1) continue;
        const from = decls[0].index ?? 0;
        const semi = t.indexOf(";", from);
        if (semi < 0 || semi - from > 4000) return true;
        if (NATIVE_SUBJECT.test(t.slice(from, semi))) return true;
      }
    }
    return false;
  };
  const MUST_DETECT = [
    ["direct", "const sol = Number(row.raisedLamports) / 1e9;"],
    ["aliased", "const raw = row.raisedLamports;\nconst sol = Number(raw) / 1e9;"],
    ["bigint divisor", "const sol = launch.raisedLamports / 1_000_000_000n;"],
    // The two Prettier produces, and the two the "\n" break set missed.
    ["wrapped before the operator", "const sol = Number(row.raisedLamports)\n  / 1e9;"],
    ["wrapped after the dividend", "const sol = row.raisedLamports\n  / 1e9;"],
    [
      "aliased at distance",
      "const raw = row.rawRaise;\n" + "const pad = 1;\n".repeat(80) + "const sol = Number(raw) / 1e9;",
    ],
  ];
  const MUST_IGNORE = [
    // The false-positive class the section's own comment names: `1e9` as "one
    // billion" in a compact formatter, and a WALLET BALANCE, which is not the raise.
    ["compact formatter", "function fmt(n) { if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1); }"],
    ["wallet balance", "const bal = Number(lamports) / 1e9;"],
  ];
  const missed = MUST_DETECT.filter(([, code]) => !detects(code)).map(([n]) => n);
  const overreached = MUST_IGNORE.filter(([, code]) => detects(code)).map(([n]) => n);
  check(
    missed.length === 0,
    `and the raise-divide detector catches all ${MUST_DETECT.length} known-bad spellings`,
    `missed: ${missed.join(", ")}`
  );
  check(
    overreached.length === 0,
    `and clears both legitimate ${MUST_IGNORE.length}-case shapes — a compact formatter and a wallet balance`,
    `wrongly flagged: ${overreached.join(", ")}`
  );
  // And no surface may carry its own copy of a graduation constant.
  for (const f of [...touchers, "src/lib/launchpad/demoLaunches.ts"]) {
    const src = strip(read(f));
    check(
      // ⚠️ ANCHORED. `(FAIR_)?GRADUATION_SOL` also matched
      // `PRESALE_GRADUATION_SOL = 1000` in LaunchCreateInline — a PRESALE
      // target, not a private copy of the 85 SOL bonding bar this rule is
      // about. `_` is a word character, so `\b` before GRADUATION excludes any
      // prefixed name. Another check that was correct only because the walk
      // never opened the file.
      !/\b(FAIR_)?GRADUATION_SOL\s*=\s*\d/.test(src),
      `${f}: declares no private graduation constant`
    );
    // ⚠️ IN A SOL CONTEXT, NOT ANY OCCURRENCE OF THE DIGITS. `\b116\b` matched
    // `bytes.readBigUInt64LE(116)` in marketDecode — a BYTE OFFSET into the
    // Market account, which has nothing to do with the stale 116 SOL
    // graduation figure. Third check in this loop that held only because the
    // walk was narrow; a gate that fails on a struct offset teaches the next
    // author to move the offset.
    //
    // ⚠️ AND THE NARROWING MADE IT BLIND TO THE REAL DEFECT. The alternatives
    // required `116` followed by SOL, or an `=` before it. The stale figure's
    // only historical spelling in this repo was a PROPERTY: commit e5380953
    // removed `graduationSol: 116,` from demoLaunches.ts. A colon. The check
    // narrowed to avoid a byte offset could no longer match the one thing it
    // exists to catch. `[:=]` covers both; `readBigUInt64LE(116)` still does
    // not match, and nothing in the tree spells a graduation figure as 116
    // today (the live spellings are `graduationSol: 85` and `: 1000`).
    check(
      !/\b116\b\s*(SOL|sol\b)|(?:GRADUATION|graduation)\w*\s*[:=]\s*116\b/.test(src),
      `${f}: no trace of the stale 116 SOL figure`
    );
  }

  // ── The tv2 trade view specifically: it is the surface the enumeration
  // missed, and the one where the wrong number was largest.
  const tv2Ctx = strip(read("src/components/launchpad/tradeViewV2/tokenContext.tsx"));
  check(
    /export function tv2CurveFacts/.test(tv2Ctx),
    "tv2 derives its curve facts once, chain-keyed"
  );
  check(
    !/chain: "Solana",/.test(tv2Ctx),
    "and stamps the launch's REAL chain rather than the literal \"Solana\""
  );
  const bar = strip(read("src/components/launchpad/tradeViewV2/BondingBar.tsx"));
  check(
    !/useSolUsd/.test(bar) && !/raisedSol/.test(bar),
    "and the bonding bar holds no rate and no SOL-named amount — it is handed dollars"
  );
  // The EVM indexer must actually WRITE the numerator, or the bar is 0 forever.
  check(
    /raisedLamports: realQuoteReserves/.test(evmIndex),
    "and the EVM indexer writes the raise, so the numerator exists at all"
  );
}

console.log("\n── 6g. A stale decision must not overwrite a fresher one ──");
{
  // The janitor selects PENDING candidates at T0, then awaits
  // getMultipleAccountsInfo for up to 100 accounts — a multi-hundred-ms round
  // trip. Writing on `id` alone applies a decision made BEFORE that trip to a
  // row another writer may have moved during it, and FAILED is unrecoverable:
  // a launch the indexer had just marked LIVE could be destroyed on a stale
  // read. The status in the WHERE makes it a compare-and-set.
  // `[^}]*` stopped at the nested `}` of `{ in: toFail }` and captured only
  // `id: { in: toFail` — so it could never see the status beside it. Match to
  // the `data:` key instead, which is what actually ends the where clause.
  const writes = [
    ...janitor.matchAll(/tokenLaunch\.updateMany\(\{\s*where: \{([\s\S]*?)\},\s*data:/g),
  ].map((m) => m[1]);
  check(writes.length >= 2, `the janitor has ${writes.length} status updateMany call(s)`);
  const unguarded = writes.filter((w) => !/status:\s*"PENDING"/.test(w));
  check(
    unguarded.length === 0,
    "and every one is a compare-and-set on status: PENDING, not a blind write by id",
    unguarded.map((w) => w.replace(/\s+/g, " ").trim()).join("  |  ")
  );
}

console.log("\n── 6h. An admitted under-report is not a total ──");
{
  const rep = strip(read("src/lib/treasury/report.ts"));
  // poolsUnaccounted's own docstring says "NON-ZERO MEANS THE TOTAL IS AN
  // UNDER-REPORT" — and it was excluded from `degraded`, so a report that had
  // ALREADY ADMITTED it could not reach some pools published a total as if it
  // were complete.
  check(
    /l\.poolsUnaccounted > 0/.test(rep),
    "poolsUnaccounted degrades the total, as its own docstring requires"
  );
  // ⚠️ THE PREDICATE'S STRUCTURE, NOT THE ORDER ITS SUBSTRINGS HAPPEN TO SIT IN.
  // This was one regex chaining the three terms with `[\s\S]{0,120}?` spans. It
  // pinned their ORDER and never the `||` between them, so flipping the whole
  // predicate to `&&` — which makes a report degrade only when EVERY leg fails
  // at once, i.e. effectively never — left it green. The loose spans also
  // silently absorbed a newly inserted term, so the check could not tell a
  // four-term predicate from a five-term one.
  //
  // Read the predicate and assert its shape: every term present, joined as a
  // DISJUNCTION, in any order.
  const pStart = rep.indexOf("const degraded = legs.some(");
  const pred = pStart < 0 ? "" : rep.slice(pStart, rep.indexOf(");", pStart));
  check(pred.length > 0, "the degraded predicate was found");
  const DEGRADING = [
    "unclaimedMicroUsd === null",
    "heldMicroUsd === null",
    // ⚠️ heldTruncated WAS MISSING. poolsTruncated was added to close the pool
    // half of this hole and its own docstring calls it "the same signal the
    // held leg already carries" — while the held leg, the LARGER one, stayed
    // out. A scan that stopped at HELD_SCAN_LIMIT published a complete-looking
    // total next to `heldTruncated: true` in the same response.
    "l.heldTruncated",
    "l.poolsUnaccounted > 0",
    "l.poolsTruncated",
    // ⚠️ ADDED WITH THE TREASURY DENOMINATION SPLIT, and this gate is why it could
    // not be added silently: the || arity check below failed the moment the
    // predicate grew, which is the point of pinning the shape rather than just
    // the terms. `Market.protocol_fee_reserve` is a u64 of the MARKET'S asset, so
    // a quote market's held fee is pair-asset base units and cannot be priced
    // here. Those markets are withheld and counted; a withheld market is revenue
    // the total cannot see, exactly like poolsUnaccounted, so it degrades.
    // Without this term the split would be reported and inert — the old wrong
    // total, relabelled.
    "l.heldQuoteWithheld > 0",
  ];
  for (const term of DEGRADING) {
    check(pred.includes(term), `degraded includes ${term}`);
  }
  check(
    (pred.match(/\|\|/g) ?? []).length === DEGRADING.length - 1,
    `and joins all ${DEGRADING.length} as a disjunction (${(pred.match(/\|\|/g) ?? []).length} of ${DEGRADING.length - 1} ||)`
  );
  check(
    !/&&/.test(pred),
    "and none of them is ANDed — one failing leg degrades the total, not all of them"
  );

  // ⚠️ A NUMBER STATED AS FACT IS CHECKED LIKE ONE.
  // The cron route sized the blast radius of a silent 200 at "all 72 daily
  // invocations", twice. vercel.json schedules that path `*/5 * * * *` — 288 a
  // day. 72 is the figure for `*/20`, which it has never been on. Nobody
  // re-derived it, so it read as measured. Tie it to the schedule.
  {
    const vercel = JSON.parse(read("vercel.json"));
    const entry = (vercel.crons ?? []).find(
      (c) => c.path === "/api/launchpad/evm/cron/sync"
    );
    check(!!entry, "vercel.json schedules the Robinhood sync cron");
    const everyMin = Number(/^\*\/(\d+) \* \* \* \*$/.exec(entry?.schedule ?? "")?.[1] ?? 0);
    check(everyMin > 0, `and on a */N minute schedule (${entry?.schedule})`);
    const perDay = everyMin > 0 ? (24 * 60) / everyMin : 0;
    const cronSrc = read("src/app/api/launchpad/evm/cron/sync/route.ts");
    // ⚠️ EVERY SPELLING, IN EVERY FILE THAT STATES IT. This read one phrasing,
    // "all N daily invocations", in the route alone. The route also states the
    // figure as "N/day = vercel.json's schedule", which nothing read — and this
    // gate itself carried the unmeasured seventy-two the check exists to refute.
    // Both spellings, in the route and in this file.
    const SPELLINGS = [/\ball (\d+) daily invocations/g, /\b(\d+)\/day\b/g];
    const statedIn = (src) => SPELLINGS.flatMap((re) => [...src.matchAll(re)].map((m) => Number(m[1])));
    const stated = statedIn(cronSrc);
    const everyStatement = [...stated, ...statedIn(read("scripts/verify-indexer.mjs"))];
    check(stated.length > 0, `the route states its daily invocation count (${stated.length} statement(s))`);
    check(
      everyStatement.every((n) => n === perDay),
      `and every statement of it, in the route and in this gate, matches the schedule (${perDay}/day; found ${everyStatement.join(", ") || "none"})`
    );
  }

  // The price cache: a PARTIAL tier sweep is a read failure, not a price.
  const pc = strip(read("src/lib/execution/priceEvmToken.ts"));
  check(
    /if \(rpcFailures > 0\) \{[\s\S]{0,400}?reason: "RPC_FAILED"/.test(pc),
    "a partial fee-tier sweep REFUSES rather than quoting best-of-what-answered"
  );
  // ⚠️ AND IT MUST RETURN. Everything above proves the refusal is BUILT and
  // POSITIONED before the confident write; nothing proved it EXITS. Delete the
  // one line `return partial;` and the block still constructs the RPC_FAILED
  // estimate, still writes failureCache, still sits above the success path —
  // every check here stays green — and execution falls straight through into
  // tierCache.set and a confident `ok: true` price built from the tiers that
  // happened to answer. That is "the label is not the skip", which §2 of this
  // same file documents and fixes with `/\}\);\s*continue;/` after each reason.
  check(
    /if \(rpcFailures > 0\) \{[\s\S]{0,600}?failureCache\.set\([\s\S]{0,200}?return partial;/.test(pc),
    "and RETURNS on it — a refusal that falls through is not a refusal"
  );
  check(
    /if \(rpcFailures > 0\) \{[\s\S]{0,700}?failureCache\.set/.test(pc),
    "and goes to the short backoff, never the price cache"
  );
  // Ordering: the refusal must precede the success write, or it is unreachable.
  check(
    pc.indexOf("if (rpcFailures > 0) {") < pc.lastIndexOf("priceCache.set(key, { value, at: Date.now() })"),
    "and precedes the confident write it exists to prevent"
  );
  // ⚠️ AND BEFORE THE TIER CACHE. The ordering above pins the refusal against
  // the final priceCache write only. Moved below `tierCache.set`, a partial
  // sweep's best-of-what-answered tier poisons the fast path — the harm this
  // section's own comment names — with every check here green.
  check(
    pc.indexOf("if (rpcFailures > 0) {") >= 0 && pc.indexOf("if (rpcFailures > 0) {") < pc.indexOf("tierCache.set("),
    "and the refusal also precedes the TIER cache write, so a partial sweep never seeds the fast path"
  );
}

console.log("\n── 6f. Graduation must not erase the raise ──");
{
  // SigmaBondingCurve.graduate() moves the raise into lpReservedQuote and sets
  // `m.realQuoteReserves = 0`. The indexer wrote `raisedLamports:
  // realQuoteReserves` UNCONDITIONALLY, so the first cron tick after graduation
  // overwrote the real raise with 0 — permanently, and publicly
  // (/api/launchpad/metadata serves the column). _migrateInto zeroes
  // lpReservedQuote too, so no on-chain copy survives; the only record left is
  // a Graduated event nothing here indexes.
  //
  // The Solana twin does write this unconditionally and is safe: aggregateSweep
  // says why — "neither graduate() nor migrate() decrements it". The write was
  // ported, the precondition was not.
  check(
    /m\.realQuoteReserves = 0;/.test(strip(read("contracts/evm/SigmaBondingCurve.sol"))),
    "the contract really does zero realQuoteReserves at graduation (the premise)"
  );
  check(
    /\.\.\.\(graduated \? \{\} : \{ raisedLamports: realQuoteReserves \}\)/.test(evmIndex),
    "so the EVM indexer stops writing the raise once graduated — the last figure stands"
  );
  check(
    !/^\s*raisedLamports: realQuoteReserves,\s*$/m.test(evmIndex),
    "and never writes it unconditionally"
  );
  // The Solana side's write stays unconditional, and that asymmetry is real —
  // but it is justified by the PROGRAM's behaviour, not by a comment. Asserting
  // the comment would be the anchored-on-prose defect this whole pass removed
  // (and `sweep` is stripped, so it could only ever fail). What is checkable is
  // that the Solana sweep still sets it from the chain snapshot rather than
  // from a derived figure.
  check(
    /patch\.raisedLamports = snap\.realSolReserves;/.test(sweep),
    "and the Solana sweep still takes its raise from the chain snapshot"
  );
}

console.log("\n── 6e. No curve percentage is invented from a hash ──");
{
  // ⚠️ `seededBondingPct` is an FNV-1a hash of the mint mapped to 22-97%. It was
  // written when these cards only rendered fixtures — its own docstring still
  // says "our fake dataset sits past it" — and `bondingCurvePct` returned it
  // for EVERY non-presale launch. The cards now take real serializeForCard
  // rows, so a live token showed a confident filled bar and a percentage with
  // no relation to its curve, which never moved because the mint never changes.
  const card = strip(read("src/components/launchpad/CreatorTokenCard.tsx"));
  check(
    /export function bondingCurvePct\(launch: FakeSigmaLaunch\): number \| null \{/.test(card),
    "bondingCurvePct can return NULL — an unmeasurable curve is not a number"
  );
  {
    const body =
      card.match(/export function bondingCurvePct[\s\S]*?\n\}/)?.[0] ?? "";
    check(body.length > 0, "bondingCurvePct was found, to scope the check below");
    check(
      body.length > 0 && !/seededBondingPct\(/.test(body),
      "and it never falls back to the seeded hash"
    );
    check(
      body.length > 0 && /bondingProgressPct\(/.test(body),
      "and measures against the launch's OWN chain's graduation point"
    );
  }
  // Every renderer must handle the null rather than painting a bar at 0 and
  // calling it progress.
  for (const [f, needle] of [
    ["src/components/launchpad/CreatorTokenCard.tsx", /bondingPct == null \? "—"/],
    ["src/components/launchpad/SharedLaunchRightRail.tsx", /pct == null \? "—"/],
    ["src/components/cuecards/adapters.ts", /bondIsReal: bondPctRaw != null/],
    ["src/components/cuecards/CreatorTokenCueCard.tsx", /vm\.bondIsReal && <ArtBondRing/],
  ]) {
    check(needle.test(strip(read(f))), `${f.split("/").pop()}: withholds rather than invents`);
  }
  // ⚠️ AND THE BAR, NOT ONLY THE LABEL BESIDE IT.
  // Every needle above greps the TEXT that renders "—". SharedLaunchRightRail
  // passed on its label while the bar next to it interpolated the null straight
  // into a CSS width: `width: `${pct}%`` becomes the string "null%", which is
  // invalid, so React drops the assignment and the inner div keeps `width:
  // auto` — 100% of its track. The section's own comment warns against
  // "painting a bar at 0 and calling it progress"; this painted it at ONE
  // HUNDRED, glowing green, next to the "—" this gate was busy approving.
  {
    const rail = strip(read("src/components/launchpad/SharedLaunchRightRail.tsx"));
    check(
      !/width: `\$\{pct\}%`/.test(rail),
      "SharedLaunchRightRail does NOT interpolate a nullable pct into a CSS width"
    );
    check(
      /\{pct != null && \(/.test(rail),
      "and renders no fill at all when the curve is unmeasurable"
    );
    check(
      /Math\.max\(0, Math\.min\(100, pct\)\)/.test(rail),
      "and clamps a known value into 0..100, which the bar never did either"
    );
  }
}

console.log("\n── 6d. A chain-aware read must actually RECEIVE the chain ──");
{
  // ⚠️ toFeeChain(undefined) RETURNS "solana". So a surface can be made
  // chain-aware, pass review, and still measure every Robinhood market against
  // Solana's threshold — if the Prisma projection feeding it never selected the
  // column. That is what src/lib/cuecards/data.ts did: LaunchRow DECLARED
  // `chain: string`, LAUNCH_SELECT did not select it, and the rows reached the
  // mapper through an `as LaunchRow` cast, which asserts rather than checks. A
  // wei raise was measured against 85 SOL on the cue-card grid with the
  // chain-aware helper sitting right there.
  //
  // `include:` returns every scalar, so only an explicit `select:` can drop it.
  const tsFiles2 = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") continue;
        walk(rel);
      } else if (/\.tsx?$/.test(entry.name)) tsFiles2.push(rel);
    }
  })("src");

  const readers = tsFiles2.filter((f) => /toFeeChain\(\s*[a-z]\w*\.chain/.test(strip(read(f))));
  check(
    readers.length >= 3,
    `${readers.length} file(s) resolve a chain from a row field`,
    "too few — the rule below would be near-vacuous"
  );
  // Walk a `select: {` to its MATCHING brace instead of 600 characters. A
  // projection is a brace-balanced block, so that is its real extent — and the
  // bounded version dropped any block longer than the bound out of `blind`
  // entirely, which reads as a pass. F216 is that same defect measured: a
  // `select` body of 383 characters against a 400-character window, 17 characters
  // of headroom. Here the one reader with an explicit projection reaches
  // `mint: true` in 7 characters, so nothing is mis-passed today; widening the
  // number would only move the cliff, so the number is gone.
  const selectBlocks = (src) => {
    const out = [];
    for (const m of src.matchAll(/select:\s*\{/g)) {
      let depth = 0;
      let i = (m.index ?? 0) + m[0].length - 1;
      for (; i < src.length; i++) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}") {
          depth--;
          if (depth === 0) break;
        }
      }
      // An unbalanced block is not judged as absent — it is returned whole so the
      // caller sees it, which is the third outcome a character bound cannot have.
      out.push(src.slice(m.index ?? 0, i < src.length ? i + 1 : src.length));
    }
    return out;
  };
  const blind = readers.filter((f) => {
    const src = strip(read(f));
    // A projection that names fields explicitly must name this one.
    const hasExplicitSelect = selectBlocks(src).some((b) => /\bmint:\s*true/.test(b));
    return hasExplicitSelect && !/\bchain:\s*true\b/.test(src);
  });
  // ⚠️ AND THE PROJECTION SCAN REALLY FINDS ONE. If no reader has an explicit
  // `select:` at all, `blind` is empty for a reason that has nothing to do with
  // the rule — the same zero the bounded version produced when a block outran it.
  const withSelect = readers.filter((f) => selectBlocks(strip(read(f))).length > 0);
  check(
    withSelect.length >= 1,
    `and the projection scan finds ${withSelect.length} reader(s) with an explicit select: {} to bind to`
  );
  check(
    blind.length === 0,
    "and every explicit projection feeding one SELECTS the chain column",
    blind.join(", ")
  );
  // The cast that hid it from tsc must not come back either.
  const cue = strip(read("src/lib/cuecards/data.ts"));
  check(
    /\bchain: true,/.test(cue),
    "cuecards/data.ts selects chain, so toFeeChain sees a real value"
  );
  check(
    !/as LaunchRow/.test(cue),
    "and no `as LaunchRow` cast asserts a field the query does not return"
  );
}

console.log("\n── 6b. A chain with no tape reports UNKNOWN, never zero ──");
{
  // Both by-mint tables are Solana's: TokenTrade comes from the Solana
  // indexer's TradeEvent handler, DexSwap from the sigma-dex program. The EVM
  // indexer writes NEITHER — by design, it reports no volume rather than a
  // 3-hour figure labelled 24h.
  //
  // isValidMintParam accepts an 0x address (the routes serve both chains), so
  // a Robinhood mint reached these routes and matched nothing:
  //   • trades   -> buys: 0, sells: 0, volumeSol: 0, and `truncated: false`,
  //                 which affirmatively claims the aggregates are EXACT. A
  //                 market that is actively trading read "$0 volume" as fact.
  //   • holders  -> `new PublicKey("0x…")` threw and it answered INVALID_MINT,
  //                 which is false — the address is fine, the index is missing.
  //
  // Null, never 0, and the REASON named: a wrong reason sends the next reader
  // after a malformed mint.
  const trades = strip(read("src/app/api/launchpad/[mint]/trades/route.ts"));
  const holders = strip(read("src/app/api/launchpad/[mint]/holders/route.ts"));

  check(
    /isEvmMintParam\(mint\)/.test(trades),
    "the trades route branches on chain BEFORE querying Solana's tables"
  );
  check(
    /stats: null/.test(trades) && /EVM_TRADES_NOT_INDEXED/.test(trades),
    "and answers a NULL tape naming why, not a zeroed one"
  );
  // The branch must come before the Solana query, or it is decoration.
  check(
    trades.indexOf("isEvmMintParam(mint)") < trades.indexOf("prisma."),
    "and does so before the first prisma read, not after"
  );
  check(
    /isEvmMintParam\(mint\)/.test(holders) && /HOLDERS_NOT_INDEXED_ON_CHAIN/.test(holders),
    "the holders route names the missing index rather than blaming the mint"
  );
  check(
    holders.indexOf("isEvmMintParam(mint)") < holders.indexOf("new PublicKey(mint)"),
    "and branches before the PublicKey parse that used to throw"
  );
  // And the client type must ADMIT the null, or the route's honesty is undone
  // one layer up: it returned zeros for this case while the type said they
  // were real numbers.
  const tables = strip(read("src/components/launchpad/tradeViewV2/useTv2Tables.ts"));
  check(
    /volumeUsd: number \| null;\s*\} \| null;/.test(tables),
    "and the client type admits a null tape rather than promising numbers"
  );

  // The chart reads the SAME Solana-only table, so it carries the same fact.
  const chart = strip(read("src/app/api/launchpad/[mint]/chart/route.ts"));
  check(
    /isEvmMintParam\(mint\)/.test(chart) && /EVM_TRADES_NOT_INDEXED/.test(chart),
    "the chart route says 'not indexed' rather than looking like a quiet market"
  );
  check(
    chart.indexOf("isEvmMintParam(mint)") < chart.indexOf("prisma."),
    "and before its first prisma read"
  );
  // tradeCount must be null there, not 0 — 0 is a measurement.
  const evmBlock = chart.slice(chart.indexOf("isEvmMintParam(mint)"), chart.indexOf("EVM_TRADES_NOT_INDEXED"));
  check(
    /tradeCount: null/.test(evmBlock) && !/tradeCount: 0/.test(evmBlock),
    "and reports an UNKNOWN trade count, not a measured zero"
  );
}

console.log("\n── 6c. No trade path uses a base58 parse as its chain gate ──");
{
  // `new PublicKey(mint)` is a base58 PARSER, not a chain check. It happens to
  // throw on an 0x address, and trade paths leaned on that, each doing something
  // different with the throw. What each one did is recorded once, in
  // lib/launchpad/tradeChainGuard.ts's header.
  //
  // ⚠️ NO COUNT HERE. This preamble said "five quick-buy entry points … four of
  // them wrong" and listed five — twenty-odd lines above the banner retiring
  // hand-typed lists, while the walk below found seven, and its list named
  // TokenTradingView (which trades through the router, never `sigma.`) and
  // omitted LaunchActionPanel and PumpMaxActionModal. How many paths there are
  // is what the walk prints at run time; this comment no longer competes with it.
  //
  // The question is now asked out loud, once, in lib/launchpad/tradeChainGuard.
  const guard = strip(read("src/lib/launchpad/tradeChainGuard.ts"));
  check(
    /reason: "evm"/.test(guard) && /reason: "not-an-address"/.test(guard),
    "the guard distinguishes an EVM mint from a string that is no address at all"
  );
  check(
    !/demo/i.test(guard),
    "and never calls a real market on another chain a demo"
  );

  // ⚠️ DERIVED, NOT HAND-TYPED — THE LIST MISSED A SIXTH ENTRY POINT.
  // This was four literal paths. NewLiveRoomPreview.tsx — mounted in production
  // through LiveRoomController, holding sigma.buy, sigma.quoteBuy and dex.swap —
  // was not among them, still used `new PublicKey(mint)` as its chain gate, and
  // fell into its SIMULATED FILL branch for a live Robinhood market. Invisible
  // to this whole section, because the section only looked where it was told.
  //
  // A hand-typed list of "every place that does X" is a claim that ages the
  // moment someone adds a seventh. Find them by what they DO: any component
  // that calls a Solana trade entry point is a path this section must cover.
  // Sells too: a path that only sells is a path that trades.
  const TRADE_CALLS = /\b(sigma|dex)\.(buy|sell|quoteBuy|quoteSell|swap)\s*\(/;
  const PATHS = [];
  {
    const walk = (dir) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) walk(rel);
        else if (/\.tsx?$/.test(e.name)) {
          const src = strip(read(rel));
          // The guard module itself and the fixture helpers are not entry points.
          if (rel.includes("tradeChainGuard")) continue;
          // The audit corpus QUOTES trade calls as evidence inside strings; it
          // is checked below to import nothing that can trade.
          if (rel === "src/app/audit/findings.ts") continue;
          if (TRADE_CALLS.test(src)) PATHS.push(rel);
        }
      }
    };
    // ⚠️ NOT ONLY src/components. Rooted there, this could not see
    // src/lib/solana/useTokenTrade.ts — the shared router the swap panels trade
    // through — which still used `new PublicKey` as its chain gate and surfaced
    // "Invalid token mint" for a live Robinhood market. The walk is by what a
    // file DOES; which directory it sits in was never the property.
    walk("src/components");
    walk("src/lib");
    walk("src/app");
    check(
      !/from "@\/lib\/solana\/|useSigma|useSigmaDex|useTokenTrade/.test(strip(read("src/app/audit/findings.ts")).replace(/`[^`]*`/g, "")),
      "the skipped audit corpus imports and calls no trade hook outside its quoted evidence"
    );
    check(
      PATHS.includes("src/lib/solana/useTokenTrade.ts"),
      "and the shared trade router is among the paths — the walk is not rooted where the entry points happened to live"
    );
    // ⚠️ A FLOOR BELOW THE TRUE COUNT IS SLACK — the shape this file already
    // removed for its prune() call sites. `PATHS.length >= 5` sat two below the
    // seven entry points it guarded when the third sweep read it (eight since the
    // shared router joined them, d45f9e5a), so two could leave discovery with the
    // section green. A
    // total cannot say WHICH path went, so the known ones are named: each must
    // still be discovered for as long as it still makes a Solana trade call.
    // One that stops trading directly — moved onto the guarded router — drops
    // out legitimately; a NEW entry point needs no edit here, because discovery
    // finds it and every check below applies. The pattern is written out again
    // rather than reusing TRADE_CALLS, so narrowing discovery is caught, not
    // inherited.
    check(PATHS.length > 0, `discovered ${PATHS.length} entry point(s) by their trade calls`, PATHS.join(", "));
    const STILL_TRADES = /\b(?:sigma|dex)\.(?:buy|sell|quoteBuy|quoteSell|swap)\s*\(/;
    for (const known of [
      "src/components/dock/DockSemiExpanded.tsx",
      "src/components/dock/modules/LiveTokensModule.tsx",
      "src/components/launchpad/DexScreener.tsx",
      "src/components/launchpad/LaunchActionPanel.tsx",
      "src/components/launchpad/LaunchpadPageLayout.tsx",
      "src/components/liveroom/NewLiveRoomPreview.tsx",
      "src/components/pump-max/PumpMaxActionModal.tsx",
      "src/lib/solana/useTokenTrade.ts",
    ]) {
      const trades = fs.existsSync(path.join(ROOT, known)) && STILL_TRADES.test(strip(read(known)));
      check(!trades || PATHS.includes(known), `${known}: still discovered while it still trades`);
    }
  }
  const unguardedTradeSubmits = (file, text) => {
    const sf = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const walk = (node, fn) => {
      fn(node);
      ts.forEachChild(node, (c) => walk(c, fn));
    };
    const has = (node, pred) => {
      let hit = false;
      walk(node, (n) => {
        if (!hit && pred(n)) hit = true;
      });
      return hit;
    };
    const guards = new Set();
    walk(sf, (n) => {
      if (
        ts.isVariableDeclaration(n) &&
        ts.isIdentifier(n.name) &&
        n.initializer &&
        has(n.initializer, (m) => ts.isCallExpression(m) && ts.isIdentifier(m.expression) && m.expression.text === "solanaTradeBlock")
      )
        guards.add(n.name.text);
    });
    const reads = (node, names) => has(node, (n) => ts.isIdentifier(n) && names.has(n.text));
    const refuses = (stmt) =>
      (ts.isBlock(stmt) ? [...stmt.statements] : [stmt]).some((x) => ts.isReturnStatement(x) || ts.isThrowStatement(x));
    // The router form: a binding that is null whenever a guard is set, and a
    // PublicKey otherwise.
    const gated = new Set();
    walk(sf, (n) => {
      if (
        ts.isVariableDeclaration(n) &&
        ts.isIdentifier(n.name) &&
        n.initializer &&
        has(
          n.initializer,
          (m) =>
            ts.isIfStatement(m) &&
            reads(m.expression, guards) &&
            has(m.thenStatement, (r) => ts.isReturnStatement(r) && r.expression?.kind === ts.SyntaxKind.NullKeyword)
        ) &&
        has(n.initializer, (m) => ts.isNewExpression(m) && ts.isIdentifier(m.expression) && m.expression.text === "PublicKey")
      )
        gated.add(n.name.text);
    });
    const isGuardIf = (stmt) =>
      ts.isIfStatement(stmt) &&
      refuses(stmt.thenStatement) &&
      (reads(stmt.expression, guards) ||
        (ts.isPrefixUnaryExpression(stmt.expression) &&
          stmt.expression.operator === ts.SyntaxKind.ExclamationToken &&
          ts.isIdentifier(stmt.expression.operand) &&
          gated.has(stmt.expression.operand.text)));
    const dominated = (node) => {
      for (let child = node, p = node.parent; p; child = p, p = p.parent) {
        const list = ts.isBlock(p) || ts.isSourceFile(p) || ts.isCaseClause(p) || ts.isDefaultClause(p) ? p.statements : null;
        if (!list) continue;
        const at = list.indexOf(child);
        for (let i = 0; i < at; i++) if (isGuardIf(list[i])) return true;
      }
      return false;
    };
    const submits = [];
    walk(sf, (n) => {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        /^(buy|sell|swap|quoteBuy|quoteSell)$/.test(n.expression.name.text) &&
        /(^|\.)(sigma|dex|venue)$/.test(n.expression.expression.getText(sf))
      )
        submits.push(n);
    });
    return {
      count: submits.length,
      unguarded: submits
        .filter((n) => !dominated(n))
        .map((n) => `line ${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} ${n.expression.getText(sf)}`),
    };
  };
  for (const f of PATHS) {
    const src = strip(read(f));
    check(/solanaTradeBlock\(/.test(src), `${f}: asks the chain question explicitly`);
    // ⚠️ DOMINANCE, NOT POSITION — READ FROM THE SYNTAX TREE.
    // This bound ONE offset — the file's first `solanaTradeBlock(` — against
    // every submit in the file, so a second handler with no guard at all,
    // anywhere after the first, passed all four checks; and the regexes that
    // proved the result "tested and refuses" used [\s\S]{0,200} spans that ran
    // past the guard block's closing brace, so a `return;` belonging to another
    // statement answered them. Now each submit is checked in the parse tree:
    // some block enclosing it must hold, EARLIER, an `if` whose condition reads
    // a binding of solanaTradeBlock(...) and whose own then-branch returns or
    // throws — or, in the router form, `if (!mint) throw` on a mint binding that
    // the guard nulls.
    const { count, unguarded } = unguardedTradeSubmits(f, read(f));
    check(count > 0, `${f}: has a trade submit for the dominance rule to bind to`, "no submit found");
    check(
      unguarded.length === 0,
      `${f}: and every one of its ${count} trade submit(s) is DOMINATED by an if that tests the guard's result and refuses`,
      unguarded.join(" · ")
    );
    // Where the guard gates the parse, the refusal must be the guard's sentence:
    // every `if (!mint) throw` names the block's message, or the user reads the
    // parser's verdict again.
    const routerBinding = /const (\w+) = useMemo\(\(\) => solanaTradeBlock\(/.exec(src)?.[1];
    if (routerBinding) {
      const refusals = [...src.matchAll(/if \(!mint\) throw new Error\(([^;]*)\);/g)].map((m) => m[1]);
      check(
        refusals.length > 0 && refusals.every((r) => r.startsWith(`${routerBinding}?.message`)),
        `${f}: and every refusal of a blocked mint says the guard's sentence (${refusals.length} site(s))`,
        refusals.join(" | ")
      );
    }
  }
  // The reward animation must be unreachable for anything but a fixture.
  //
  // ⚠️ "A REWARD CALL AFTER THE GUARD" IS NOT "NO REWARD CALL BEFORE IT". This
  // sliced from the guard to the end of the file and asked whether
  // `fireReward()` appeared anywhere in that tail. The two legitimate calls
  // always do — so re-inserting the original defect ABOVE the guard (parse the
  // mint, fire the reward when the parse fails) left the check green. The
  // section says POSITION IS NOT EFFECT and then ended on a position check that
  // could not see the one position that matters.
  const dex = strip(read("src/components/launchpad/DexScreener.tsx"));
  const guardAt = dex.indexOf("solanaTradeBlock(");
  const rewardAt = [...dex.matchAll(/\bfireReward\(\)/g)].map((m) => m.index);
  check(
    guardAt >= 0 && rewardAt.length > 0,
    `DexScreener asks the chain question, and has ${rewardAt.length} reward call(s) for the rule to bind to`
  );
  check(
    rewardAt.every((i) => i > guardAt),
    "and EVERY reward call sits after the chain guard, not merely one of them",
    `${rewardAt.filter((i) => i < guardAt).length} reward call(s) precede the guard`
  );
  // After the guard is not enough on its own: the EVM branch is after it too.
  const evmBranch = /if \(chainBlock\?\.reason === "evm"\) \{([\s\S]*?)\breturn;/.exec(dex)?.[1];
  check(
    evmBranch !== undefined && !/\bfireReward\(\)/.test(evmBranch),
    "and the EVM branch itself returns without firing it",
    evmBranch === undefined ? "the EVM branch was not found" : undefined
  );
  // STATED LIMIT: an alias (`const f = fireReward; f();`) is invisible to a
  // call-site scan. What is pinned is the call, by its name.
}

console.log("\n── 4c. No post-graduation EVM fee is unaccounted ──");
{
  const report = strip(read("src/lib/treasury/report.ts"));
  // SigmaPool._routeFee credits claimable[treasury] on every swap after
  // graduation. The reader looked only at the CURVE, so that revenue was
  // invisible — and the report still returned degraded:false. The gap grows
  // without bound as markets graduate.
  check(
    /async function evmPoolFeesWei\(/.test(report),
    "the report reads each graduated market's POOL claimable, not just the curve"
  );
  check(
    // Since 2026-10-17 the scope also names the NETWORK: beta and production
    // share the table, and a testnet row on production has no pool to read.
    /where: \{ chain: "robinhood", status: "GRADUATED", AND: \[ROBINHOOD_ROWS_OF_THIS_NETWORK\] \}/.test(report),
    "and scopes that read to graduated Robinhood markets OF THIS NETWORK"
  );
  check(
    /const curveAndPools = wei === null \|\| pools\.wei === null \? null : wei \+ pools\.wei;/.test(report),
    "curve + pool, with EITHER being null making the whole figure null"
  );
  // A pool it cannot reach is revenue it cannot see — that has to be counted
  // and surfaced, not silently treated as zero.
  check(
    /unaccounted \+= 1;/.test(report) && /poolsUnaccounted: pools\.unaccounted,/.test(report),
    "an unreachable pool is COUNTED as unaccounted rather than skipped"
  );
  check(
    /pools\.unaccounted > 0[\s\S]{0,200}?post-graduation fees are missing from this total/.test(report),
    "and it sets a reason on the leg, so the total cannot present itself as complete"
  );
  check(
    !/pool-side treasury fees are NOT included in this figure/.test(read("src/lib/treasury/report.ts")),
    "the comment admitting the omission is gone — because the omission is"
  );
  // The pool contract really does credit the treasury there, or none of the
  // above is measuring anything.
  const poolSrc = strip(read("contracts/evm/SigmaPool.sol"));
  check(
    /claimable\[treasury\] \+= houseCut;/.test(poolSrc),
    "SigmaPool credits claimable[treasury] on every swap — the leg this now reads"
  );
}

console.log("\n── 5. A cron that failed completely does not report success ──");
check(
  /const totalFailure = result\.scanned > 0 && result\.updated === 0;/.test(cron),
  "the sync route computes total failure as scanned-but-updated-nothing"
);
// ⚠️ AND A MISCONFIGURATION IS ITS OWN STATUS. With no launchpad address,
// indexRobinhoodMarkets returns scanned: 0 and one LAUNCHPAD_NOT_CONFIGURED skip — so
// `scanned > 0` is false and the route answered 200 OK. An environment where the
// indexer cannot run AT ALL reported healthy on all 288 daily invocations, which
// is the same silence the totalFailure check exists to break. 503 says "nothing
// here to run"; 500 says "the run failed"; they need different fixes.
check(
  /misconfigured \? 503 : totalFailure \? 500 : 200/.test(cron),
  "and answers 503 for a misconfiguration, 500 for a failed run, 200 otherwise"
);
check(
  /LAUNCHPAD_NOT_CONFIGURED/.test(cron),
  "with the misconfiguration read from the indexer's own skip reason"
);
check(
  !/skipped\.length/.test(cron),
  "and does NOT alert on skipped[], which carries a known scoped gap on every run"
);
// ⚠️ A BARE STRING TEST SAYS NOTHING ABOUT CONTROL FLOW. It passes on any file
// that merely contains the literal — including one that logs it and carries on.
// The property is: unset secret -> return, before any work.
check(
  /const secret = process\.env\.CRON_SECRET;\s*if \(!secret\) \{\s*return NextResponse\.json\(\{ error: "CRON_SECRET_NOT_CONFIGURED" \}, \{ status: 503 \}\);/.test(
    cron
  ),
  "an unset CRON_SECRET RETURNS 503 before any work, rather than running wide open"
);
{
  // Against the CALL, not the import — the import sits at the top of the file
  // and would make this trivially true. (My first version also named the wrong
  // function; the baseline going red is what surfaced both.)
  const refusal = cron.indexOf("CRON_SECRET_NOT_CONFIGURED");
  const call = cron.indexOf("await indexRobinhoodMarkets(");
  check(refusal >= 0 && call >= 0, "the refusal and the indexer call were both located");
  check(
    refusal >= 0 && call >= 0 && refusal < call,
    "and that refusal precedes the indexer call"
  );
}

// ── THE AUDIT TALLY IS DERIVED, NOT TYPED ──────────────────────────────
console.log("\n── The /audit tally is derived from the findings, not hand-typed ──");
{
  // ⚠️ A LITERAL HERE WAS WRONG ON MAIN FOR SEVERAL SESSIONS. AUDIT_META.counts
  //    said open:70 against 71 open findings and summed to 217 against 218 entries,
  // and the drift predated the branch that found it — every increment anyone made
  // was correct against an already-wrong baseline. Correcting the number was not
  // the fix; the shape was the defect.
  //
  // It is now a getter over FINDINGS, so it cannot drift. This exists so it cannot
  // be turned back into a literal either: two branches editing that array at once
  // cannot both keep a literal right, and when they fail they do not conflict — one
  // re-statuses a finding and leaves the tally, the other appends and bumps it, and
  // the merge is clean and silently wrong.
  const src = read("src/app/audit/findings.ts");
  const literal = /counts\s*:\s*\{[^}]*\d/.exec(src);
  check(
    literal === null,
    "AUDIT_META.counts is computed from FINDINGS rather than written out",
    `found a hand-typed tally: ${literal?.[0]?.slice(0, 80)} — delete it and derive. ` +
      "A number beside the data it summarises has nothing checking the two agree."
  );
  check(
    /get counts\(\)/.test(src),
    "and the getter that replaced it is still there",
    "no `get counts()` in findings.ts — if the literal is gone and the getter is too, " +
      "every consumer reads undefined and /audit renders blank rather than wrong"
  );
}

console.log(
  failures === 0
    ? "\nThe indexers fail closed, and each column has one writer.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
