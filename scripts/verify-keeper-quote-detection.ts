#!/usr/bin/env node
// The graduation keeper must not read "something threw" as "this is a SOL market".
//
// ── THE BUG THIS EXISTS FOR ──
// scripts/graduation-keeper.ts probed for a market's QuoteConfig like this:
//
//     try {
//       const qc = await lpAccounts.quoteConfig.fetch(quoteConfigPda);
//       …
//       const treasuryQuote = EXECUTE
//         ? await createAssociatedTokenAccountIdempotent(…)   // ← a NETWORK WRITE
//         : getAssociatedTokenAddressSync(…);
//       quote = { … };
//     } catch {
//       // No QuoteConfig => SOL-denominated, the path every existing market takes.
//     }
//
// The comment is true for exactly ONE of the ways that block throws. A transient
// RPC 429 on the fetch, a deserialize failure after a layout change, or a
// blockhash expiry on the ATA WRITE THAT SHARED THE TRY all landed in the same
// branch — and the keeper then cranked a quote market as if it were SOL:
// `graduate` and `migrate` sent with null quote accounts, reverting with
// QuoteVaultMismatch, naming an account the operator was never told was in play.
// Worse, the dry run took the other side of that ternary, so it printed
// "QUOTE market" while the execute run classified the same market as SOL. The
// two runs disagreed about what the market IS.
//
// ── WHY A GATE AND NOT "RUN THE KEEPER" ──
// graduation-keeper.ts needs Prisma and a live RPC, so it is not in the localnet
// suite and cannot be — and the founder rule in this repo is NO DATABASE WRITES,
// which rules out driving it end to end here. That is exactly why the
// classification was lifted into src/lib/launchpad/quoteDenomination.ts: the
// decision is pure, so it can be driven with fakes in milliseconds, in CI, with
// no toolchain. This file is the ONLY automated coverage that keeper logic has.
//
// ── WHAT IT ASSERTS ──
// Denomination is PROVENANCE — which asset did this market take money in. Only a
// DEFINITIVE ABSENCE may answer "sol". Every other outcome must propagate, so
// the caller skips the market instead of mis-cranking it.
//
// Usage: npx tsx scripts/verify-keeper-quote-detection.ts

import {
  classifyMarketDenomination,
  type Denomination,
} from "../src/lib/launchpad/quoteDenomination";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures += 1;
    if (detail) console.log(`        ${detail}`);
  }
};

/** A stand-in for PublicKey — the classifier only needs toBase58(). */
const key = (s: string) => ({ toBase58: () => s });

const QUOTE_CFG = key("QuoteCfgPda11111111111111111111111111111111");
const USDC = key("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TOKEN_PROG = key("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

type Acct = { data: Uint8Array };
const PRESENT: Acct = { data: new Uint8Array([1, 2, 3]) };

const decodeOk = () => ({ quoteMint: USDC, quoteTokenProgram: TOKEN_PROG });
const decodeThrows = () => {
  throw new Error("AccountDidNotDeserialize: QuoteConfig layout mismatch");
};

async function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; err: unknown }> {
  try {
    return { ok: true, value: await p };
  } catch (err) {
    return { ok: false, err };
  }
}

