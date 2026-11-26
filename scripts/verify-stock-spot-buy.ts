#!/usr/bin/env node
// The tokenized-stock spot buy, asserted (2026-11-24).
//
// ── WHY A GATE ──
// Every invariant below fails SILENTLY if a later edit drifts:
//   • a non-registry Solana mint reaching the rail routes a Sigma-launched
//     token around its own pool and split (CLAUDE.md: never routed around);
//   • Relay answering same-chain for EVM would open swaps nobody priced;
//   • a hand-typed program id that is a valid key but the wrong program reads
//     every wallet as empty — exactly how every Relay build from Solana was
//     refused as "$0.00" from da4ef431 until this change;
//   • a same-chain stock quoted from the bridge bands charges bridge economics
//     for a swap (verify-fee-invariants.ts says so in its own words).
// None of that is visible in a diff, and none of it throws.
//
// No network, no env: pure reads of the modules and their source.
//
// Usage: npx tsx scripts/verify-stock-spot-buy.ts

import fs from "node:fs";
import path from "node:path";
import { PUMP_PAIRS } from "../src/lib/launchpad/pumpPairs";
import { QUOTE_ASSETS } from "../src/lib/launchpad/quoteAssets";
import {
  EVM_STOCK_TOKENS,
  allSpotEquities,
  isSpotEquityMint,
  spotEquityForMint,
  stockTokenFor,
} from "../src/lib/stocks/spotEquities";
import { dispatchFor } from "../src/lib/execution/router";
import { RelayProvider } from "../src/lib/execution/relay";
import { DeBridgeProvider } from "../src/lib/execution/debridge";
import { resolveFeeTier, FEE_TIERS } from "../src/lib/launchpad/fees";
import { readJupiterRouteArgs } from "../src/lib/execution/solana/jupiterRoute";
import type { TradeIntent } from "../src/lib/execution/types";

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures += 1;
    if (detail) console.log(`        ${detail}`);
  }
};
const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const intent = (buyChain: TradeIntent["buy"]["chain"], token: string): TradeIntent => ({
  userId: "gate",
  sell: { chain: "solana", token: USDC, decimals: 6, amountRaw: 5_000_000n },
  buy: { chain: buyChain, token, decimals: 8 },
  slippageBps: 2000,
  recipient: "r",
  sender: "s",
});

console.log("\n§1 The allowlist is exactly the registries' equities");
{
  const fromPump = PUMP_PAIRS.filter((p) => p.class === "equity" && p.address).map((p) => p.address!);
  const fromQuote = QUOTE_ASSETS.filter((a) => a.chain === "solana" && a.class === "equity" && a.address).map((a) => a.address!);
  const expected = new Set([...fromPump, ...fromQuote]);
  const got = new Set(allSpotEquities().map((e) => e.mint));
  check(got.size === expected.size && [...expected].every((m) => got.has(m)),
    `spot equities = PUMP_PAIRS ∪ QUOTE_ASSETS equities (${got.size})`,
    `expected ${expected.size}, got ${got.size}`);
  const nonEquity = PUMP_PAIRS.filter((p) => p.class !== "equity" && p.address).find((p) => isSpotEquityMint(p.address));
  check(!nonEquity, "no non-equity registry mint is spot-buyable", nonEquity?.symbol);
  const first = fromPump[0];
  check(!isSpotEquityMint(first.toLowerCase()), "lookup is case-SIGNIFICANT (a folded base58 mint is not a stock)");
  check(spotEquityForMint(`solana:${first}`)?.mint === first, "a chain-scoped `solana:<mint>` resolves to the bare mint");
}

console.log("\n§2 Dispatch: only a registry stock leaves the Sigma DEX path");
{
  const stockMint = allSpotEquities()[0].mint;
  check(dispatchFor(intent("solana", stockMint)).kind === "solana-spot-equity", "a registry stock dispatches solana-spot-equity");
  check(dispatchFor(intent("solana", USDC)).kind === "solana-native", "USDC (registry stable, not equity) stays solana-native");
  check(dispatchFor(intent("solana", "So11111111111111111111111111111111111111112")).kind === "solana-native",
    "an arbitrary / Sigma-launched Solana mint stays solana-native");
  check(dispatchFor(intent("base", EVM_STOCK_TOKENS[0].address.toLowerCase())).kind === "cross-chain",
    "an EVM stock token is an ordinary cross-chain buy");
}

console.log("\n§3 Same-chain support is Solana-only, and Relay-only");
{
  const relay = new RelayProvider();
  const dln = new DeBridgeProvider();
  check(relay.supports("solana", "solana"), "Relay serves solana -> solana (a swap)");
  for (const c of ["base", "bsc", "robinhood", "ethereum", "hyperevm"] as const) {
    check(!relay.supports(c, c), `Relay refuses ${c} -> ${c}`);
  }
  check(!dln.supports("solana", "solana"), "deBridge DLN never serves same-chain");
}

