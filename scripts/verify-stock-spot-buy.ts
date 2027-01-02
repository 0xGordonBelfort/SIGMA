#!/usr/bin/env node
// The tokenized-stock spot buy, asserted (2026-11-24).
//
// ── WHY A GATE ──
// Every invariant below fails SILENTLY if a later edit drifts:
//   • a Sigma-launched token reaching the rail is routed around its own pool
//     and split (CLAUDE.md: never routed around). Two kinds of Solana mint may
//     go there: a registry stock, and a coin the server has just looked up and
//     found neither a launch nor a pool of ours for;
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
import { conversionKey, isConversion, isNativeCoin } from "../src/lib/execution/conversion";
import { WSOL_MINT } from "../src/lib/execution/solana/venues";
import { EVM_NATIVE_TOKENS } from "../src/lib/wallets/chains";
import { dispatchFor } from "../src/lib/execution/router";
import { JupiterProvider } from "../src/lib/execution/jupiter";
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

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures += 1;
    if (detail) console.log(`        ${detail}`);
  }
};
const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

/** The app's files, checks apart, without their comments. Read once. */
const app: Array<[rel: string, code: string]> = [];
const filesWhere = (passes: (code: string) => boolean): string[] => {
  const walk = (dir: string) => {
    for (const f of fs.readdirSync(path.join(__dirname, "..", dir), { withFileTypes: true })) {
      const rel = `${dir}/${f.name}`;
      if (f.isDirectory()) walk(rel);
      else if (/\.tsx?$/.test(f.name) && !f.name.endsWith(".check.ts")) app.push([rel, stripComments(read(rel), rel)]);
    }
  };
  if (app.length === 0) walk("src");
  return app.filter(([, code]) => passes(code)).map(([rel]) => rel);
};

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

console.log("\n§2 Dispatch: only a registry stock, or a coin the server looked up, leaves the Sigma DEX path");
{
  const stockMint = allSpotEquities()[0].mint;
  const SOL = "So11111111111111111111111111111111111111112";
  const bought = intent("solana", stockMint);
  check(dispatchFor(bought).kind === "solana-spot-equity", "a registry stock dispatches solana-spot-equity");
  check(dispatchFor({ ...bought, sell: { ...bought.buy, amountRaw: 1n }, buy: bought.sell }).kind === "solana-spot-equity",
    "and so does the sale of one");
  check(dispatchFor(intent("solana", USDC)).kind === "solana-native", "USDC (registry stable, not equity) stays solana-native");
  check(dispatchFor(intent("solana", SOL)).kind === "solana-native",
    "an arbitrary / Sigma-launched Solana mint stays solana-native");
  check(dispatchFor({ ...intent("solana", SOL), outsideCoin: true }).kind === "solana-outside-coin",
    "the same mint, looked up by the server, dispatches solana-outside-coin");
  check(dispatchFor(intent("base", EVM_STOCK_TOKENS[0].address.toLowerCase())).kind === "cross-chain",
    "an EVM stock token is an ordinary cross-chain buy");

  // The flag is the whole difference between Sigma's own pool and somebody
  // else's, so it may only ever come from the lookup, and never from a client.
  const setters = filesWhere((code) => /\boutsideCoin\b\s*[:}=,]/.test(code));
  check(setters.join() === "src/app/api/intents/quote/route.ts,src/lib/execution/sale.ts,src/lib/max/agent/trade.ts", "only the three that price an order ever set TradeIntent.outsideCoin", setters.join(", "));
  const model = stripComments(read("src/lib/max/agent/trade.ts"), "src/lib/max/agent/trade.ts").replace(/\s+/g, " ");
  check(
    model.includes('[stock ? "outside" : marketOf(address, connection), readMints(connection, [address])]') &&
      model.includes('if (market === "sigma") return "') &&
      model.includes('if (market === "none" || !mint) return "') &&
      model.includes("...(spotEquityForMint(token) ? {} : { outsideCoin: true as const })"),
    "an AI model is offered no coin of Sigma's own: marketOf() is asked about every one that is not a registry stock");
  const route = stripComments(read("src/app/api/intents/quote/route.ts"), "src/app/api/intents/quote/route.ts");
  const assigned = route.match(/\boutsideCoin\s*=(?!=)[^;]*;/g) ?? [];
  const folded = route.replace(/\s+/g, " ");
  check(
    assigned.join(" ") === "outsideCoin = false; outsideCoin = true;" &&
      folded.includes("market = await marketOf(body.targetToken, mainnet);") &&
      folded.includes('if (market !== "outside") { const no = notOutside(market, "buy"); return NextResponse.json({ error: no.code, detail: no.detail }, { status: no.status }); } outsideCoin = true;'),
    "and only once marketOf(), asked about the very mint the order names, has said \"outside\"", assigned.join(" | "));
  const replayed = folded.indexOf("where: { idempotencyKey: scopedKey }");
  check(replayed > 0 && replayed < folded.indexOf("marketOf(body.targetToken"),
    "a second tap is answered before anything is asked about the coin: its dollars may be reserved already");
  check(!/outsideCoin/.test(route.slice(route.indexOf("z.object({"), route.indexOf("async function"))), "the request itself cannot carry it");

  const sale = stripComments(read("src/lib/execution/sale.ts"), "src/lib/execution/sale.ts");
  check(
    (sale.match(/\boutsideCoin\s*=(?!=)[^;]*;/g) ?? []).join(" ") === "outsideCoin = false; outsideCoin = true;" &&
      sale.replace(/\s+/g, " ").includes('const market = await marketOf(token, connection); if (market !== "outside") return refused(notOutside(market, "sell")); outsideCoin = true;') &&
      !/outsideCoin/.test(read("src/app/api/intents/sell/route.ts")),
    "a sale the same: looked up by its very mint, and nothing the client sends decides it");
}

