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
check(
  /where: \{ status: \{ in: \["LIVE", "GRADUATED"\] \}, chain: "solana" \}/.test(sweep),
  "aggregateSweep reads Solana rows only — it cannot null what the EVM indexer wrote"
);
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
check(
  /reason: "GRADUATED_POOL_UNKNOWN"/.test(evmIndex),
  "indexMarkets: a graduated market with no readable pool is SKIPPED, not guessed"
);

console.log("\n── 2b. Graduation is read from the CHAIN, not the mirror ──");
{
  // computePatch decodes snap.finalized / snap.status and then used to ask the
  // DB whether the market had graduated, 100 lines later. A dropped Graduated
  // event is enough to desync the row — sigma-indexer logs and DISCARDS one for
  // an unindexed mint — and the market was then priced off virtual reserves
  // graduate() never touches: frozen at the graduation price, rewritten every
  // sweep with a fresh updatedAt so nothing looked stale.
  check(
    /chainGraduated = snap\.finalized \|\| snap\.status === "graduated";/.test(sweep),
    "the sweep derives graduation from the decoded Market account"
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
check(
  /volumeUsd = null;/.test(evmIndex) && !/volumeUsd = 0;\s*\/\/ *fallback/i.test(evmIndex),
  "and the catch sets null, never 0 — a refused getLogs is not a quiet day"
);

console.log("\n── 4. The 24h window is measured, and paged without double-counting ──");
check(
  /0\.1009 s\/block/.test(read("src/lib/evm/indexMarkets.ts")),
  "the block time is RECORDED from a direct chain query, not inherited from another chain"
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
  check(
    solLeg.indexOf("try {") < solLeg.indexOf("prisma.tokenLaunch.findMany"),
    "its DB read sits INSIDE the try, like its EVM sibling"
  );
  check(
    /where: \{ chain: "solana", status: "LIVE" \}/.test(solLeg),
    "and selects only LIVE rows — PENDING/FAILED have no Market PDA to read"
  );
  check(
    /orderBy: \{ createdAt: "desc" \}/.test(solLeg),
    "with an explicit order, so a take(100) is deterministic rather than arbitrary"
  );

  const priceCache = strip(read("src/lib/execution/priceEvmToken.ts"));
  check(
    /const MAX_CACHE_ENTRIES = /.test(priceCache) && /function prune</.test(priceCache),
    "the amount-keyed price caches are bounded — the indexer process is long-lived"
  );
  check(
    (priceCache.match(/prune\(/g) ?? []).length >= 5,
    "and pruned on every write path, not just one"
  );
}

console.log("\n── 5b. Market cap does not jump at graduation ──");
{
  // migrate() seeds the pool at the SAME price the curve ended on, by
  // construction, so lastPriceUsd does not move across graduation. The
  // circulating term did: it dropped the LP allocation back into circulation
  // the moment `migrated` flipped, for a +26.09% marketCapUsd jump with zero
  // trades — and the /dex board sorts on that column.
  check(
    /const notCirculating =\s*\n?\s*graduated && row\.poolAddress \? tokenReserve : m\[5\] \+ m\[6\];/.test(evmIndex),
    "the locked supply post-graduation is the POOL'S balance, not a constant that stops applying"
  );
  check(
    !/m\[5\] \+ \(m\[14\] \? 0n : m\[6\]\)/.test(evmIndex),
    "and the `migrated ? 0 : lpReservedTokens` form is gone"
  );
  // Arithmetic: the two sides of graduation must agree.
  const TOTAL = 1_000_000_000n;
  const CURVE = 793_100_000n;
  const LP = TOTAL - CURVE;
  const preCirc = TOTAL - (0n + LP);
  const postCirc = TOTAL - LP; // the pool holds exactly LP at the instant of seeding
  check(
    preCirc === postCirc,
    `circulating is continuous across graduation (${preCirc} -> ${postCirc})`
  );
  check(
    TOTAL - 0n !== preCirc,
    `and the old form was not (${preCirc} -> ${TOTAL}, +${Number((TOTAL * 10000n) / preCirc - 10000n) / 100}%)`
  );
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
    // Reads ONLY Solana rows — /api/launchpad/evm/cron/sync owns chain 4663 —
    // so lamports is the fact here, not an assumption. The exemption holds
    // only while that WHERE clause does.
    "src/lib/launchpad/aggregateSweep.ts": (src) => /chain: "solana"/.test(src),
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
  const touchers = tsFiles
    .filter((f) => !f.startsWith("src/app/audit/"))
    .filter((f) => /raisedLamports/.test(read(f)));
  check(
    touchers.length >= 6,
    `the walk finds the surfaces that touch the column (found ${touchers.length})`,
    "a walk that finds nothing would pass every check below vacuously"
  );
  const dividers = [];
  for (const f of touchers) {
    const src = strip(read(f));
    const exemption = EXEMPT[f];
    if (exemption) {
      check(exemption(src), `${f}: its exemption from the scale rule still holds`);
      continue;
    }
    // The divide and the column need not be adjacent — `const raw =
    // row.raisedLamports` on one line and `Number(raw) / 1e9` twenty lines
    // later is the same defect. So: does this file mention the column AND
    // scale SOMETHING by a native unit, without going through the helpers?
    const scales = /\/\s*(1e9|1_000_000_000|LAMPORTS_PER_SOL|1e18)/.test(src);
    const viaHelper = /bondingProgressPct\(|raisedNativeWhole\(|tv2CurveFacts\(/.test(src);
    if (scales && !viaHelper) dividers.push(f);
  }
  check(
    dividers.length === 0,
    "no surface scales the raw raise by a native unit on its own",
    dividers.join("\n        ")
  );
  // And no surface may carry its own copy of a graduation constant.
  for (const f of [...touchers, "src/lib/launchpad/demoLaunches.ts"]) {
    const src = strip(read(f));
    check(
      !/(FAIR_)?GRADUATION_SOL\s*=\s*\d/.test(src),
      `${f}: declares no private graduation constant`
    );
    check(!/\b116\b/.test(src), `${f}: no trace of the stale 116 figure`);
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
    /raisedLamports: realQuoteReserves,/.test(evmIndex),
    "and the EVM indexer writes the raise, so the numerator exists at all"
  );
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
    /where: \{ chain: "robinhood", status: "GRADUATED" \}/.test(report),
    "and scopes that read to graduated Robinhood markets"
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
  /const totalFailure = result\.scanned > 0 && result\.updated === 0;/.test(cron) &&
    /status: totalFailure \? 500 : 200/.test(cron),
  "the sync route returns 500 when it scanned markets and updated none"
);
check(
  !/skipped\.length/.test(cron),
  "and does NOT alert on skipped[], which carries a known scoped gap on every run"
);
check(
  /CRON_SECRET_NOT_CONFIGURED/.test(cron),
  "an unset CRON_SECRET refuses rather than running the price writer wide open"
);

console.log(
  failures === 0
    ? "\nThe indexers fail closed, and each column has one writer.\n"
    : `\n${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
