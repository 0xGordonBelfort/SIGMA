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
  // ⚠️ THIS IS A PAYOUT GUARD FIRST AND A DISPLAY GUARD SECOND.
  // prisma/schema.prisma documents TokenTrade.solLamports as "SOL delta
  // (lamports)". On a quote market the indexer writes the PAIR ASSET's base units
  // into that same column, with nothing on the row recording which asset it is.
  // TokenLaunch.raisedLamports has the same problem. So both columns are
  // MIXED-UNIT the moment nonNative is true, and every consumer that divides by
  // 1e9 and multiplies by a SOL rate is wrong for a quote market.
  //
  // The sharpest one is src/lib/points.ts, which sums solLamports across EVERY
  // mint a wallet has traded and MINTS DIAMONDS from the result. Diamonds convert
  // to an airdrop, so that is a payout bug, not a rendering bug — and the sum adds
  // two different assets together before valuing them at one asset's price.
  //
  // ⚠️ THE CONSUMER LIST IS DERIVED, NOT LISTED. Three reviews named six of these
  // files between them; walking the tree finds fourteen. A hardcoded list would
  // have frozen at six and gone quietly stale as surfaces were added — the exact
  // rot this repo keeps finding. Add a new consumer without quote-awareness and
  // this check grows by one on its own.
  const RATE = /solUsd|fetchSolUsd|LAMPORTS_PER_SOL|\/\s*1e9/;
  const AWARE = /quoteMint|isQuote|denomination|quoteConfig|classifyMarketDenomination/i;
  const COLUMN = /solLamports|raisedLamports/;
  // Excluded by ROLE, each for a stated reason, so the exclusions are auditable:
  //   verify-*        — these gates read the columns to check them, not to value them
  //   audit/findings  — the tracked-findings registry quotes them as evidence
  //   quoteAssets     — this flag's own module
  const EXCLUDE = /(^|\/)(verify-[^/]*|findings\.ts|quoteAssets\.ts)$|\.test\./;

  const walk = (dir: string, out: string[] = []): string[] => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name === "node_modules" || e.name.startsWith(".")) continue;
        walk(rel, out);
      } else if (/\.(ts|tsx|mjs)$/.test(e.name)) out.push(rel);
    }
    return out;
  };
  const candidates = [...walk("src"), ...walk("scripts")].filter((f) => !EXCLUDE.test(f));
  const unaware: string[] = [];
  let readers = 0;
  for (const f of candidates) {
    const t = stripComments(fs.readFileSync(path.join(ROOT, f), "utf8"), f);
    if (!COLUMN.test(t)) continue;
    readers += 1;
    if (RATE.test(t) && !AWARE.test(t)) unaware.push(f);
  }

  console.log(`        files reading solLamports/raisedLamports: ${readers}`);
  console.log(`        of those, valuing at a SOL rate with NO quote awareness: ${unaware.length}`);

  check(
    !TRANSPORT_SUPPORT.solana.nonNative || unaware.length === 0,
    "nonNative is false, or every consumer of the mixed-unit columns is quote-aware",
    `${unaware.length} consumer(s) divide a lamport-shaped column by 1e9 and value it at ` +
      `the SOL rate with no idea the asset might not be SOL:\n        ` +
      unaware.join("\n        ") +
      `\n        The payout one is src/lib/points.ts — it MINTS DIAMONDS from that sum, ` +
      `and Diamonds convert to an airdrop.\n        Tracked as F217. Unblock by adding a ` +
      `denomination marker to model TokenTrade (a migration) so these can filter, or by ` +
      `making each consumer establish denomination. Do NOT satisfy this by deleting the ` +
      `conversions.`
  );

  // Non-vacuity, both directions. A detector that finds nothing would make the
  // check above pass for a reason unrelated to the hazard.
  check(
    readers > 0 && unaware.length > 0,
    `and the detector is live — it found ${readers} reader(s) and ${unaware.length} unaware consumer(s)`,
    "it found none, so the walk, the column pattern or the exclusions are wrong. " +
      "This check exists because an empty result and a clean result look identical."
  );
  check(
    RATE.test("const x = Number(v) / 1e9") && !RATE.test("const x = Number(v) / 1e6"),
    "and the rate pattern distinguishes a lamport divisor from another one"
  );
  check(
    AWARE.test("if (isQuoteMarket) return null;") && !AWARE.test("const sol = lamports / 1e9;"),
    "and the awareness pattern distinguishes a quote-aware file from a blind one"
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
  // ⚠️ THIS WAS `/\bquote\s*:/` AND IT PASSED ON `quote: null` — F216'S OWN
  //    BROKEN STATE. The key's PRESENCE was standing in for a leg being passed.
  // Measured against the predicate as it stood, every one of these satisfied it:
  //   { quote: leg }                      — the intended pass
  //   { quote: null }                     — F216 exactly: Anchor's None, every
  //                                         swap/add/remove reverts QuoteVaultMissing
  //   { quote: undefined }
  //   type Args = { quote: … }            — a type annotation, no call at all
  //   const q = { quote: priceQuote, ts } — an unrelated price-quote object
  // and the section's own non-vacuity probe contrasted only `{ quote: leg }` against
  // `{ mint, user }`, so it never tested the one value that matters. `quote: null` is
  // the first thing someone closing F216 writes, which is the worst possible blind
  // spot for the interlock that gates the flag on the client being able to trade.
  //
  // So the predicate tracks the MECHANISM F216 names — "read PoolQuote, derive the
  // quote ATAs, pass a DexQuoteLeg" — not a key:
  //   1. a `quote:` whose value is not the null/undefined literal, and
  //   2. the hook actually DERIVES the leg (deriveDexPoolQuoteVault / DexQuoteLeg),
  //      because a leg that is passed without being derived is not a leg.
  // Both halves, because either alone is satisfiable by the broken state: (1) alone
  // passes `quote: someMaybeNullVariable`, and (2) alone passes a file that imports
  // the deriver and never calls it.
  const passesNonNullQuote = /\bquote\s*:\s*(?!null\b|undefined\b)[A-Za-z_$({[]/.test(hook);
  const derivesLeg = /deriveDexPoolQuoteVault|DexQuoteLeg/.test(hook);
  const hookPasses = passesNonNullQuote && derivesLeg;

  console.log(`        builders accept a quote leg: ${buildersCan ? "yes" : "NO"}`);
  console.log(
    `        the hook passes one:         ${hookPasses ? "yes" : "NO"}` +
      `  (non-null quote: ${passesNonNullQuote ? "yes" : "NO"}, derives the leg: ${derivesLeg ? "yes" : "NO"})`
  );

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
  // ⚠️ AND THE CALLER PROBE IS TESTED AGAINST THE BROKEN STATE, NOT ONLY THE
  //    ABSENT ONE. The version this replaces contrasted `{ quote: leg }` with
  //    `{ mint, user }` — a leg against nothing — and so never asked the question the
  // interlock exists to answer. `quote: null` is not "nothing": it is a passed
  // argument that means None on the wire, which is precisely F216.
  const probe = (src: string) =>
    /\bquote\s*:\s*(?!null\b|undefined\b)[A-Za-z_$({[]/.test(src);
  const MUST_PASS: readonly string[] = [
    "buildSwapInstruction({ quote: leg })",
    "buildSwapInstruction({ quote: { quoteMint, userQuote } })",
    "buildSwapInstruction({ quote: buildLeg(pool) })",
  ];
  const MUST_FAIL: readonly string[] = [
    "buildSwapInstruction({ mint, user })",
    "buildSwapInstruction({ quote: null })",
    "buildSwapInstruction({ quote: undefined })",
  ];
  const wrongPass = MUST_FAIL.filter((c) => probe(c));
  const wrongFail = MUST_PASS.filter((c) => !probe(c));
  check(
    wrongPass.length === 0 && wrongFail.length === 0,
    `and the caller probe tells a real leg from a null one (${MUST_PASS.length} pass, ${MUST_FAIL.length} fail cases)`,
    [
      wrongPass.length ? `wrongly ACCEPTED: ${wrongPass.join(" | ")}` : "",
      wrongFail.length ? `wrongly REJECTED: ${wrongFail.join(" | ")}` : "",
    ]
      .filter(Boolean)
      .join("  —  ")
  );
  // And the derivation half is a real discriminator too, not a constant true.
  check(
    /deriveDexPoolQuoteVault|DexQuoteLeg/.test("const v = deriveDexPoolQuoteVault(mint);") &&
      !/deriveDexPoolQuoteVault|DexQuoteLeg/.test("const v = derivePoolVault(mint);"),
    "and the derivation probe distinguishes deriving a quote vault from deriving a SOL one"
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
  //         custom-pairs FAQ — trading fees and creator fees on a coin are
  //         collected and paid in the asset it is paired with (the FAQ's
  //         wording once named a third, since-retired fee kind beside them).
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