console.log("\n§3 Same-chain support is Solana-only");
{
  const jupiter = new JupiterProvider();
  const relay = new RelayProvider();
  const dln = new DeBridgeProvider();
  check(jupiter.supports("solana", "solana"), "Jupiter serves solana -> solana");
  check(relay.supports("solana", "solana"), "Relay serves solana -> solana (a swap)");
  for (const c of ["base", "bsc", "robinhood", "ethereum", "hyperevm"] as const) {
    check(!relay.supports(c, c), `Relay refuses ${c} -> ${c}`);
    check(!jupiter.supports(c, c) && !jupiter.supports("solana", c) && !jupiter.supports(c, "solana"), `Jupiter has nothing to do with ${c}`);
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
  for (const rel of ["jupiter.ts", "jupiterPaid.ts", "solana/jupiterChecks.ts", "solana/mints.ts", "solana/spendBound.ts"].map((f) => `src/lib/execution/${f}`)) {
    check(!/["']A?Token[1-9A-HJ-NP-Za-km-z]{30,}["']/.test(read(rel)), `${path.basename(rel)} types no token program id either`);
  }
}

console.log("\n§5 A swap on Solana is priced as a non-platform swap, never from the bridge bands");
{
  const tier = resolveFeeTier({ isPlatformLaunch: false, chain: "solana" });
  check(tier.id === "nonplatform_solana", "resolveFeeTier(non-platform, solana) = nonplatform_solana", tier.id);
  const route = read("src/app/api/intents/quote/route.ts").replace(/\s+/g, " ");
  check(route.includes("const sameChain = spotEquity !== null || outsideCoin;"), "a stock and an outside coin are both swaps on one chain");
  check(route.includes('const swapTier = sameChain ? resolveFeeTier({ isPlatformLaunch: false, chain: "solana" }) : null;'),
    "the quote route prices both through resolveFeeTier(non-platform, solana)");
  check(route.includes("swapTier ? (order * BigInt(swapTier.totalBps)) / BigInt(BPS_DENOMINATOR) : computeCrossChainFeeMicroUsd(order, { referred });"),
    "their fee is the tier's bps of the order, and only a bridge pays the bands");
  check(route.includes("const notionalMicroUsd = body.amountIsTotal ? orderWithin(askedMicroUsd, feeOn) : askedMicroUsd; const feeMicroUsd = feeOn(notionalMicroUsd);"),
    "an amount that is the total leaves room for that same fee, by the same rule");
  const before = route.indexOf("costsMore(decision.best.requiredInRaw)");
  const built = route.indexOf("costsMore(built.actualInRaw)");
  check(route.includes("body.amountIsTotal && rawToMicroUsd(inRaw, sellAsset.decimals) + feeMicroUsd > askedMicroUsd ? blocked(") &&
    before > 0 && before < route.indexOf(".build(intent") && built > route.indexOf(".build(intent") && built < route.indexOf("crossChainIntent.create("),
    "and what the rail itself takes is held against that total, before it is built and after");
  check(FEE_TIERS.cross_chain.stage === "cross_chain", "the bridge schedule is still its own stage");
  const sale = read("src/lib/execution/sale.ts").replace(/\s+/g, " ");
  check(sale.includes('const tier = resolveFeeTier({ isPlatformLaunch: false, chain: "solana" });') &&
    sale.includes("const feeBps = conversion ? 0 : tier.totalBps;") &&
    sale.includes("const fee = (proceeds * BigInt(feeBps)) / BigInt(BPS_DENOMINATOR);"),
    "a sale pays that same tier, out of what it brings");

  // Founder 2026-12-29: a coin launched here takes "usd front end value and swapped
  // silently in the back end if needed". The swap before it and after it is free of
  // Sigma's fee, which is in the trade itself. Nothing else is.
  check(route.includes("body.conversion ? 0n : swapTier ?") && (route.match(/\? 0n\b/g) ?? []).length === 1,
    "the one order without a fee is the step before somebody's own trade");
  check(route.includes(".refine((b) => !b.conversion || isNativeCoin(b.targetChain, b.targetToken), {") &&
    sale.includes('const { wallet, token, conversion } = asked; if (conversion && !isNativeCoin("solana", token)) { return refuse(400,') &&
    sale.indexOf("if (conversion && !isNativeCoin(") < sale.indexOf("await alreadyQuoted(key)"),
    "and it goes into the coin the network is paid in, or out of it, and no other");
  const [zero, eee] = EVM_NATIVE_TOKENS;
  check(isNativeCoin("solana", WSOL_MINT) && isNativeCoin("robinhood", zero) && isNativeCoin("base", eee.toUpperCase().replace("0X", "0x")) &&
    !isNativeCoin("solana", zero) && !isNativeCoin("robinhood", WSOL_MINT) &&
    allSpotEquities().every((s) => !isNativeCoin("solana", s.mint)) && EVM_STOCK_TOKENS.every((t) => !isNativeCoin(t.chain, t.address)),
    "SOL on Solana, ETH where it is ETH, and never a stock or somebody's coin");
  const filed = (key: string, fee: bigint) => isConversion({ idempotencyKey: key, feeMicroUsd: fee });
  check(filed(`me:${conversionKey("a-tap")}`, 0n) && filed(`me:sell:${conversionKey("a-tap")}`, 0n) &&
    !filed(`me:${conversionKey("a-tap")}`, 14_000n) && !filed("me:a-tap", 0n) && !filed("me:my-convert:a-tap", 0n) &&
    read("src/lib/portfolio/orderFills.ts").replace(/\s+/g, " ").includes("if (!chain || isLedgerDollar(caip2, address) || isConversion(o)) return null;"),
    "no list calls it a trade, and nothing that paid a fee can pass for one");
  // It serves a trade that one wallet makes. Dollars turned into another wallet's
  // SOL would be spent again at every try, and never reach the trade.
  const refusedBefore = (src: string, refusal: string, asked: string) => src.indexOf(refusal) > 0 && src.indexOf(refusal) < src.indexOf(asked);
  check(refusedBefore(route, 'if (body.conversion && own(body.conversion) !== own(recipient.address)) { return NextResponse.json({ error: "OTHER_WALLET",', "await routeIntent(intent") &&
    refusedBefore(sale, 'if (conversion && conversion !== wallet.address) { return refuse(409, "OTHER_WALLET",', "await readHolding("),
    "it is made for the wallet that trades, or not at all");
  const askers = filesWhere((code) => /\bconversion\b\s*[:}]/.test(code));
  check(askers.join() === ["src/app/api/intents/quote/route.ts", "src/app/api/intents/sell/route.ts", "src/lib/execution/sale.ts",
    "src/lib/execution/solanaSteps.ts", "src/lib/execution/useDollarSale.ts", "src/lib/stocks/useStockBuy.ts"].join() &&
    (read("src/lib/execution/solanaSteps.ts").match(/\bconversion:/g) ?? []).length === 1 &&
    read("src/lib/execution/solanaSteps.ts").includes('const sol = { address: WSOL_MINT, symbol: "SOL", conversion: owner };'),
    "in the app one file asks for it, and always for that wallet's SOL", askers.join(", "));
}

console.log("\n§5a A rail's price is held against somebody else's before anything is built on it");
{
  // Founder 2026-12-29: "multiple ways to verify price before they transact".
  // What the check makes of a price is tested where it runs (check:money); this
  // is that nothing gets past it.
  const builders = filesWhere((code) => /providerFor\([^)]*\)\.build\(/.test(code.replace(/\s+/g, "")));
  const QUOTE = "src/app/api/intents/quote/route.ts";
  const SALE = "src/lib/execution/sale.ts";
  const MODEL = "src/lib/max/agent/trade.ts";
  check(builders.join() === `${QUOTE},${SALE},${MODEL}`, "a route is built in three places: a purchase, a sale, and either of them for an AI model's own wallet", builders.join(", "));
  for (const [what, rel, begins, refuses] of [
    ["a purchase", QUOTE, 'const checkPrice = priceCheck({ chain: body.targetChain, token: intent.buy.token, side: "buy" });', "if (!price.ok) { const r = blocked(price.no.code, price.no.detail, price.no.status); if (r) return r; } else if (price.roomBps !== null) { intent.slippageBps = Math.min(intent.slippageBps, price.roomBps); }"],
    ["a sale", SALE, 'const checkPrice = priceCheck({ chain: "solana", token, side: "sell" });', "if (!price.ok) return refused(price.no); if (price.roomBps !== null) intent.slippageBps = Math.min(intent.slippageBps, price.roomBps);"],
    ["a model's trade", MODEL, 'const checkPrice = priceCheck({ chain: "solana", token, side });', "if (!price.ok) return price.no.detail; if (price.roomBps !== null) intent.slippageBps = Math.min(intent.slippageBps, price.roomBps);"],
  ] as const) {
    const src = stripComments(read(rel), rel).replace(/\s+/g, " ");
    const at = [begins, "await routeIntent(intent", "const price = await checkPrice({", refuses, ".build(intent"].map((s) => src.indexOf(s));
    check(at.every((n, i) => n > 0 && (i === 0 || n > at[i - 1])), `${what}: asked beside the routing, answered before the build, and held to what is left`, at.join(" "));
  }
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
  const rowTag = openTag(stocks, stocks.search(/<TokenRow\b/));
  check(/onOpen=\{onOpen\}/.test(rowTag) && /list\.map\(stockBoardToken\)/.test(stocks) && !/useDemoMode/.test(stocks),
    "a Stocks row hands the docking station the token it draws, and none of them is a sample");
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
      /await watch\(intentId,[^;]*signing\.signature\)[\s\S]*"UNCONFIRMED"/.test(buyFn.slice(signedAt, notSentAt)) &&
      neverSigned.indexOf("readStatus(intentId)") >= 0 && neverSigned.indexOf("readStatus(intentId)") < neverSigned.indexOf('"NOT_SENT"'),
    "after a null signature: signed bytes ⇒ followed on chain by their own id (never 'not sent'); unsigned ⇒ ask the order first");
  const sas = code("src/lib/execution/useSignAndSubmit.ts");
  check((sas.match(/if\s*\(report\)\s*report\.signed\s*=\s*true;/g) ?? []).length === 2,
    "useSignAndSubmit marks a signature at both signing points (sponsored and user-pays)");
  check(/announceFill\(\)/.test(bodyAt(buyFn, 'if (final?.phase === "filled")')) &&
      /announceFill\(\)/.test(bodyAt(engine, "function watchLate(")),
    "a fill, in the window or late, tells every open portfolio to re-read");
  check(/function announceFill\(\)\s*\{[^}]*notifyPortfolioChanged\(\)/.test(code("src/lib/execution/orderWatch.ts")),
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
      maxStockNotionalUsdFor("base", 100_000_000n) === 99.5 &&
      maxStockNotionalUsdFor("base", 20_000_000n) === 19.9 &&
      maxStockNotionalUsdFor("robinhood", 4_000_000n) === 3.98,
    "MAX per chain: $100 → $99.30 Solana / $99.50 Base; $20 → $19.90; $4 → $3.98 (one flat 0.50% off Solana)");
  const p = (costBps: number) => ({ notionalMicroUsd: 100_000_000n, sigmaFeeMicroUsd: 700_000n, costBps });
  check(armSentence("BULL", 100, p(431)).startsWith("BULL is thinly traded") &&
      armSentence("NVDAX", 100, p(12)).startsWith("Tap again to spend $100.70 on NVDAX (incl. $0.70 fee)."),
    "the arm states the all-in figure, with the thin warning only above 300 bps");
  check(armSentence("NVDAX", 5, { notionalMicroUsd: 5_000_000n, sigmaFeeMicroUsd: 35_000n, costBps: 12 })
      .startsWith("Tap again to spend $5.04 on NVDAX (incl. $0.04 fee)."),
    "a half-cent total is rounded UP, never understated ($5.035 → $5.04)");
  check(ticketRefusal("NVDAX", "Not enough balance") === "NVDAX: Not enough balance. Nothing was charged." &&
      ticketRefusal("NVDAX", "NVDAX has no route. Nothing was charged.") === "NVDAX has no route. Nothing was charged." &&
      ticketRefusal("NVDAX", stockInFlightRefusal("NVDAX")) === stockInFlightRefusal("NVDAX") &&
      ticketRefusal("NVDAX", "The price is too high, so nothing was bought.") === "NVDAX: The price is too high, so nothing was bought.",
    "a pre-lock refusal names the stock and says 'Nothing was charged' exactly once, or that nothing was bought");
  check([stockSellRefusal("NVDAX"), stockDemoRefusal("NVDAX")].every((s) => s.includes("NVDAX") && /Nothing was charged/.test(s)),
    "the sell and sample-data refusals name the stock");
}

console.log("\n§11 Sigma's fee leaves with the trade (the running half is in routes, jupiter and orderBooks .check.ts)");
{
  const setting = /process\.env\.RAIL_FEE_TREASURY_SOLANA\b/;
  // A check, and what a check stands on (stage.ts), may set it.
  const readers = [...walk("src"), ...walk("scripts")].filter((f) => !/(\.check|[/.]stage)\.ts$/.test(f) && setting.test(code(f)));
  check(readers.join() === "src/lib/execution/tradeFee.ts",
    "the treasury's address is read in one place, by its own name, and by no watcher", readers.join(", "));
  const carried = code("src/lib/execution/feeLeg.ts");
  check(!/process\.env/.test(carried) && !/["']server-only["']/.test(carried),
    "feeLeg.ts reads no setting and loads under plain Node: both watchers take it");
  for (const w of ["scripts/intent-watcher.ts", "scripts/usdc-deposit-watcher.ts"]) {
    check(/const LEASE_HOLDER = watcherHolder\(/.test(code(w)), `${w} holds its lease under a name that says it books a carried fee`);
  }
  check(/await checkCarriedFees\(db\)/.test(bodyAt(code("src/lib/ledger/reconcile.ts"), "export async function runReconciliation(")),
    "the reconciliation names a fee that was carried and booked as if it was not");
}

console.log(`\n${failures === 0 ? "PASS" : `FAIL — ${failures} check(s)`}`);
process.exit(failures === 0 ? 0 : 1);