async function main() {
  console.log("\n── 1. A definitive absence is the ONLY way to answer \"sol\" ──");
  {
    const r = await settle(
      classifyMarketDenomination<typeof QUOTE_CFG, Acct>({
        quoteConfigPda: QUOTE_CFG,
        getAccountInfo: async () => null,
        decodeQuoteConfig: decodeOk,
      })
    );
    check(
      r.ok && (r.value as Denomination).kind === "sol",
      "account absent (chain answered null) => SOL-denominated",
      r.ok ? `got ${JSON.stringify(r.value)}` : `threw: ${String(r.err)}`
    );
  }

  console.log("\n── 2. A present, decodable QuoteConfig is a quote market ──");
  {
    const r = await settle(
      classifyMarketDenomination<typeof QUOTE_CFG, Acct>({
        quoteConfigPda: QUOTE_CFG,
        getAccountInfo: async () => PRESENT,
        decodeQuoteConfig: decodeOk,
      })
    );
    const d = r.ok ? (r.value as Denomination) : null;
    check(
      !!d && d.kind === "quote" && d.quoteMint.toBase58() === USDC.toBase58(),
      "account present => quote-denominated, carrying the pair asset",
      r.ok ? `got ${JSON.stringify(r.value)}` : `threw: ${String(r.err)}`
    );
    check(
      !!d && d.kind === "quote" && d.quoteTokenProgram.toBase58() === TOKEN_PROG.toBase58(),
      "and the token program the market PINNED, not a caller's choice"
    );
  }

  console.log("\n── 3. AN RPC FAILURE IS NOT A SOL MARKET ──");
  {
    // The regression. Before the fix this resolved to the SOL path and the
    // keeper cranked the market with null quote accounts.
    const r = await settle(
      classifyMarketDenomination<typeof QUOTE_CFG, Acct>({
        quoteConfigPda: QUOTE_CFG,
        getAccountInfo: async () => {
          throw new Error("429 Too Many Requests");
        },
        decodeQuoteConfig: decodeOk,
      })
    );
    check(
      !r.ok,
      "a rejected account read PROPAGATES — it never answers \"sol\"",
      r.ok
        ? `returned ${JSON.stringify(r.value)} instead of throwing. A transport ` +
          `failure is not evidence about which asset the market holds, and ` +
          `treating it as SOL sends graduate/migrate with null quote accounts ` +
          `on a market whose funds are quote tokens.`
        : undefined
    );
    check(
      !r.ok && /429/.test(String(r.err)),
      "and the ORIGINAL error survives, so the operator sees the real cause",
      !r.ok ? `got: ${String(r.err)}` : undefined
    );
  }

  console.log("\n── 4. A DECODE FAILURE IS NOT A SOL MARKET EITHER ──");
  {
    const r = await settle(
      classifyMarketDenomination<typeof QUOTE_CFG, Acct>({
        quoteConfigPda: QUOTE_CFG,
        getAccountInfo: async () => PRESENT,
        decodeQuoteConfig: decodeThrows,
      })
    );
    check(
      !r.ok,
      "an undecodable QuoteConfig PROPAGATES — the account exists, so the " +
        "market is NOT SOL-denominated whatever the layout says",
      r.ok
        ? `returned ${JSON.stringify(r.value)}. A QuoteConfig this client ` +
          `cannot read means the keeper does not know what asset the market ` +
          `holds, which is strictly worse than not cranking it.`
        : undefined
    );
    check(
      !r.ok && /deserialize/i.test(String(r.err)),
      "and it surfaces as a layout error, not as a missing account"
    );
  }

  console.log("\n── 5. The classifier contains no catch at all ──");
  {
    // Structural, and deliberately so: the whole defect was a catch that was
    // too wide. A future edit that reintroduces one inside this function would
    // pass cases 3 and 4 only if it rethrew — so assert the shape too, because
    // "it rethrows today" is a weaker claim than "there is nothing to rethrow".
    const fs = require("node:fs") as typeof import("node:fs");
    const path = require("node:path") as typeof import("node:path");
    const src = fs.readFileSync(
      path.resolve(__dirname, "../src/lib/launchpad/quoteDenomination.ts"),
      "utf8"
    );
    const body = src.slice(src.indexOf("export async function classifyMarketDenomination"));
    check(
      !/\bcatch\b/.test(body),
      "classifyMarketDenomination has no `catch` in its body",
      "a catch here is how the original bug was written; if one is genuinely " +
        "needed it must rethrow, and this gate should be replaced by a case " +
        "that proves the rethrow rather than deleted."
    );
  }

  console.log("\n═════════════════════════════════════════════\n");
  if (failures > 0) {
    console.error(`Keeper quote detection: ${failures} check(s) FAILED.`);
    process.exit(1);
  }
  console.log("Keeper quote detection holds: only a definitive absence means SOL.");
}

main().catch((e) => {
  console.error("verify-keeper-quote-detection crashed:", e);
  process.exit(1);
});
