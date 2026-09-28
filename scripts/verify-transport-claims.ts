#!/usr/bin/env node
// TRANSPORT_SUPPORT is a claim about code that EXISTS. This checks it.
//
// quoteAssets.ts says the flags are "a claim about deployed code" and that the
// derivation exists so "there is no single edit that turns a market on". But
// the flags themselves were two plain booleans: nothing stopped anyone setting
// `nonNative: true` against a launchpad with no quote vault in it, and every
// downstream gate would then go green while the picker offered pairs the chain
// rejects. A claim nobody checks is a comment.
//
// ⚠️ WHAT THIS CAN AND CANNOT PROVE.
// It proves the flag is not AHEAD OF THE SOURCE in this repo. It does NOT
// prove the source is deployed — that needs an RPC read of the program's
// bytecode, which is deliberately not in a build gate (see verify:env). So a
// green here means "the code exists", never "the chain has it". The remaining
// gap is one deploy, and it is the founder's.
//
// Usage: npx tsx scripts/verify-transport-claims.ts

import fs from "node:fs";
import path from "node:path";
import { TRANSPORT_SUPPORT } from "../src/lib/launchpad/quoteAssets";
const { stripComments } = require("./lib/strip-comments.mjs") as {
  stripComments: (src: string, p?: string) => string;
};

const ROOT = path.resolve(__dirname, "..");
const readDir = (d: string) =>
  fs.readdirSync(path.join(ROOT, d))
    .filter((f) => f.endsWith(".rs"))
    .map((f) => fs.readFileSync(path.join(ROOT, d, f), "utf8"))
    .join("\n");

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) { failures += 1; if (detail) console.log(`        ${detail}`); }
};

const launchpad = readDir("programs/sigma-launchpad/src");
const dex = readDir("programs/sigma-dex/src");

// Does a quote vault exist in the SOURCE? Per docs/quote-vault-phase-i.md the
// design is a QuoteConfig sibling PDA plus a vault token account. Both programs
// need it — a quote-denominated curve cannot graduate into a SOL-quoted pool.
const QUOTE_MARKERS = /\bQuoteConfig\b|\bquote_vault\b|\bQUOTE_SEED\b/;
const lpHasQuote = QUOTE_MARKERS.test(launchpad);
const dexHasQuote = QUOTE_MARKERS.test(dex);

console.log("\n── 1. nonNative is not ahead of the code ──");
{
  console.log(`        launchpad quote-vault symbols: ${lpHasQuote ? "present" : "ABSENT"}`);
  console.log(`        sigma-dex quote-vault symbols: ${dexHasQuote ? "present" : "ABSENT"}`);
  check(
    !TRANSPORT_SUPPORT.solana.nonNative || (lpHasQuote && dexHasQuote),
    "TRANSPORT_SUPPORT.solana.nonNative is false, or BOTH programs carry a quote vault",
    "nonNative claims the curve can hold a non-SOL quote. No QuoteConfig/quote_vault " +
      "exists in the program source, so the claim is false and the picker would offer " +
      "pairs the chain rejects. See docs/quote-vault-phase-i.md."
  );
}

console.log("\n── 2. token2022 is not ahead of the code, and not ahead of nonNative ──");
{
  check(
    !TRANSPORT_SUPPORT.solana.token2022 || (lpHasQuote && dexHasQuote),
    "TRANSPORT_SUPPORT.solana.token2022 is false, or a quote vault exists to hold one",
    "Token-2022 transport for a QUOTE asset is meaningless without a quote vault: " +
      "there is nothing for the extension-aware transfer to move into."
  );
  // Ordering, stated as an invariant rather than left to memory. Phase E after
  // Phase I: a Token-2022 quote is a non-native quote, so token2022 => nonNative.
  check(
    !TRANSPORT_SUPPORT.solana.token2022 || TRANSPORT_SUPPORT.solana.nonNative,
    "and token2022 implies nonNative — every Token-2022 quote is a non-native quote"
  );
}

