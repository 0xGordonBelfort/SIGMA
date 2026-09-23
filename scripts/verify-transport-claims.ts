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
