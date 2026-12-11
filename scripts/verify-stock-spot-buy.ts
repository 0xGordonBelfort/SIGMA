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
import {
  armSentence,
  maxStockNotionalUsd,
  maxStockNotionalUsdFor,
  stockDemoRefusal,
  stockInFlightRefusal,
  stockSellRefusal,
  ticketRefusal,
  STOCK_MAX_ORDER_USD,
} from "../src/lib/stocks/stockBuyCopy";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  AddressLookupTableAccount,
  Keypair,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { encodeFunctionData, erc20Abi } from "viem";
import {
  FeeLegInputError,
  bookedFeeLegRecord,
  buildEvmFeeTransfer,
  buildSolanaFeeLeg,
  embeddedFeeLegRecord,
  embeddedFeeMicroUsd,
  evmFeeTransferProblem,
  feeLegRecordOf,
  feeLegWatcherHolder,
  forbiddenTreasuryReason,
  INTENT_WATCHER_LEASE_NAME,
  readEvmFeeTreasury,
  readSolanaFeeTreasury,
  solanaFeeLegProblem,
  treasuryGainFromMeta,
  treasuryTokenAccountProblem,
  watcherSettlesFeeLegs,
  type FeeLegRecord,
} from "../src/lib/execution/feeLeg";
import { assembleSolanaRelayBuild, type SolanaBuildReads } from "../src/lib/execution/relay";
import { releaseLegsFor } from "../src/lib/execution/settlement";
import { UnsafeRouteError, type RouteQuote } from "../src/lib/execution/types";
import { PACKET_DATA_SIZE_BYTES, wireSize } from "../src/lib/solana/txSize";
import { RELAY_SOLANA_NVDAX_5USD, type RelayQuoteFixture } from "./fixtures/relay-solana-nvdax-5usd";
import { RELAY_SOLANA_TO_BASE_NVDAC_5USD } from "./fixtures/relay-solana-to-base-nvdac-5usd";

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
  const leg = read("src/lib/execution/feeLeg.ts");
  const legLiteral = /new PublicKey\(\s*["'](Token|AToken)[1-9A-HJ-NP-Za-km-z]{30,}["']\s*\)/.exec(leg);
  check(!legLiteral && /from "@solana\/spl-token"/.test(leg) && /TOKEN_PROGRAM_ID/.test(leg),
    "feeLeg.ts takes the Token program id from @solana/spl-token too, never a literal", legLiteral?.[0]);
  const legCode = stripComments(leg, "src/lib/execution/feeLeg.ts");
  const envUses = legCode.match(/process\.env/g) ?? [];
  const envDefaults = legCode.match(/env: Env = process\.env\)/g) ?? [];
  check(!/["']server-only["']/.test(legCode) && envDefaults.length > 0 && envUses.length === envDefaults.length,
    "feeLeg.ts has no server-only import, and process.env appears only as a function's default parameter (read when called, never at import — the watcher loads it under plain tsx)",
    `process.env uses ${envUses.length}, as a default parameter ${envDefaults.length}`);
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

// ── Helpers for the client sections (code only, comments stripped) ──
const code = (rel: string) => stripComments(read(rel), rel);
/** The body of the first block that opens at `head` (brace-matched). */
const bodyAt = (src: string, head: string | RegExp): string => {
  const at = typeof head === "string" ? src.indexOf(head) : src.search(head);
  if (at < 0) return "";
  const open = src.indexOf("{", at);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return "";
};
/** A function's BODY: skips its parameter list first (a destructured
 *  `({ chip }: { chip: string })` would otherwise be taken for the body). */
const fnBody = (src: string, head: string): string => {
  const at = src.indexOf(head);
  if (at < 0) return "";
  const open = src.indexOf("(", at);
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "(") depth += 1;
    else if (src[i] === ")") {
      depth -= 1;
      if (depth === 0) return bodyAt(src.slice(i), "{");
    }
  }
  return "";
};
const walk = (dir: string): string[] =>
  fs.readdirSync(path.join(__dirname, "..", dir), { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? walk(`${dir}/${d.name}`)
      : /\.(ts|tsx)$/.test(d.name)
        ? [`${dir}/${d.name}`]
        : []
  );

/** The whole opening tag of a JSX element starting at `at` — brace-aware,
 *  so `=>` inside a prop and a nested `<X />` inside a prop do not end it. */
const openTag = (src: string, at: number): string => {
  let depth = 0;
  for (let i = at; i < src.length; i += 1) {
    const c = src[i];
    if (c === "{") depth += 1;
    else if (c === "}") depth -= 1;
    else if (depth === 0 && c === ">") return src.slice(at, i + 1);
  }
  return "";
};

console.log("\n§9 Trenches Stocks rows are the Memes card: no star, no Buy, they open the docking station");
{
  // Founder 2026-11-25: "Stocks is its own category like Memes and NFTs —
  // same card layout, same styling … Buy lives inside the dock."
  const panel = code("src/components/feed/creators/panels/TokensPanel.tsx");
  const stocks = fnBody(panel, "export function StocksPanel(");
  check(/<TokenRow\b/.test(stocks) && /figure="price"/.test(stocks),
    "StocksPanel renders TokenRow (the Memes card) with figure=\"price\"");
  check(!/function\s+(StockRow|StarButton|CapNotice)\b/.test(panel),
    "no StockRow / StarButton / CapNotice left in TokensPanel");
  check(!/useStockBuy|stockBuyCopy|StockBuyChip/.test(panel),
    "the Trenches board mounts no buy engine and no Buy control");
  const boardToken = bodyAt(panel, "function stockBoardToken(");
  check(/key:\s*equityFavoriteKey\(r\.mint\)/.test(boardToken),
    "a stock row is keyed solana:<mint> (the Stocks Watchlist key, the ticket ★'s favoriteKey, aggregated)");
  const dockToken = bodyAt(panel, "function dockTokenFor(");
  check(/return\s+isEquityFixtureKey\(r\.key\)\s*\?\s*\{\s*\.\.\.token,\s*priceUsd:\s*null,\s*change24hPct:\s*null\s*\}\s*:\s*token\s*;/.test(dockToken),
    "dockTokenFor nulls a FIXTURE row's price and move (and only a fixture row's)");
  const rowTag = openTag(stocks, stocks.search(/<TokenRow\b/));
  check(/onOpen=\{\(\)\s*=>\s*onOpen\(dock\)\}/.test(rowTag) && /dock:\s*dockTokenFor\(/.test(stocks),
    "a Stocks row hands the docking station dockTokenFor()'s token — a SAMPLE price never reaches it");
  const ws = code("src/components/feed/creators/WorkspacePanel.tsx");
  check(/<StocksPanel\b[^>]*onOpen=\{onOpenToken\}/.test(ws),
    "WorkspacePanel hands Stocks the same opener as Memes (the docking station)");
  const chip = walk("src").filter((f) => /StockBuyChip/.test(fs.readFileSync(path.join(__dirname, "..", f), "utf8")));
  check(chip.length === 0, "no StockBuyChip anywhere in src", chip.join(", "));
}

console.log("\n§10 The stock buy lives inside the docking station, on the rail");
{
  const dock = code("src/components/dock/DockSemiExpanded.tsx");
  const derive = /const\s+stock\s*=\s*useMemo\(\s*\(\)\s*=>\s*stockTokenFor\([^)]*\)/.exec(dock);
  check(!!derive && !/ggregated/.test(derive[0]),
    "the dock detects a stock by the registry (stockTokenFor), never from isAggregated / aggregated");
  const mounts = [...dock.matchAll(/<TradePanel\b/g)];
  check(mounts.length === 1 && /\bstock=\{stock\}/.test(openTag(dock, mounts[0]?.index ?? -1)),
    "exactly one TradePanel in the dock, and it carries stock={stock}", `${mounts.length} mount(s)`);
  const bolt = bodyAt(dock, "const handleBolt = () =>");
  const stockAt = bolt.indexOf("if (stock)");
  check(stockAt >= 0 && bolt.indexOf("solUsd == null") > stockAt && bolt.indexOf("solanaTradeBlock(") > stockAt,
    "the bolt's stock branch runs before the SOL oracle gate and the solanaTradeBlock ladder (which stays)");
  const arm = bodyAt(dock, "const armStockBolt = useCallback(");
  const fire = bodyAt(dock, "const fireStockBolt = async");
  check(fire.length > 0 && !/fireBoltDiamonds\(|rememberMark\(/.test(fire) && /stockBuy\.buy\(/.test(fire),
    "a stock fill buys through the engine and awards no diamonds and no trade mark");
  check(arm.length > 0 && !/setBoltBusy\(/.test(arm),
    "pricing (tap 1) never wears the bolt's in-flight 'Buying … in progress' face");
  check(/\+\s*9_999n\)\s*\/\s*10_000n/.test(arm) && /expectTotalMicroUsd:/.test(fire),
    "the bolt's spoken total rounds UP to the cent, and its fire never signs above the confirmed total");
  for (const [name, body, call] of [["armStockBolt", arm, "stockBuy.preview("], ["fireStockBolt", fire, "stockBuy.buy("]] as const) {
    const d = body.search(/if\s*\(demo\)\s*\{\s*sayBolt\(stockDemoRefusal\(/);
    check(d >= 0 && d < body.indexOf(call), `${name} refuses sample data before it prices or buys`);
  }

  const tv = code("src/components/launchpad/tradeViewV2/TradeViewV2.tsx");
  const submit = bodyAt(tv, "async function handleSubmit()");
  check(/^\{\s*if\s*\(stock\)\s*\{\s*await\s+handleStockSubmit\(stock\);\s*return;\s*\}/.test(submit) &&
      submit.indexOf("handleStockSubmit") < submit.indexOf("if (isEvm)"),
    "TradePanel.handleSubmit's FIRST statement is the stock branch, ahead of the Robinhood and Solana paths");
  const stockSubmit = bodyAt(tv, "async function handleStockSubmit(");
  const previewAt = stockSubmit.indexOf("stockEngine.preview(");
  const buyAt = stockSubmit.indexOf("stockEngine.buy(");
  check(stockSubmit.length > 0 && !/openFundingSheet|trade\.(buy|sell)\(|evm\./.test(stockSubmit) && previewAt >= 0 && buyAt >= 0,
    "the ticket's stock path prices then buys on the rail, never the SOL funding sheet or the curve");
  const sellAt = stockSubmit.indexOf('side === "sell"');
  const demoAt = stockSubmit.search(/if\s*\(demo\)\s*\{\s*setError\(stockDemoRefusal\(/);
  check(sellAt >= 0 && sellAt < previewAt && demoAt >= 0 && demoAt < previewAt && demoAt < buyAt,
    "Sell and sample data are refused by name before anything is priced or bought");
  check(/expectTotalMicroUsd:/.test(stockSubmit.slice(buyAt)),
    "the ticket's real order never signs above the total it confirmed");
  check(/maxStockNotionalUsdFor\(stock\.chain,/.test(tv),
    "MAX sizes by the stock's chain (0.70% Solana; cross-chain bands for Base / Robinhood)");
  check(/if\s*\(isStock\)\s*return;/.test(tv),
    "the ATA position read (app cluster) never runs for a stock");
  check(/addEventListener\(STOCK_LEDGER_MOVED/.test(tv),
    "the ticket re-reads the USD balance whenever an order moved it (a bolt buy included)");
  const tvMounts = [...tv.matchAll(/<TradePanel\b/g)].map((m) => openTag(tv, m.index ?? 0));
  check(tvMounts.length > 0 && tvMounts.every((m) => !/\bstock=/.test(m)),
    "the V2 page's own TradePanel mount passes no stock (only the dock does)");

  const engine = code("src/lib/stocks/useStockBuy.ts");
  check(/\.\.\.\(dryRun\s*\?\s*\{\s*dryRun:\s*true\s*\}\s*:\s*\{\}\)/.test(bodyAt(engine, "function bodyFor(")) &&
      /bodyFor\([^)]*`sp-[^`]*`,\s*true\)/.test(engine) && /bodyFor\([^)]*key,\s*false\)/.test(engine),
    "preview() is a dry run and buy() the real order — never the other way round");
  const previewSrc = engine.slice(engine.indexOf("const preview = useCallback("), engine.indexOf("const buy = useCallback("));
  const bridgeAt = previewSrc.search(/provider\s*===\s*"DEBRIDGE_DLN"/);
  check(bridgeAt >= 0 && bridgeAt < previewSrc.indexOf("ok: true"),
    "no arm through a bridge that prepends its cost (the dry run cannot state that total)");
  const buyFn = engine.slice(engine.indexOf("const buy = useCallback("));
  const signAt = buyFn.indexOf("signAndSubmit(");
  check(buyFn.indexOf("quoted.replayed") >= 0 && buyFn.indexOf("quoted.replayed") < signAt &&
      buyFn.indexOf("DEBRIDGE_DLN") >= 0 && buyFn.indexOf("DEBRIDGE_DLN") < signAt &&
      buyFn.indexOf("expectTotalMicroUsd") >= 0 && buyFn.indexOf("expectTotalMicroUsd") < signAt,
    "a replayed, bridged or pricier real quote is refused BEFORE anything is signed");
  const signedAt = buyFn.indexOf("signing.signed");
  const notSentAt = buyFn.indexOf('"NOT_SENT"');
  const neverSigned = bodyAt(buyFn.slice(signedAt), "if (!txId) {");
  check(/signAndSubmit\(\s*\{[\s\S]*?\},\s*signing\s*\)/.test(buyFn) && signedAt >= 0 && signedAt < notSentAt &&
      /"UNCONFIRMED"/.test(buyFn.slice(signedAt, notSentAt)) &&
      neverSigned.indexOf("readStatus(intentId)") >= 0 && neverSigned.indexOf("readStatus(intentId)") < neverSigned.indexOf('"NOT_SENT"'),
    "after a null signature: signed bytes ⇒ 'couldn't confirm' (never 'not sent'); unsigned ⇒ ask the order first");
  const sas = code("src/lib/execution/useSignAndSubmit.ts");
  check((sas.match(/if\s*\(report\)\s*report\.signed\s*=\s*true;/g) ?? []).length === 2,
    "useSignAndSubmit marks a signature at both signing points (sponsored and user-pays)");
  check(/announceFill\(\)/.test(bodyAt(buyFn, 'if (final?.phase === "filled")')) &&
      /announceFill\(\)/.test(bodyAt(engine, "function watchLate(")),
    "a fill, in the window or late, tells every open portfolio to re-read");
  check(/function announceFill\(\)\s*\{[^}]*notifyPortfolioChanged\(\)/.test(engine),
    "announceFill notifies the portfolio");
  const deletes = engine.match(/IN_FLIGHT\.delete\(/g) ?? [];
  check(/IN_FLIGHT\.has\(/.test(engine) && /IN_FLIGHT\.add\(/.test(engine) && deletes.length === 1 &&
      /finally\s*\{\s*IN_FLIGHT\.delete\(/.test(engine),
    "one real order per stock at a time: released only in the order's finally");

  // Executed: the shared sentences and the MAX rules.
  check(maxStockNotionalUsd(50_350_000n, 70) === 50, "MAX: $50.35 available at 70 bps on top is a $50 order");
  check(maxStockNotionalUsd(0n, 70) === 0 && maxStockNotionalUsd(10n ** 15n, 70) === STOCK_MAX_ORDER_USD,
    "MAX is 0 on an empty balance and capped at the ticket's ceiling");
  check(maxStockNotionalUsdFor("solana", 100_000_000n) === 99.3 &&
      maxStockNotionalUsdFor("base", 100_000_000n) === 99.05 &&
      maxStockNotionalUsdFor("base", 20_000_000n) === 19.6 &&
      maxStockNotionalUsdFor("robinhood", 4_000_000n) === 3.9,
    "MAX per chain: $100 → $99.30 Solana / $99.05 Base; $20 → $19.60; $4 → $3.90 (cross-chain bands)");
  const p = (costBps: number) => ({ notionalMicroUsd: 100_000_000n, sigmaFeeMicroUsd: 700_000n, costBps });
  check(armSentence("BULL", 100, p(431)).startsWith("BULL is thinly traded") &&
      armSentence("NVDAX", 100, p(12)).startsWith("Tap again to spend $100.70 on NVDAX (incl. $0.70 fee)."),
    "the arm states the all-in figure, with the thin warning only above 300 bps");
  check(armSentence("NVDAX", 5, { notionalMicroUsd: 5_000_000n, sigmaFeeMicroUsd: 35_000n, costBps: 12 })
      .startsWith("Tap again to spend $5.04 on NVDAX (incl. $0.04 fee)."),
    "a half-cent total is rounded UP, never understated ($5.035 → $5.04)");
  check(ticketRefusal("NVDAX", "Not enough balance") === "NVDAX: Not enough balance. Nothing was charged." &&
      ticketRefusal("NVDAX", "NVDAX has no route. Nothing was charged.") === "NVDAX has no route. Nothing was charged." &&
      ticketRefusal("NVDAX", stockInFlightRefusal("NVDAX")) === stockInFlightRefusal("NVDAX"),
    "a pre-lock refusal names the stock and says 'Nothing was charged' exactly once");
  check([stockSellRefusal("NVDAX"), stockDemoRefusal("NVDAX")].every((s) => s.includes("NVDAX") && /Nothing was charged/.test(s)),
    "the sell and sample-data refusals name the stock");
}

/* ══════════════════════════════════════════════════════════════════════
   THE FEE LEG (src/lib/execution/feeLeg.ts) — founder 2026-12-11: "fee
   collected on-chain in the same transaction". Executed, offline: the pure
   builders, then the real assembly over RECORDED Relay bytes with recorded
   lookup tables and a stand-in for every chain read, then the settlement legs.
   ══════════════════════════════════════════════════════════════════════ */

const key = (n: number) => new PublicKey(Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + n) % 256));
/** A deterministic WALLET (on-curve, as a signer must be) — key() above may be off-curve. */
const wallet = (n: number) => Keypair.fromSeed(Uint8Array.from({ length: 32 }, () => n)).publicKey;
const USDC_PK = new PublicKey(USDC);
const throwsReason = (f: () => unknown): string | null => {
  try {
    f();
    return null;
  } catch (e) {
    return e instanceof FeeLegInputError ? e.reason : `other: ${e instanceof Error ? e.message : String(e)}`;
  }
};

/** A 165-byte SPL token account: mint · owner · amount · (no delegate) · state. */
function tokenAccount(mint: PublicKey, owner: PublicKey, amount: bigint, state = 1): Buffer {
  const b = Buffer.alloc(165);
  mint.toBuffer().copy(b, 0);
  owner.toBuffer().copy(b, 32);
  b.writeBigUInt64LE(amount, 64);
  b[108] = state;
  return b;
}

console.log("\n§11 The fee leg is one exact USDC TransferChecked, and only that");
{
  const payer = wallet(1);
  const treasury = wallet(2);
  const leg = buildSolanaFeeLeg({ payer, treasuryOwner: treasury, feeRaw: 35_000n });
  const ix = leg.instruction;
  const expectData = Buffer.alloc(10);
  expectData[0] = 12;
  expectData.writeBigUInt64LE(35_000n, 1);
  expectData[9] = 6;
  check(ix.programId.equals(TOKEN_PROGRAM_ID) && Buffer.from(ix.data).equals(expectData),
    "legacy SPL Token TransferChecked(35,000 raw, 6 decimals) — the mint and decimals ride along and are re-checked by the program");
  check(ix.keys.length === 4 &&
      ix.keys[0].pubkey.equals(getAssociatedTokenAddressSync(USDC_PK, payer)) && ix.keys[0].isWritable && !ix.keys[0].isSigner &&
      ix.keys[1].pubkey.equals(USDC_PK) && !ix.keys[1].isWritable &&
      ix.keys[2].pubkey.equals(getAssociatedTokenAddressSync(USDC_PK, treasury, true)) && ix.keys[2].isWritable && !ix.keys[2].isSigner &&
      ix.keys[3].pubkey.equals(payer) && ix.keys[3].isSigner && !ix.keys[3].isWritable,
    "accounts: payer's USDC ATA → USDC mint → treasury's USDC ATA, signed by the payer alone");
  check(leg.mint.toBase58() === USDC, "the mint is the ledger's MAINNET USDC (assets.ts), never solanaConfig's per-network default");
  const pda = PublicKey.findProgramAddressSync([Buffer.from("vault")], TOKEN_PROGRAM_ID)[0];
  check(buildSolanaFeeLeg({ payer, treasuryOwner: pda, feeRaw: 1n }).treasuryAta.equals(getAssociatedTokenAddressSync(USDC_PK, pda, true)),
    "an off-curve treasury (a PDA / multisig vault) is a valid owner");
  check(throwsReason(() => buildSolanaFeeLeg({ payer, treasuryOwner: treasury, feeRaw: 0n })) === "zero_fee" &&
      throwsReason(() => buildSolanaFeeLeg({ payer, treasuryOwner: payer, feeRaw: 1n })) === "payer_is_treasury" &&
      throwsReason(() => buildSolanaFeeLeg({ payer: pda, treasuryOwner: treasury, feeRaw: 1n })) === "payer_invalid",
    "no leg for a zero fee, a payer paying itself, or an off-curve payer (each books instead)");

  check(solanaFeeLegProblem(ix, leg) === null, "the validator accepts the leg as built");
  const tamper = (f: (k: TransactionInstruction) => TransactionInstruction) => solanaFeeLegProblem(f(ix), leg) !== null;
  const withData = (d: Buffer) => new TransactionInstruction({ programId: ix.programId, keys: ix.keys, data: d });
  const withKey = (i: number, k: Partial<TransactionInstruction["keys"][number]>) =>
    new TransactionInstruction({ programId: ix.programId, keys: ix.keys.map((x, j) => (j === i ? { ...x, ...k } : x)), data: ix.data });
  const plusOne = Buffer.from(ix.data); plusOne.writeBigUInt64LE(35_001n, 1);
  const nineDp = Buffer.from(ix.data); nineDp[9] = 9;
  const transfer = Buffer.from(ix.data); transfer[0] = 3;
  check(
    tamper(() => withData(plusOne)) && tamper(() => withData(nineDp)) && tamper(() => withData(transfer)) &&
      tamper(() => withData(Buffer.concat([ix.data, Buffer.from([0])]))) &&
      tamper(() => withKey(2, { pubkey: key(9) })) && tamper(() => withKey(0, { pubkey: key(9) })) &&
      tamper(() => withKey(1, { pubkey: key(9) })) && tamper(() => withKey(3, { pubkey: key(9) })) &&
      tamper(() => withKey(3, { isSigner: false })) && tamper(() => withKey(2, { isWritable: false })) &&
      tamper(() => new TransactionInstruction({ programId: TOKEN_2022_PROGRAM_ID, keys: ix.keys, data: ix.data })) &&
      tamper(() => new TransactionInstruction({ programId: ix.programId, keys: [...ix.keys, { pubkey: key(9), isSigner: false, isWritable: true }], data: ix.data })),
    "the validator refuses every tamper: amount, decimals, opcode, trailing byte, destination, source, mint, authority, signer, writability, program, extra account");

  const ok = { owner: TOKEN_PROGRAM_ID, data: tokenAccount(USDC_PK, treasury, 0n) };
  check(treasuryTokenAccountProblem(ok, leg) === null, "a live, initialized USDC account of the treasury is accepted");
  check(
    treasuryTokenAccountProblem(null, leg) === "treasury_account_missing" &&
      treasuryTokenAccountProblem({ ...ok, owner: TOKEN_2022_PROGRAM_ID }, leg) === "treasury_account_invalid" &&
      treasuryTokenAccountProblem({ ...ok, data: ok.data.subarray(0, 100) }, leg) === "treasury_account_invalid" &&
      treasuryTokenAccountProblem({ ...ok, data: tokenAccount(key(9), treasury, 0n) }, leg) === "treasury_account_invalid" &&
      treasuryTokenAccountProblem({ ...ok, data: tokenAccount(USDC_PK, key(9), 0n) }, leg) === "treasury_account_invalid" &&
      treasuryTokenAccountProblem({ ...ok, data: tokenAccount(USDC_PK, treasury, 0n, 0) }, leg) === "treasury_account_invalid" &&
      treasuryTokenAccountProblem({ ...ok, data: tokenAccount(USDC_PK, treasury, 0n, 2) }, leg) === "treasury_account_invalid",
    "the treasury account is refused when missing, Token-2022, short, another mint, another owner, uninitialized or frozen");

  const t = treasury.toBase58();
  const r1 = readSolanaFeeTreasury({});
  const r2 = readSolanaFeeTreasury({ RAIL_FEE_TREASURY_SOLANA: "   " });
  const r3 = readSolanaFeeTreasury({ RAIL_FEE_TREASURY_SOLANA: "not-a-key" });
  const r4 = readSolanaFeeTreasury({ RAIL_FEE_TREASURY_SOLANA: ` ${t}\n` });
  check(r1.status === "unset" && r2.status === "unset" && r3.status === "invalid" &&
      r4.status === "set" && r4.value.equals(treasury),
    "the Solana treasury variable: unset/blank → unset (book only, as before), junk → invalid (book, logged), a key (trimmed) → set");
  const e1 = readEvmFeeTreasury({ RAIL_FEE_TREASURY_EVM: "0x0000000000000000000000000000000000000000" });
  const e2 = readEvmFeeTreasury({ RAIL_FEE_TREASURY_EVM: "0x52908400098527886e0f7030069857d2e4169ee7" });
  const e3 = readEvmFeeTreasury({ RAIL_FEE_TREASURY_EVM: "0x52908400098527886E0F7030069857D2E4169EE8" });
  check(readEvmFeeTreasury({}).status === "unset" && e1.status === "invalid" &&
      e2.status === "set" && e2.value === "0x52908400098527886E0F7030069857D2E4169EE7" && e3.status === "invalid",
    "the EVM treasury variable: unset, the zero address refused, lowercase accepted and checksummed, a mixed-case typo (bad EIP-55 checksum) refused");

  check(forbiddenTreasuryReason(treasury, { SOLANA_TREASURY_ADDRESS: t }) === "SOLANA_TREASURY_ADDRESS" &&
      forbiddenTreasuryReason(treasury, { NEXT_PUBLIC_PLATFORM_TREASURY: ` ${t} ` }) === "NEXT_PUBLIC_PLATFORM_TREASURY" &&
      forbiddenTreasuryReason(treasury, { NEXT_PUBLIC_DIAMONDS_TREASURY: t }) === "NEXT_PUBLIC_DIAMONDS_TREASURY" &&
      forbiddenTreasuryReason(treasury, { SOLANA_TREASURY_ADDRESS: payer.toBase58() }) === null,
    "the fee treasury may not be the app-purchase, launchpad or diamonds treasury (a stock buy's leg could pass for a USDC purchase)");
  const now = new Date("2026-12-11T12:00:00Z");
  const later = new Date(now.getTime() + 60_000);
  check(feeLegWatcherHolder("123-abc") === "feeleg1:123-abc" &&
      watcherSettlesFeeLegs({ holder: "feeleg1:123-abc", expiresAt: later }, now) &&
      !watcherSettlesFeeLegs({ holder: "123-abc", expiresAt: later }, now) &&
      !watcherSettlesFeeLegs({ holder: "feeleg1:123-abc", expiresAt: now }, now) &&
      !watcherSettlesFeeLegs(null, now) && !watcherSettlesFeeLegs({ holder: "feeleg1x:1", expiresAt: later }, now),
    "a leg is embedded only while a watcher that settles legs (holder 'feeleg1:…') holds an unexpired lease — an older watcher, an expired lease or none books instead");

  const base = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  const evmTreasury = "0x52908400098527886e0f7030069857d2e4169ee7";
  const call = buildEvmFeeTransfer({ token: base, treasury: evmTreasury, amountRaw: 35_000n });
  check(call.value === 0n && call.to.toLowerCase() === base &&
      call.data === `0xa9059cbb${"0".repeat(24)}${evmTreasury.slice(2)}${(35_000).toString(16).padStart(64, "0")}`,
    "EVM: transfer(treasury, 35,000) on the token, no native value — selector a9059cbb, ABI-padded");
  const exp = { token: base, treasury: evmTreasury, amountRaw: 35_000n };
  check(evmFeeTransferProblem(call, exp) === null &&
      evmFeeTransferProblem({ ...call, data: `${call.data}00` }, exp) !== null &&
      evmFeeTransferProblem({ ...call, value: 1n }, exp) !== null &&
      evmFeeTransferProblem({ ...call, to: evmTreasury }, exp) !== null &&
      evmFeeTransferProblem({ ...call, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [evmTreasury, 35_000n] }) }, exp) !== null &&
      evmFeeTransferProblem(buildEvmFeeTransfer({ ...exp, amountRaw: 35_001n }), exp) !== null &&
      evmFeeTransferProblem(buildEvmFeeTransfer({ ...exp, treasury: base }), exp) !== null,
    "EVM validator refuses trailing bytes, native value, another token, approve(), another amount, another payee");

  const rec = embeddedFeeLegRecord(leg);
  const persisted = JSON.parse(JSON.stringify({ payload: "0x", feeLeg: rec }));
  const back = feeLegRecordOf(persisted);
  check(JSON.stringify(back) === JSON.stringify(rec) && rec.status === "embedded" && rec.raw === "35000",
    "the per-row record survives the row's JSON round trip");
  check(embeddedFeeMicroUsd(persisted, 35_000n) === 35_000n &&
      embeddedFeeMicroUsd(persisted, 35_001n) === null &&
      embeddedFeeMicroUsd(persisted, 0n) === null &&
      embeddedFeeMicroUsd({ feeLeg: bookedFeeLegRecord("payer_short_of_fee", 35_000n) }, 35_000n) === null &&
      embeddedFeeMicroUsd({ payload: "0x" }, 35_000n) === null &&
      embeddedFeeMicroUsd({ feeLeg: { ...rec, raw: "35e3" } }, 35_000n) === null &&
      feeLegRecordOf({ feeLeg: { ...rec, status: "collected" } }) === null &&
      feeLegRecordOf({ feeLeg: { ...rec, decimals: 6.5 } }) === null &&
      feeLegRecordOf({ feeLeg: { v: 1, status: "booked", reason: "because", raw: "1" } }) === null &&
      feeLegRecordOf({ feeLeg: bookedFeeLegRecord("watcher_not_ready", 35_000n) })?.status === "booked" &&
      feeLegRecordOf(null) === null,
    "a fee counts as collected ONLY for an embedded record whose amount equals the booked fee; booked, absent or malformed records collect nothing");

  const embedded = rec as Extract<FeeLegRecord, { status: "embedded" }>;
  const bal = (owner: string, mint: string, amount: string) => ({ owner, mint, uiTokenAmount: { amount } });
  check(treasuryGainFromMeta({
      preTokenBalances: [bal(t, USDC, "100"), bal(payer.toBase58(), USDC, "9000000"), bal(t, "OtherMint", "1")],
      postTokenBalances: [bal(t, USDC, "35100"), bal(payer.toBase58(), USDC, "3965000"), bal(t, "OtherMint", "999")],
    }, embedded) === 35_000n &&
      treasuryGainFromMeta({ preTokenBalances: null, postTokenBalances: [bal(t, USDC, "x1")] }, embedded) === 0n,
    "the landed-meta reading counts only the treasury's USDC (another owner, another mint, junk amounts ignored)");
}

/** Everything a build reads from chain, answered from the recording plus a
 *  scenario: the user's USDC, the treasury account, and what the simulation
 *  says the bytes do. */
type Scenario = {
  userUsdc: bigint;
  treasuryAccount: "valid" | "missing" | "frozen";
  /** USDC the simulation shows leaving the user's account. */
  spend: (legInBytes: boolean) => bigint;
  simErr?: (legInBytes: boolean) => unknown;
  /** Make a single-account read of the treasury's USDC account throw. */
  failSeparateTreasuryRead?: boolean;
};
function reads(fx: RelayQuoteFixture, treasury: PublicKey, sc: Scenario, sims: boolean[]): SolanaBuildReads {
  const user = new PublicKey(fx.request.user as string);
  const recipient = fx.request.recipient as string;
  const sameChain = fx.request.originChainId === fx.request.destinationChainId;
  // Same-chain only: a Base stock's address is 0x hex, not a Solana key.
  const buyMint = sameChain ? new PublicKey(fx.request.destinationCurrency as string) : null;
  const userUsdc = getAssociatedTokenAddressSync(USDC_PK, user);
  const treasuryAta = getAssociatedTokenAddressSync(USDC_PK, treasury, true);
  const dest = buyMint ? getAssociatedTokenAddressSync(buyMint, new PublicKey(recipient), true, TOKEN_2022_PROGRAM_ID) : null;
  const info = (k: PublicKey) => {
    if (k.equals(USDC_PK)) return { owner: TOKEN_PROGRAM_ID, data: Buffer.alloc(82), lamports: 1, executable: false, rentEpoch: 0 };
    if (buyMint && k.equals(buyMint)) return { owner: TOKEN_2022_PROGRAM_ID, data: Buffer.alloc(82), lamports: 1, executable: false, rentEpoch: 0 };
    if (k.equals(userUsdc)) return { owner: TOKEN_PROGRAM_ID, data: tokenAccount(USDC_PK, user, sc.userUsdc), lamports: 2_039_280, executable: false, rentEpoch: 0 };
    if (k.equals(user)) return { owner: new PublicKey("11111111111111111111111111111111"), data: Buffer.alloc(0), lamports: 50_000_000, executable: false, rentEpoch: 0 };
    if (k.equals(treasuryAta) && sc.treasuryAccount !== "missing") {
      return { owner: TOKEN_PROGRAM_ID, data: tokenAccount(USDC_PK, treasury, 7n, sc.treasuryAccount === "frozen" ? 2 : 1), lamports: 2_039_280, executable: false, rentEpoch: 0 };
    }
    return null;
  };
  const fake = {
    getAddressLookupTable: async (k: PublicKey) => ({
      context: { slot: 1 },
      value: new AddressLookupTableAccount({
        key: k,
        state: {
          deactivationSlot: BigInt("18446744073709551615"),
          lastExtendedSlot: 0,
          lastExtendedSlotStartIndex: 0,
          addresses: fx.lookupTables[k.toBase58()].map((a) => new PublicKey(a)),
        },
      }),
    }),
    getLatestBlockhash: async () => ({ blockhash: "GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi", lastValidBlockHeight: 1_000 }),
    getAccountInfo: async (k: PublicKey) => {
      if (sc.failSeparateTreasuryRead && k.equals(treasuryAta)) throw new Error("rpc: treasury read failed");
      return info(k);
    },
    getMultipleAccountsInfo: async (ks: PublicKey[]) => ks.map(info),
    simulateTransaction: async (tx: VersionedTransaction, cfg: { accounts: { addresses: string[] } }) => {
      const relayCount = fx.response.steps.find((s) => s.kind === "transaction")!.items![0].data!.instructions!.length;
      const legInBytes = tx.message.compiledInstructions.length === relayCount + 1;
      sims.push(legInBytes);
      const enc = (lamports: number, owner: PublicKey, data: Buffer) => ({
        lamports, owner: owner.toBase58(), data: [data.toString("base64"), "base64"], executable: false, rentEpoch: 0,
      });
      const accounts = cfg.accounts.addresses.map((a) => {
        const k = new PublicKey(a);
        if (k.equals(userUsdc)) return enc(2_039_280, TOKEN_PROGRAM_ID, tokenAccount(USDC_PK, user, sc.userUsdc - sc.spend(legInBytes)));
        if (k.equals(user)) return enc(50_000_000 - 2_100_000, new PublicKey("11111111111111111111111111111111"), Buffer.alloc(0));
        if (dest && buyMint && k.equals(dest)) return enc(2_074_080, TOKEN_2022_PROGRAM_ID, tokenAccount(buyMint, new PublicKey(recipient), 3_949_499n));
        return null;
      });
      return { context: { slot: 1 }, value: { err: sc.simErr?.(legInBytes) ?? null, logs: [], accounts } };
    },
  };
  return fake as unknown as SolanaBuildReads;
}

function stepData(fx: RelayQuoteFixture) {
  return fx.response.steps.find((s) => s.kind === "transaction")!.items![0].data!;
}

/**
 * The recording as a FUNDED buyer receives it. The recording's wallet is
 * synthetic and never held USDC, so Relay prepends an Associated Token
 * `Create` (empty data) of the payer's own USDC account; a real buyer — who
 * holds the USDC being spent — already has it, and Relay sends no such
 * instruction. Dropping exactly that one instruction is the only edit; every
 * other byte is Relay's.
 */
function fundedShape(fx: RelayQuoteFixture): RelayQuoteFixture {
  const copy: RelayQuoteFixture = JSON.parse(JSON.stringify(fx));
  const data = stepData(copy);
  const payerUsdc = getAssociatedTokenAddressSync(USDC_PK, new PublicKey(fx.request.user as string)).toBase58();
  data.instructions = data.instructions!.filter(
    (ix) => !(ix.programId === "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL" && ix.data === "" && ix.keys[1]?.pubkey === payerUsdc)
  );
  return copy;
}

async function build(fx: RelayQuoteFixture, sc: Scenario, feeLeg: { treasury: PublicKey; feeRaw: bigint; reserveRaw?: bigint } | null) {
  const sims: boolean[] = [];
  const out = BigInt(fx.response.details!.currencyOut!.amount!);
  const quote: RouteQuote = {
    provider: "RELAY", estimatedOutRaw: out, netMicroUsd: 0n, feesMicroUsd: 0n, requiredInRaw: 5_000_000n,
    buyDecimals: 8, outUsdMicro: 0n, inUsdMicro: 0n, costBps: 0, estLatencyMs: 0, expiresAt: new Date(0), payload: null,
  };
  const intent: TradeIntent = {
    userId: "gate",
    sell: { chain: "solana", token: USDC, decimals: 6, amountRaw: 5_000_000n },
    buy: {
      chain: fx.request.destinationChainId === fx.request.originChainId ? "solana" : "base",
      token: fx.request.destinationCurrency as string,
      decimals: 8,
    },
    slippageBps: 100,
    sender: fx.request.user as string,
    recipient: fx.request.recipient as string,
  };
  const treasury = feeLeg?.treasury ?? wallet(2);
  try {
    const built = await assembleSolanaRelayBuild({
      intent, quote, data: stepData(fx), inRaw: 5_000_000n, minReceiveRaw: (out * 9_900n) / 10_000n,
      requestId: fx.response.requestId ?? null, connection: reads(fx, treasury, sc, sims),
      feeLeg: feeLeg ? { treasuryOwner: feeLeg.treasury, feeRaw: feeLeg.feeRaw, reserveRaw: feeLeg.reserveRaw } : null,
    });
    return { built, sims, error: null as unknown };
  } catch (error) {
    return { built: null, sims, error };
  }
}

function decompiled(payload: string, fx: RelayQuoteFixture) {
  const tx = VersionedTransaction.deserialize(Buffer.from(payload.slice(2), "hex"));
  const tables = Object.entries(fx.lookupTables).map(([k, addrs]) => new AddressLookupTableAccount({
    key: new PublicKey(k),
    state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: addrs.map((a) => new PublicKey(a)) },
  }));
  return { tx, ixs: TransactionMessage.decompile(tx.message, { addressLookupTableAccounts: tables }).instructions };
}

async function feeLegSections(): Promise<void> {
  const recorded = RELAY_SOLANA_NVDAX_5USD;
  const fx = fundedShape(recorded);
  const treasury = wallet(2);
  const FEE = 35_000n; // 70 bps of $5 — the nonplatform_solana tier, unchanged
  const ample: Scenario = { userUsdc: 9_000_000n, treasuryAccount: "valid", spend: (leg) => 5_000_000n + (leg ? FEE : 0n) };

  console.log("\n§12 A recorded Solana stock buy carries the leg — or books, never refuses (offline assembly)");
  {
    const relayIxs = stepData(fx).instructions!;
    check(stepData(recorded).instructions!.length === relayIxs.length + 1,
      "(fixture) the funded-buyer shape drops exactly the synthetic wallet's own USDC-account Create, nothing else");
    const plain = await build(fx, ample, null);
    const withLeg = await build(fx, ample, { treasury, feeRaw: FEE });
    check(!!plain.built && !("feeLeg" in plain.built) && decompiled(plain.built.payload, fx).ixs.length === relayIxs.length,
      `no leg asked: Relay's ${relayIxs.length} instructions exactly, and no feeLeg field (byte-for-byte the old build)`);
    const leg = buildSolanaFeeLeg({ payer: new PublicKey(fx.request.user as string), treasuryOwner: treasury, feeRaw: FEE });
    const got = withLeg.built ? decompiled(withLeg.built.payload, fx) : null;
    check(withLeg.built?.feeLeg?.status === "embedded" && withLeg.built.feeLeg.raw === "35000" &&
        withLeg.built.actualInRaw === 5_000_000n,
      "leg asked, treasury live, wallet covers both: embedded — and actualInRaw stays the route's 5,000,000 (the lock adds the fee on top)");
    check(!!got && got.ixs.length === relayIxs.length + 1 && solanaFeeLegProblem(got.ixs[got.ixs.length - 1], leg) === null,
      "the SIGNED bytes end in exactly the leg — read back from the compiled message, not from what was handed in");
    const plainIxs = plain.built ? decompiled(plain.built.payload, fx).ixs : [];
    check(!!got && plainIxs.length > 0 && plainIxs.every((p, i) =>
        p.programId.equals(got.ixs[i].programId) && Buffer.from(p.data).equals(Buffer.from(got.ixs[i].data)) &&
        p.keys.length === got.ixs[i].keys.length && p.keys.every((k, j) => k.pubkey.equals(got.ixs[i].keys[j].pubkey))),
      "Relay's instructions are untouched and in their own order; the leg only appends");
    const size = wireSize(new PublicKey(fx.request.user as string),
      [...relayIxs.map((ix) => new TransactionInstruction({ programId: new PublicKey(ix.programId), keys: ix.keys.map((k) => ({ ...k, pubkey: new PublicKey(k.pubkey) })), data: Buffer.from(ix.data, "hex") })), leg.instruction],
      decompiledTables(fx));
    check(size <= PACKET_DATA_SIZE_BYTES && withLeg.built !== null && Buffer.from(withLeg.built.payload.slice(2), "hex").length <= PACKET_DATA_SIZE_BYTES,
      `the recorded route plus the leg fits one packet (${size} of ${PACKET_DATA_SIZE_BYTES} bytes)`);

    const short = await build(fx, { ...ample, userUsdc: 5_000_000n }, { treasury, feeRaw: FEE });
    check(short.built?.feeLeg?.status === "booked" && (short.built.feeLeg as { reason: string }).reason === "payer_short_of_fee" &&
        short.built.payload === plain.built?.payload,
      "wallet covers the order but not the fee: BOOKED (payer_short_of_fee), and the bytes are exactly the no-leg bytes — never a refusal");
    const reserved = await build(fx, ample, { treasury, feeRaw: FEE, reserveRaw: 9_000_000n - 5_000_000n - FEE + 1n });
    const reservedOk = await build(fx, ample, { treasury, feeRaw: FEE, reserveRaw: 9_000_000n - 5_000_000n - FEE });
    check((reserved.built?.feeLeg as { reason?: string } | undefined)?.reason === "payer_short_of_fee" && reserved.built?.payload === plain.built?.payload &&
        reservedOk.built?.feeLeg?.status === "embedded",
      "the wallet must also cover the user's OTHER open orders (reserveRaw) before a leg rides — one raw unit short books, exactly enough embeds");
    const missing = await build(fx, { ...ample, treasuryAccount: "missing" }, { treasury, feeRaw: FEE });
    const frozen = await build(fx, { ...ample, treasuryAccount: "frozen" }, { treasury, feeRaw: FEE });
    check((missing.built?.feeLeg as { reason?: string } | undefined)?.reason === "treasury_account_missing" && missing.built?.payload === plain.built?.payload &&
        (frozen.built?.feeLeg as { reason?: string } | undefined)?.reason === "treasury_account_invalid" && frozen.built?.payload === plain.built?.payload,
      "treasury USDC account missing (the ops step not done) or frozen: BOOKED, no-leg bytes");
    const self = await build(fx, ample, { treasury: new PublicKey(fx.request.user as string), feeRaw: FEE });
    check((self.built?.feeLeg as { reason?: string } | undefined)?.reason === "payer_is_treasury" && self.built?.payload === plain.built?.payload,
      "the buyer IS the treasury: BOOKED");
    const legIndex = relayIxs.length;
    const legFails = await build(fx, { ...ample, simErr: (leg) => (leg ? { InstructionError: [legIndex, { Custom: 1 }] } : null) }, { treasury, feeRaw: FEE });
    check((legFails.built?.feeLeg as { reason?: string } | undefined)?.reason === "leg_failed_simulation" &&
        legFails.built?.payload === plain.built?.payload && JSON.stringify(legFails.sims) === "[true,false]",
      "the simulation fails INSIDE the leg: BOOKED, recompiled without it, and the no-leg bytes re-simulated and re-bounded");
    const locks = await build(fx, { ...ample, simErr: (leg) => (leg ? "TooManyAccountLocks" : null) }, { treasury, feeRaw: FEE });
    check((locks.built?.feeLeg as { reason?: string } | undefined)?.reason === "leg_failed_simulation" &&
        locks.built?.payload === plain.built?.payload,
      "a TRANSACTION-level failure the leg causes (its extra account past the lock limit: a bare string, not an InstructionError) books, never refuses");
    const relayFails = await build(fx, { ...ample, simErr: () => ({ InstructionError: [3, { Custom: 6001 }] }) }, { treasury, feeRaw: FEE });
    check(relayFails.error instanceof UnsafeRouteError && relayFails.built === null && JSON.stringify(relayFails.sims) === "[true,false]",
      "the simulation fails inside RELAY's instructions: still REFUSED — on the re-simulation of Relay's own bytes (the leg never masks a bad route)");
    const noSeparateRead = await build(fx, { ...ample, failSeparateTreasuryRead: true }, { treasury, feeRaw: FEE });
    check(noSeparateRead.built?.feeLeg?.status === "embedded",
      "the treasury account is read in the route's own batch, never by a request of its own (a read only the leg needs cannot turn a buy into a 503)");
    const overspend = await build(fx, { ...ample, spend: (leg) => 5_000_000n + (leg ? FEE : 0n) + 1n }, { treasury, feeRaw: FEE });
    check(overspend.error instanceof UnsafeRouteError, "with the leg, one raw unit above route + fee is REFUSED — the bound is exact");
    const plainOver = await build(fx, { ...ample, spend: () => 5_000_001n }, null);
    check(plainOver.error instanceof UnsafeRouteError, "without a leg the bound is still the route's 5,000,000 (unchanged)");
    const headroom = await build(fx, { ...ample, treasuryAccount: "missing", spend: () => 5_000_000n + FEE }, { treasury, feeRaw: FEE });
    check(headroom.error instanceof UnsafeRouteError,
      "a leg that was ASKED FOR but dropped buys Relay no headroom: route + fee out of no-leg bytes is REFUSED");
    // A route that only just fits on its own: the recording plus a second
    // memo (the allowlist admits memos), sized so the leg tips it past the
    // packet. The leg must book, and the route must still build.
    const padded: RelayQuoteFixture = JSON.parse(JSON.stringify(fx));
    stepData(padded).instructions!.push({ programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", keys: [], data: "61".repeat(540) });
    const paddedPlain = await build(padded, ample, null);
    const tooBig = await build(padded, ample, { treasury, feeRaw: FEE });
    const paddedSize = paddedPlain.built ? Buffer.from(paddedPlain.built.payload.slice(2), "hex").length : 0;
    check(paddedSize > PACKET_DATA_SIZE_BYTES - 49 && paddedSize <= PACKET_DATA_SIZE_BYTES &&
        (tooBig.built?.feeLeg as { reason?: string } | undefined)?.reason === "tx_too_large" &&
        tooBig.built?.payload === paddedPlain.built?.payload,
      `a route that fits alone (${paddedSize} bytes) but not with the leg: BOOKED (tx_too_large) before compiling, and the route still builds`);
  }

  console.log("\n§13 A recorded Solana → Base stock buy: never asked for a leg, and it would fit if it were");
  {
    const base = fundedShape(RELAY_SOLANA_TO_BASE_NVDAC_5USD);
    const ixs = stepData(base).instructions!;
    check(ixs.length === 1 && base.request.destinationChainId === 8453,
      "Relay's Solana deposit for a Base stock is ONE instruction (its depository program)");
    const plain = await build(base, ample, null);
    check(!!plain.built && !("feeLeg" in plain.built) && decompiled(plain.built.payload, base).ixs.length === 1,
      "assembled offline with no leg: exactly Relay's deposit, as before");
    const user = new PublicKey(base.request.user as string);
    const leg = buildSolanaFeeLeg({ payer: user, treasuryOwner: treasury, feeRaw: 52_500n });
    const toIx = (ix: (typeof ixs)[number]) => new TransactionInstruction({ programId: new PublicKey(ix.programId), keys: ix.keys.map((k) => ({ ...k, pubkey: new PublicKey(k.pubkey) })), data: Buffer.from(ix.data, "hex") });
    const before = wireSize(user, ixs.map(toIx), decompiledTables(base));
    const after = wireSize(user, [...ixs.map(toIx), leg.instruction], decompiledTables(base));
    check(after <= PACKET_DATA_SIZE_BYTES,
      `a paired leg would FIT the deposit (${before} → ${after} bytes) — whether Relay's solver still fills such a deposit is unproven, so it is not asked for`);
    const route = code("src/app/api/intents/quote/route.ts");
    check(/spotEquity && feeMicroUsd > 0n \? readSolanaFeeTreasury\(\)/.test(route),
      "the quote route asks for the leg ONLY for a Solana same-chain stock (spotEquity) — never a Base/Robinhood stock or a non-stock cross-chain buy");
  }

  console.log("\n§14 Settlement books a collected fee OUT of custody, and still books it");
  {
    const acct = { locked: "LOCKED", available: "AVAILABLE", external: "EXTERNAL", platformFee: "FEE" };
    const amounts = { reserved: 5_035_000n, spent: 5_000_000n, fee: 35_000n };
    const net = (legs: ReturnType<typeof releaseLegsFor>) => {
      const m = new Map<string, bigint>();
      let d = 0n, c = 0n;
      for (const l of legs) {
        m.set(l.accountId, (m.get(l.accountId) ?? 0n) + (l.direction === "DEBIT" ? l.amountMicroUsd : -l.amountMicroUsd));
        if (l.direction === "DEBIT") d += l.amountMicroUsd; else c += l.amountMicroUsd;
      }
      return { m, balanced: d === c };
    };
    const old = releaseLegsFor("INTENT_SETTLE", { ...amounts, feeCollected: false }, acct);
    check(JSON.stringify(old.map((l) => [l.accountId, l.direction, String(l.amountMicroUsd)])) ===
        JSON.stringify([["LOCKED", "CREDIT", "5035000"], ["EXTERNAL", "DEBIT", "5000000"], ["FEE", "DEBIT", "35000"]]),
      "booked only (no leg, or it fell back): exactly the legs settlement always posted");
    const got = releaseLegsFor("INTENT_SETTLE", { ...amounts, feeCollected: true }, acct);
    const n = net(got);
    check(n.balanced && n.m.get("EXTERNAL") === 5_035_000n && n.m.get("FEE") === 0n && n.m.get("LOCKED") === -5_035_000n &&
        got.some((l) => l.accountId === "FEE" && l.direction === "DEBIT" && l.amountMicroUsd === 35_000n) &&
        got.some((l) => l.accountId === "FEE" && l.direction === "CREDIT" && l.amountMicroUsd === 35_000n),
      "collected: EXTERNAL_WORLD takes route + fee (reconcile sees no shortfall), the fee is BOOKED and COLLECTED as a netted PLATFORM_FEE pair, balanced");
    const strand = releaseLegsFor("INTENT_STRAND", { ...amounts, feeCollected: true }, acct);
    const fmt = (legs: ReturnType<typeof releaseLegsFor>) => JSON.stringify(legs.map((l) => [l.accountId, l.direction, String(l.amountMicroUsd)]));
    check(fmt(strand) === fmt(got), "a partial fill (STRAND) books a collected fee the same way — it landed in the same transaction");
    const refundOld = releaseLegsFor("INTENT_REFUND", { ...amounts, feeCollected: false }, acct);
    const refundCollected = net(releaseLegsFor("INTENT_REFUND", { ...amounts, feeCollected: true }, acct));
    check(refundOld.some((l) => l.accountId === "AVAILABLE" && l.amountMicroUsd === 35_000n) &&
        refundCollected.balanced && refundCollected.m.get("EXTERNAL") === 5_035_000n && !refundCollected.m.has("AVAILABLE"),
      "refund: an uncollected fee returns to the user as before; a collected one (unreachable today) follows the chain — it is in the treasury");
    const abandon = releaseLegsFor("INTENT_ABANDON", { ...amounts, feeCollected: true }, acct);
    check(JSON.stringify(abandon.map((l) => [l.accountId, l.direction, String(l.amountMicroUsd)])) ===
        JSON.stringify([["LOCKED", "CREDIT", "5035000"], ["AVAILABLE", "DEBIT", "5035000"]]),
      "abandon (never landed — the leg never moved): the whole reservation returns, fee included");
    check(JSON.stringify(releaseLegsFor("INTENT_SETTLE", { reserved: 5_000_000n, spent: 5_000_000n, fee: 0n, feeCollected: true }, acct)
        .map((l) => l.accountId)) === JSON.stringify(["LOCKED", "EXTERNAL"]),
      "a zero fee posts no fee legs at all");
    const settle = code("src/lib/execution/settlement.ts");
    const resolveAt = settle.indexOf("export async function resolveIntent");
    check(resolveAt > 0 &&
        /const feeCollected = args\.kind !== "INTENT_ABANDON" && embeddedFeeMicroUsd\(intent\.quote, fee\) !== null;/.test(settle) &&
        !/process\.env|readSolanaFeeTreasury|RAIL_FEE_TREASURY|feeCollected\?:/.test(settle),
      "resolveIntent decides 'collected' from the ROW's record alone — never the environment, never a measurement");
    const watcher = code("scripts/intent-watcher.ts");
    const alarmAt = watcher.indexOf("treasuryGainFromMeta(meta, feeRecord)");
    check(alarmAt > 0 && /if \(gained < BigInt\(feeRecord\.raw\)\)\s*\{\s*console\.error\(/.test(watcher) &&
        /const res = await settleIntent\(intent, OPEN_STATES\);/.test(watcher) &&
        !/readSolanaFeeTreasury|RAIL_FEE_TREASURY/.test(watcher) && /quote: Prisma\.JsonValue;/.test(watcher),
      "the watcher's landed-meta reading is an ALARM only (it never re-books a hash-bound, landed fee); its row type keeps `quote`");
    check(/const LEASE_NAME = INTENT_WATCHER_LEASE_NAME;/.test(watcher) && INTENT_WATCHER_LEASE_NAME === "sigma-intent-watcher" &&
        /const LEASE_HOLDER = feeLegWatcherHolder\(/.test(watcher) && !/LEASE_HOLDER\.slice\(/.test(watcher),
      "the watcher announces it settles fee legs in the lease it already renews (same lease name; holder tagged, logged in full)");
    const recon = code("src/lib/ledger/reconcile.ts");
    const fl = recon.slice(recon.indexOf("export async function checkFeeLegBooking"), recon.indexOf("export async function solvencyBlock"));
    check(fl.length > 0 && /i\.quote -> 'feeLeg' ->> 'status' = 'embedded'/.test(fl) && /e\.direction = 'CREDIT'/.test(fl) &&
        /a\.kind = 'PLATFORM_FEE'/.test(fl) && !/"CRITICAL"/.test(fl) && /await checkFeeLegBooking\(db\),/.test(recon),
      "reconcile NAMES a leg-carrying buy settled without its collection (an older watcher) — as a WARN, never a withdrawal halt");
  }

  console.log("\n§15 The report shows collected fees, and the quote route records what the bytes do");
  {
    const accounts = code("src/lib/ledger/accounts.ts");
    const fn = accounts.slice(accounts.indexOf("export async function platformFeeCollectedTotal"));
    check(/direction: "CREDIT"/.test(fn) && /kind: "PLATFORM_FEE"/.test(fn) && /status: "POSTED"/.test(fn) &&
        /\["INTENT_SETTLE", "INTENT_STRAND", "INTENT_REFUND"\]/.test(fn),
      "COLLECTED = the PLATFORM_FEE CREDIT legs of posted intent releases (ledger-derived, sweep-proof)");
    const report = code("src/lib/treasury/report.ts");
    check(/platformFeeCollectedTotal\(\)/.test(report) && /booked \+\s*collected \+/.test(report) &&
        /collectedMicroUsd: collected/.test(report),
      "the treasury report adds COLLECTED to the total, beside BOOKED");
    check(/collected: usd\(r\.collectedMicroUsd\)/.test(code("src/app/api/treasury/summary/route.ts")) &&
        /label="Collected"/.test(code("src/app/(app)/admin/_components/TreasuryPanel.tsx")),
      "the admin treasury card shows Collected next to Booked");
    const route = code("src/app/api/intents/quote/route.ts");
    check(/build\(\s*intent,\s*decision\.best,\s*feeLegAsk \? \{ feeLeg: feeLegAsk \} : undefined\s*\)/.test(route) &&
        /\.\.\.\(feeLegRecord \? \{ feeLeg: feeLegRecord \} : \{\}\)/.test(route) &&
        /const routeMicroUsd = rawToMicroUsd\(built\.actualInRaw, sellAsset\.decimals\);\s*const needMicroUsd = routeMicroUsd \+ feeOnChainMicroUsd;/.test(route),
      "the quote route passes the leg to build(), stores the build's record on the row, and checks custody for route + fee when the leg is embedded");
    check(/built\.feeLeg \?\? bookedFeeLegRecord\("provider_cannot_pair"/.test(route) &&
        /feeLegPreBooked\s*\?\s*bookedFeeLegRecord\(feeLegPreBooked, feeRawForLeg\)/.test(route) &&
        /feeLegPreBooked = "treasury_invalid";/.test(route),
      "a provider that ignored the request, a malformed variable, or a failed readiness check records BOOKED — never a silent 'collected'");
    const readiness = route.slice(route.indexOf("async function feeLegReadiness("), route.indexOf("export async function POST"));
    check(/forbiddenTreasuryReason\(treasury\)/.test(readiness) &&
        /prisma\.wallet\.findFirst\(\{ where: \{ address \}/.test(readiness) &&
        /prisma\.watcherLease\.findUnique\(\{\s*where: \{ name: INTENT_WATCHER_LEASE_NAME \}/.test(readiness) &&
        /reason: "fee_checks_unavailable"/.test(readiness) &&
        /if \(!watcherSettlesFeeLegs\(feeLegLeaseCache\.lease, new Date\(now\)\)\) \{\s*return \{ ok: false, reason: "watcher_not_ready" \};/.test(readiness) &&
        /treasuryTokenAccountProblem\(info, \{ mint: feeLegMint\(\)\.mint, treasuryOwner: treasury \}\)/.test(readiness) &&
        /if \(account\.problem\) return \{ ok: false, reason: account\.problem \};/.test(readiness) &&
        /if \(linked\.linked\) \{[\s\S]{0,400}?return \{ ok: false, reason: "treasury_forbidden" \};/.test(readiness) &&
        /if \(collides\) \{[\s\S]{0,400}?return \{ ok: false, reason: "treasury_forbidden" \};/.test(readiness) &&
        /const ready = await feeLegReadiness\(feeTreasury\.value\);/.test(route),
      "before asking for a leg: not another treasury, not any linked wallet, a leg-settling watcher on an UNEXPIRED lease (re-tested per request), a live treasury account — and an unanswerable check books");
    check(/state: \{ in: \["SIGNING", "SOURCE_SUBMITTED"\] \}/.test(route) &&
        /feeLegAsk = \{ feeRaw: feeRawForLeg, treasuryOwner: feeTreasury\.value, reserveRaw \};/.test(route),
      "the leg request carries what the user's other open orders can still spend (reserveRaw)");
    check(/feeOnChainMicroUsd > 0n && custodyMicroUsd < needMicroUsd && custodyMicroUsd >= routeMicroUsd/.test(route) &&
        /failureCode: "CUSTODY_MOVED_RETRY"/.test(route) && /error: "QUOTE_STALE_RETRY"/.test(route),
      "a balance that moved between build and the custody re-read (route covered, fee not) is an honest 'try again', never 'the money is on another chain'");
  }
}

function decompiledTables(fx: RelayQuoteFixture) {
  return Object.entries(fx.lookupTables).map(([k, addrs]) => new AddressLookupTableAccount({
    key: new PublicKey(k),
    state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: addrs.map((a) => new PublicKey(a)) },
  }));
}

feeLegSections().then(
  () => {
    console.log(`\n${failures === 0 ? "PASS" : `FAIL — ${failures} check(s)`}`);
    process.exit(failures === 0 ? 0 : 1);
  },
  (e) => {
    console.log(`\nFAIL — the fee-leg sections threw: ${e instanceof Error ? e.stack : String(e)}`);
    process.exit(1);
  }
);