console.log("\n── 2c. nonNative may not ship while a MIXED-UNIT column is valued ──");
{
  // ⚠️ THIS IS A PAYOUT GUARD, NOT A DISPLAY ONE.
  // TokenTrade.solLamports is documented in prisma/schema.prisma as "SOL delta
  // (lamports)". On a quote market the indexer writes the PAIR ASSET's base
  // units into that same column, with no marker distinguishing them. So the
  // column is mixed-unit the moment nonNative is true.
  //
  // src/lib/points.ts then does, for the Diamonds balance:
  //
  //     prisma.tokenTrade.aggregate({ _sum: { solLamports: true } })   // all mints
  //     const buyUsd = (Number(sum) / 1e9) * solUsd
  //     tradingDiamonds = floor(buyUsd * TRADE_DIAMONDS_PER_USD + ...)
  //
  // One SQL sum across every mint the wallet ever traded, divided by 1e9 and
  // multiplied by the SOL price. Diamonds convert to an airdrop, so a wrong
  // figure there is a PAYOUT bug, not a rendering bug — and it is minted from a
  // number that adds two different assets together.
  //
  // WHY THIS IS A FLAG GATE AND NOT A FIX IN points.ts. The engine cannot tell
  // the assets apart, and neither of the two ways to let it is available here:
  //   • a denomination marker on TokenTrade — a Prisma schema change, and
  //     migrations are out of scope by standing instruction
  //   • an on-chain probe per distinct mint — points.ts holds no Connection at
  //     all (prisma + the SOL oracle only) and is called from
  //     src/app/(app)/layout.tsx, i.e. on every page load
  // So the honest move is to make the flag flip IMPOSSIBLE to do quietly: this
  // is the same job section 1 does for the program's quote vault, applied to the
  // data layer that feeds the airdrop.
  const schema = fs.readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8");
  const tokenTrade = /model TokenTrade \{[\s\S]*?\n\}/.exec(schema)?.[0] ?? "";
  // A marker is anything that records the fill's asset on the row itself. Named
  // broadly on purpose: the point is that SOMETHING disambiguates, not which
  // spelling was chosen.
  const MARKER = /quoteMint|quoteDecimals|denomination|isQuote|assetMint|quoteAmount/;
  const hasMarker = MARKER.test(tokenTrade);

  const pointsRaw = fs.readFileSync(path.join(ROOT, "src/lib/points.ts"), "utf8");
  const points = stripComments(pointsRaw, "src/lib/points.ts");
  // Does the Diamonds path value solLamports at the SOL rate at all?
  const valuesAtSolRate =
    /_sum:\s*\{\s*solLamports:\s*true/.test(points) && /solUsd/.test(points);
  const pointsIsQuoteAware = /quoteMint|isQuote|denomination|quoteConfig/i.test(points);

  console.log(`        TokenTrade carries a denomination marker: ${hasMarker ? "yes" : "NO"}`);
  console.log(`        points.ts values solLamports at the SOL rate: ${valuesAtSolRate ? "yes" : "no"}`);
  console.log(`        points.ts is quote-aware: ${pointsIsQuoteAware ? "yes" : "NO"}`);

  check(
    !TRANSPORT_SUPPORT.solana.nonNative || !valuesAtSolRate || hasMarker || pointsIsQuoteAware,
    "nonNative is false, or the Diamonds path can tell a quote fill from a SOL one",
    "nonNative claims the curve can take a non-SOL asset. The indexer then writes " +
      "that asset's base units into TokenTrade.solLamports — a column whose only " +
      "documented meaning is lamports — and src/lib/points.ts sums it across ALL " +
      "mints, divides by 1e9, multiplies by the SOL/USD rate, and MINTS DIAMONDS " +
      "from the result. Diamonds convert to an airdrop.\n" +
      "        Unblock it one of two ways, both of which satisfy this check:\n" +
      "          1. add a denomination marker to model TokenTrade (a migration), or\n" +
      "          2. make src/lib/points.ts establish denomination and exclude or " +
      "value quote fills correctly.\n" +
      "        Tracked as F217. Do NOT satisfy this by deleting the aggregate."
  );

  // Non-vacuity: prove each half of the condition can actually be observed,
  // because a guard whose inputs never change is the dead-check shape this repo
  // keeps finding.
  check(
    valuesAtSolRate,
    "and the guard's premise is real — points.ts DOES sum solLamports and apply solUsd",
    "the aggregate or the rate is gone, so this check now passes for a reason " +
      "unrelated to the hazard. Re-read points.ts and re-aim it."
  );
  check(
    MARKER.test("quoteMint String?") && !MARKER.test("solLamports BigInt"),
    "and the marker pattern matches a marker while ignoring the mixed column"
  );
}

console.log("\n── 2d. nonNative may not ship while the CLIENT has no quote path ──");
{
  // ⚠️ THIS INTERLOCK WAS FILED AS F216 AND NOT ENFORCED, WHICH IS THE WHOLE
  //    FAILURE MODE THIS FILE EXISTS TO PREVENT.
  // The DEX builders in src/lib/solana/dexPrograms.ts gained a DexQuoteLeg so
  // they CAN express a quote trade, and verify-client-ordinals section 2b checks
  // the slot contents. But src/lib/solana/useSigmaDex.ts — the only caller —
  // still passes no leg, so every swap, add_liquidity and remove_liquidity on a
  // quote pool reverts with QuoteVaultMissing. Flipping nonNative without this
  // ships pools no user can trade, add liquidity to, or withdraw from, while the
  // launchpad side can already create, graduate and fire them.
  //
  // A filed finding is a note. This is the gate.
  const dexClient = stripComments(
    fs.readFileSync(path.join(ROOT, "src/lib/solana/dexPrograms.ts"), "utf8"),
    "src/lib/solana/dexPrograms.ts"
  );
  const hook = stripComments(
    fs.readFileSync(path.join(ROOT, "src/lib/solana/useSigmaDex.ts"), "utf8"),
    "src/lib/solana/useSigmaDex.ts"
  );
  // CAN the builders express it, and DOES the caller use it? Both halves, because
  // the capability without the caller is exactly today's state.
  const buildersCan = /DexQuoteLeg/.test(dexClient);
  const hookPasses = /\bquote\s*:/.test(hook);

  console.log(`        builders accept a quote leg: ${buildersCan ? "yes" : "NO"}`);
  console.log(`        the hook passes one:         ${hookPasses ? "yes" : "NO"}`);

  check(
    !TRANSPORT_SUPPORT.solana.nonNative || (buildersCan && hookPasses),
    "nonNative is false, or the web client can actually trade a quote pool",
    "nonNative claims non-SOL pairs are live. The DEX program reads " +
      "[\"pool_quote\", mint], takes its quote branch, and unwraps quote_mint / " +
      "user_quote / pool_quote_vault / quote_token_program with " +
      "ok_or(QuoteVaultMissing) — so a client that sends Anchor's None for those " +
      "slots cannot trade, add liquidity to, or WITHDRAW FROM a quote pool at " +
      "all.\n        Tracked as F216. Fix is in useSigmaDex.ts: read PoolQuote, " +
      "derive the quote ATAs, pass a DexQuoteLeg."
  );
  // Non-vacuity, both directions: prove each probe can read a false as well as a
  // true, or the conjunction above could be satisfied by a pattern that always
  // matches.
  check(
    /DexQuoteLeg/.test("export type DexQuoteLeg = {") && !/DexQuoteLeg/.test("quote: null"),
    "and the builder probe distinguishes a quote-leg type from an absent one"
  );
  check(
    /\bquote\s*:/.test("buildSwapInstruction({ quote: leg })") &&
      !/\bquote\s*:/.test("buildSwapInstruction({ mint, user })"),
    "and the caller probe distinguishes passing a leg from not passing one"
  );
}

console.log("\n── 3. The EVM flags say what they mean ──");
{
  check(
    TRANSPORT_SUPPORT.robinhood.token2022 === false,
    "robinhood.token2022 is false — Token-2022 is a Solana program and has no EVM meaning"
  );
}

console.log("\n── 4. Non-vacuity: the markers would actually fire ──");
{
  // A marker set that matches nothing can never fail, which is the shape of
  // every dead check corrected earlier in this repo. Prove the pattern works
  // against a string that SHOULD match before trusting a negative result.
  check(
    QUOTE_MARKERS.test("pub struct QuoteConfig { pub quote_mint: Pubkey }"),
    "the quote-vault pattern matches a QuoteConfig declaration when one exists"
  );
  check(
    !QUOTE_MARKERS.test("pub struct Market { pub virtual_sol: u64 }"),
    "and does not match today's lamport-only Market"
  );
}

console.log("\n── 5. Big Red survives the quote vault ──");
{
  // ⚠️ THIS CHECK HAS NOW BEEN WRITTEN TWICE AND REVERSED ONCE. THE ROUND TRIP
  // IS THE POINT, SO IT IS RECORDED RATHER THAN TIDIED AWAY.
  //   v1  a quote vault may not ship without a Big Red TOKEN VAULT beside it
  //   v2  replaced with a SOL-only guard, on the premise that buyers always
  //       pay SOL so the creator fee is always lamports
  //   v3  back to v1, because the premise was false and the upstream docs say
  //       so outright:
  //         custom-pairs FAQ — "Trading fees, Creator Fees, and Cashback
  //         Rewards on a coin are collected and paid in the asset it is
  //         paired with."
  //         BUY.md — buy_v2 takes a `quote_mint`; `max_sol_cost` is the
  //         "Maximum QUOTE amount ... including fees to the protocol and
  //         creator"; SOL pairs pass wrapped SOL.
  // The lesson worth keeping: v2 was reasoned from the code we had rather than
  // from what the product has to do, and a gate written that way encodes the
  // mistake and then certifies it.
  //
  // The creator fee is denominated in the PAIR ASSET. On a quote market it
  // cannot reach ["bigred", mint] — a SystemAccount holds lamports only — so
  // shipping quote support without a Big Red token vault deletes the creator's
  // buyback on every quote market, silently.
  const BIGRED_QUOTE = /BIG_RED_VAULT_SEED|bigred_vault|big_red_quote_vault/;
  const hasBigRedQuote = BIGRED_QUOTE.test(launchpad);
  console.log(`        quote vault in launchpad     : ${lpHasQuote ? "present" : "ABSENT"}`);
  console.log(`        Big Red quote route          : ${hasBigRedQuote ? "present" : "ABSENT"}`);
  check(
    !lpHasQuote || hasBigRedQuote,
    "a quote vault never ships without a Big Red quote route alongside it",
    "QuoteConfig/quote_vault exists but no Big Red token vault does. The creator " +
      "fee on a quote market is quote-denominated (pump.fun custom-pairs FAQ), so " +
      "Big Red would be silently dead on every quote market."
  );
  if (!lpHasQuote) {
    console.log(
      "  ····  DORMANT: no quote vault exists yet, so the check above is vacuously\n" +
        "        true. It arms itself the moment Phase I lands."
    );
  }
  check(
    BIGRED_QUOTE.test("pub const BIG_RED_VAULT_SEED: &[u8] = b\"bigred_vault\";"),
    "and the Big Red quote-route pattern matches a real declaration"
  );
}

console.log(
  "\n  ⚠ SOURCE-PRESENCE ONLY. A green run means the code exists in this repo,\n" +
    "    NOT that it is deployed. Deployment is checked by an RPC read, which is\n" +
    "    deliberately outside the build gates.\n"
);
console.log(
  failures === 0
    ? "Transport claims match the code that exists.\n"
    : `${failures} check(s) FAILED.\n`
);
process.exit(failures === 0 ? 0 : 1);