console.log("\n§4 No hand-typed token program ids in the rail");
{
  const src = read("src/lib/execution/relay.ts");
  const literal = /new PublicKey\(\s*["'](Token|AToken)[1-9A-HJ-NP-Za-km-z]{30,}["']\s*\)/.exec(src);
  check(!literal, "relay.ts builds no Token/ATA program id from a string literal", literal?.[0]);
  check(/from "@solana\/spl-token"/.test(src) && /ASSOCIATED_TOKEN_PROGRAM_ID/.test(src) && /TOKEN_2022_PROGRAM_ID/.test(src),
    "relay.ts takes ATA / Token-2022 ids from @solana/spl-token");
  check(!src.includes("ATokenGPvbdGVxr1b6hRvQoHN5ndBkrzBSsqvR9pXpF4") && !src.includes("TokenzQdBNbLqP5VvEQ3cB8BnhGKVJLvqx7dZyzTyfK"),
    "neither mistyped id from da4ef431 is back");
}

console.log("\n§5 A same-chain stock is priced as a non-platform swap, never from the bridge bands");
{
  const tier = resolveFeeTier({ isPlatformLaunch: false, chain: "solana" });
  check(tier.id === "nonplatform_solana", "resolveFeeTier(non-platform, solana) = nonplatform_solana", tier.id);
  const route = read("src/app/api/intents/quote/route.ts");
  check(/resolveFeeTier\(\{\s*isPlatformLaunch:\s*false,\s*chain:\s*"solana"\s*\}\)/.test(route),
    "the quote route prices a spot equity through resolveFeeTier(non-platform, solana)");
  check(/spotEquity\s*\?\s*\(notionalMicroUsd \* BigInt\(stockTier\.totalBps\)\)/.test(route.replace(/\s+/g, " ")) ||
    /stockTier\s*\?\s*\(notionalMicroUsd \* BigInt\(stockTier\.totalBps\)\)/.test(route.replace(/\s+/g, " ")),
    "the stock fee is the tier's bps of the notional");
  check(FEE_TIERS.cross_chain.stage === "cross_chain", "the bridge schedule is still its own stage");
}

console.log("\n§6 The EVM stock registry is exact and well-formed");
{
  const seen = new Set<string>();
  let ok = true;
  for (const t of EVM_STOCK_TOKENS) {
    const k = `${t.chain}:${t.address.toLowerCase()}`;
    if (seen.has(k) || !/^0x[0-9a-fA-F]{40}$/.test(t.address) || !(t.decimals > 0 && t.decimals <= 36)) ok = false;
    seen.add(k);
    if (stockTokenFor(t.chain, t.address.toUpperCase().replace("0X", "0x"))?.address !== t.address) ok = false;
  }
  check(ok, `${EVM_STOCK_TOKENS.length} EVM stock tokens: unique, valid addresses, sane decimals, case-insensitive lookup`);
  check(stockTokenFor("base", "0x0000000000000000000000000000000000000001") === null, "an unlisted address is not a stock");
}

console.log("\n§7 Jupiter `route` arguments are read where Anchor reads them");
{
  // A real Relay same-chain route (AMC, $5, 2026-11-24): one RaydiumClmmV2
  // step, then in 4,992,500 · quoted out 1,698,326 · 2000 bps · 0 fee.
  const honest = Buffer.from(
    "e517cb977ae3ad2a0100000028640001f42d4c000000000016ea190000000000d00700",
    "hex"
  );
  const throws = (f: () => unknown) => {
    try {
      f();
      return false;
    } catch {
      return true;
    }
  };
  let args: ReturnType<typeof readJupiterRouteArgs> | null = null;
  try {
    args = readJupiterRouteArgs(honest);
  } catch {
    args = null;
  }
  check(
    !!args && args.inAmount === 4_992_500n && args.quotedOutAmount === 1_698_326n &&
      args.slippageBps === 2000 && args.platformFeeBps === 0,
    "a real Relay route reads in 4,992,500 / out 1,698,326 / 2000 bps / 0 fee"
  );
  // The attack: zero-floor arguments where Anchor reads them, an honest copy
  // appended where a tail-reader would look.
  const tail = honest.subarray(honest.length - 19);
  const evil = Buffer.from(tail);
  evil.writeBigUInt64LE(1n, 8);
  evil.writeUInt16LE(10_000, 16);
  const appended = Buffer.concat([honest.subarray(0, honest.length - 19), evil, tail]);
  check(throws(() => readJupiterRouteArgs(appended)),
    "arguments followed by ANY trailing bytes are refused (Anchor ignores them)");
  const unknownTag = Buffer.from(honest);
  unknownTag[12] = 0xfe;
  check(throws(() => readJupiterRouteArgs(unknownTag)), "an unknown swap tag is refused, never width-guessed");
  const relaySrc = read("src/lib/execution/relay.ts");
  check(/readJupiterRouteArgs\(d\)/.test(relaySrc) && !/d\.subarray\(d\.length - 19\)/.test(relaySrc),
    "relay.ts reads the route arguments through readJupiterRouteArgs, never from the tail");
  check(/ix\.keys\[6\]/.test(relaySrc), "relay.ts requires the platform-fee account to be Jupiter's None");
}

console.log("\n§8 An address the account does not own is refused before any no-wallet answer");
{
  // The holdings route's Base stock leg reads the account's EVM wallets by
  // userId, so an `?owner=` that is not the viewer's must be refused even when
  // the viewer has no Solana wallet; otherwise the docking station's creator
  // audit lists the viewer's own stock tokens as the creator's.
  const src = read("src/lib/portfolio/owners.ts");
  const ownerCheck = src.indexOf('searchParams.get("owner")');
  const noWalletOk = src.search(/if\s*\(\s*owned\.length\s*===\s*0\s*\)\s*return\s*\{\s*ok:\s*true/);
  check(ownerCheck >= 0 && (noWalletOk === -1 || ownerCheck < noWalletOk),
    "owners.ts validates ?owner= before any ok-answer for an account with no Solana wallet");
}

console.log(`\n${failures === 0 ? "PASS" : `FAIL — ${failures} check(s)`}`);
process.exit(failures === 0 ? 0 : 1);
