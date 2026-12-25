// What a stock costs, per share, whatever its two price feeds and the chain's
// nodes answer.
//
// The real readers run against answers made up here: nothing leaves the
// machine.
//
// Run: npx tsx src/lib/stocks/stockPrices.check.ts

import { createRequire } from "node:module";
import { toFunctionSelector } from "viem";
import { companyCap, companyOf } from "./companies";
import { EVM_STOCK_TOKENS, allSpotEquities } from "./spotEquities";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

// A server module; the marker that says so is set aside to load it.
const load = createRequire(__filename);
const marker = load.resolve("server-only");
load.cache[marker] = { id: marker, filename: marker, loaded: true, exports: {} } as unknown as NodeJS.Module;
type Prices = typeof import("./stockPrices");
type Shares = typeof import("./stockShares");
/** The readers as a server that has just started has them: nothing kept. */
function fresh(): Prices & Shares {
  for (const m of ["./stockPrices", "./stockShares"]) delete load.cache[load.resolve(m)];
  return { ...(load("./stockShares") as Shares), ...(load("./stockPrices") as Prices) };
}

const mintOf = (symbol: string) => allSpotEquities().find((e) => e.symbol === symbol)!.mint;
const evmOf = (symbol: string) => EVM_STOCK_TOKENS.find((t) => t.symbol === symbol)!.address;
const SNDK = mintOf("SNDK");
const AMC = mintOf("AMC");
const DNUT = mintOf("DNUT");
const CRCL = evmOf("CRCL");
const SNDKc = evmOf("SNDKc");
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const JUNK = "0x00000000000000000000000000000000000000ff";

// ── The outside world, as each case sets it ──
interface PoolSays {
  base: string;
  quote: string;
  usd: number;
  liq: number;
  /** What the venue calls its market cap, which is not the company's. */
  cap?: number;
}
let dexScreener: PoolSays[] | "down" = [];
let coinGecko: PoolSays[] | "down" = [];
/** Multipliers on the mints, by address: [now, next, from]. Null: no node. */
let onMints: Record<string, [number, number, number]> | null = null;
let asked = { dexScreener: 0, coinGecko: 0, nodes: 0 };
let clock = Date.parse("2026-12-24T12:00:00Z");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const SELECTORS = ["uiMultiplier", "newUIMultiplier", "effectiveAt"].map((f) => toFunctionSelector(`function ${f}()`));

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith("https://api.dexscreener.com/")) {
    asked.dexScreener += 1;
    if (dexScreener === "down") return json({}, 503);
    return json(
      dexScreener.map((p) => ({
        baseToken: { address: p.base },
        quoteToken: { address: p.quote },
        pairAddress: `ds-${p.liq}`,
        pairCreatedAt: 1_780_000_000_000,
        priceUsd: String(p.usd),
        priceChange: { h24: 1.5 },
        liquidity: { usd: p.liq },
        marketCap: p.cap,
      }))
    );
  }
  if (url.startsWith("https://api.geckoterminal.com/") || url.startsWith("https://api.coingecko.com/")) {
    asked.coinGecko += 1;
    if (coinGecko === "down") return json({}, 429);
    const network = /networks\/([a-z]+)\//.exec(url)![1];
    return json({
      data: [],
      included: coinGecko.map((p) => ({
        type: "pool",
        attributes: {
          address: `cg-${p.liq}`,
          pool_created_at: "2026-07-01T00:00:00Z",
          base_token_price_usd: String(p.usd),
          reserve_in_usd: String(p.liq),
          price_change_percentage: { h24: "2.5" },
          market_cap_usd: p.cap == null ? null : String(p.cap),
        },
        relationships: { base_token: { data: { id: `${network}_${p.base}` } }, quote_token: { data: { id: `${network}_${p.quote}` } } },
      })),
    });
  }
  // A chain's node.
  asked.nodes += 1;
  if (!onMints) return json({}, 503);
  const scales = onMints;
  const body = JSON.parse(String(init?.body)) as { id: unknown; method: string; params: unknown[] } | { id: unknown; method: string; params: unknown[] }[];
  const answer = (r: { id: unknown; method: string; params: unknown[] }) => {
    if (r.method === "getMultipleAccounts") {
      return {
        jsonrpc: "2.0",
        id: r.id,
        result: {
          context: { slot: 1 },
          value: (r.params[0] as string[]).map((mint) => {
            const s = scales[mint] ?? [1, 1, 0];
            const state = { authority: null, multiplier: String(s[0]), newMultiplier: String(s[1]), newMultiplierEffectiveTimestamp: s[2] };
            return {
              executable: false,
              owner: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
              lamports: 1,
              rentEpoch: 0,
              data: { program: "spl-token-2022", space: 1, parsed: { type: "mint", info: { extensions: [{ extension: "scaledUiAmountConfig", state }] } } },
            };
          }),
        },
      };
    }
    const call = r.params[0] as { to: string; data: string };
    const s = scales[call.to.toLowerCase()] ?? [1, 1, 0];
    const at = SELECTORS.findIndex((x) => call.data.startsWith(x));
    const value = at === 2 ? BigInt(s[2]) : BigInt(Math.round(s[at] * 1e6)) * 10n ** 12n;
    return { jsonrpc: "2.0", id: r.id, result: `0x${value.toString(16).padStart(64, "0")}` };
  };
  return json(Array.isArray(body) ? body.map(answer) : answer(body));
}) as typeof fetch;
Date.now = () => clock;

function world(w: { ds?: PoolSays[] | "down"; cg?: PoolSays[] | "down"; mints?: typeof onMints }) {
  dexScreener = w.ds ?? [];
  coinGecko = w.cg ?? [];
  onMints = w.mints === undefined ? {} : w.mints;
  asked = { dexScreener: 0, coinGecko: 0, nodes: 0 };
  return fresh();
}

async function main() {
  const one = async (r: Prices, chain: "solana" | "base" | "robinhood", address: string, opts?: { maxAgeMs?: number }) =>
    (await r.stockMarks(chain, [address], opts)).get(r.stockMarkKey(chain, address)) ?? null;

  // ── Per share ──
  {
    const r = world({ ds: [{ base: SNDK, quote: USDC, usd: 692, liq: 5e5, cap: 4e6 }], mints: { [SNDK]: [8, 8, 0] } });
    const m = await one(r, "solana", SNDK);
    check("a raw token that is eight shares: the price is one share's", m?.priceUsd === 86.5 && m.sharesPerToken === 8, m);
    check("its market cap is the whole company's, at a share's price", m?.marketCapUsd === companyCap(companyOf("SNDK")!, 86.5) && m.marketCapUsd! > 9e10, m);
    check("the pool it came from goes with it, for the chart", m?.pool?.address === "ds-500000" && m.pool.createdAt === 1_780_000_000_000, m?.pool);
  }
  {
    const split = clock / 1000 + 3600;
    const r = world({ ds: [{ base: AMC, quote: USDC, usd: 40, liq: 5e5 }], mints: { [AMC]: [1, 4, split] } });
    const before = await one(r, "solana", AMC);
    clock += 2 * 3600_000;
    const after = await one(r, "solana", AMC);
    check("a split announced for later changes nothing until its hour", before?.priceUsd === 40, before);
    check("and then the price is for the new share", after?.priceUsd === 10, after);
  }
  {
    const split = clock / 1000 + 120;
    const r = world({ ds: [{ base: AMC, quote: USDC, usd: 40, liq: 5e5 }], mints: { [AMC]: [1, 4, split] } });
    await one(r, "solana", AMC);
    clock += 180_000;
    const after = await one(r, "solana", AMC);
    check("even inside the ten minutes a reading is kept", after?.priceUsd === 10 && asked.nodes === 1, { after, asked });
  }
  {
    const r = world({ ds: [{ base: SNDK, quote: USDC, usd: 692, liq: 5e5 }, { base: AMC, quote: USDC, usd: 4, liq: 5e5 }], mints: null });
    const marks = await r.stockMarks("solana", [SNDK, AMC]);
    const sndk = marks.get(r.stockMarkKey("solana", SNDK));
    check("no node answers: SanDisk's eight is known all the same", sndk?.priceUsd === 86.5, sndk);
    check("and a stock with no multiplier is itself", marks.get(r.stockMarkKey("solana", AMC))?.priceUsd === 4);
  }
  {
    const r = world({ ds: [{ base: SNDKc, quote: BASE_USDC, usd: 692, liq: 1e6 }], mints: { [SNDKc.toLowerCase()]: [8, 8, 0] } });
    check("Base's SanDisk the same", (await one(r, "base", SNDKc))?.priceUsd === 86.5);
    const s = world({ ds: [{ base: SNDKc, quote: BASE_USDC, usd: 692, liq: 1e6 }], mints: { [SNDKc.toLowerCase()]: [8, 16, 0] } });
    check("and its next multiplier, once its hour has come", (await one(s, "base", SNDKc))?.priceUsd === 43.25);
    const t = world({ mints: null });
    const per = await t.sharesPerToken("base");
    check("a token that is no registry stock stands for one", per(JUNK) === 1 && per(SNDKc.toUpperCase().replace("0X", "0x")) === 8);
  }

  // ── Robinhood ──
  {
    const r = world({ ds: [{ base: CRCL, quote: USDG, usd: 47.67, liq: 1.6e6, cap: 8.1e6 }] });
    const m = await one(r, "robinhood", CRCL);
    check("a Robinhood stock has a price, and its company's market cap", m?.priceUsd === 47.67 && m.marketCapUsd === companyCap(companyOf("CRCL")!, 47.67), m);
    check("asked for in any case of letters", (await one(r, "robinhood", CRCL.toLowerCase()))?.priceUsd === 47.67);
  }

  // ── The second feed ──
  {
    const r = world({
      ds: [{ base: DNUT, quote: USDC, usd: 2.96, liq: 843 }],
      cg: [{ base: DNUT, quote: USDC, usd: 2.92, liq: 52_000, cap: 9e5 }],
    });
    const m = await one(r, "solana", DNUT);
    check("the first feed names a nearly empty pool: the second's deep one is the price", m?.priceUsd === 2.92 && m.pool?.address === "cg-52000", m);
    check("and its market cap is the company's here too", m?.marketCapUsd === companyCap(companyOf("DNUT")!, 2.92), m);
    check("its 24h move is the pool's", m?.change24hPct === 2.5, m);
  }
  {
    const r = world({ ds: [{ base: AMC, quote: USDC, usd: 4, liq: 5e5 }], cg: [{ base: AMC, quote: USDC, usd: 9, liq: 9e9 }] });
    check("the first feed answered for all: the second is not asked", (await one(r, "solana", AMC))?.priceUsd === 4 && asked.coinGecko === 0, asked);
  }
  {
    const r = world({ ds: "down", cg: [{ base: AMC, quote: USDC, usd: 4.01, liq: 5e5 }] });
    check("the first feed is down: the second prices it", (await one(r, "solana", AMC))?.priceUsd === 4.01);
  }
  {
    const r = world({ ds: "down", cg: "down" });
    const none = await one(r, "solana", AMC);
    dexScreener = [{ base: AMC, quote: USDC, usd: 4, liq: 5e5 }];
    const back = await one(r, "solana", AMC);
    check("both down: no price, never a zero", none === null, none);
    check("and asked again at the next look, not a minute later", back?.priceUsd === 4, back);
  }
  {
    const r = world({ ds: [], cg: [] });
    await one(r, "solana", AMC);
    await one(r, "solana", AMC);
    check("both answered and neither has it: that is kept its minute", asked.dexScreener === 1 && asked.coinGecko === 1, asked);
  }
  {
    const env = process.env as Record<string, string | undefined>;
    const was = { mode: env.NODE_ENV, key: env.COINGECKO_API_KEY };
    env.NODE_ENV = "production";
    delete env.COINGECKO_API_KEY;
    const r = world({ ds: [], cg: [{ base: AMC, quote: USDC, usd: 4, liq: 5e5 }] });
    const none = await one(r, "solana", AMC);
    check("live, with no key, the second feed is not asked", none === null && asked.coinGecko === 0, asked);
    env.NODE_ENV = was.mode;
    if (was.key !== undefined) env.COINGECKO_API_KEY = was.key;
  }

  // ── Which pools count, on either feed ──
  {
    const r = world({
      ds: [{ base: CRCL, quote: JUNK, usd: 1, liq: 9e12 }],
      cg: [{ base: CRCL, quote: JUNK, usd: 1, liq: 9e12 }, { base: USDG, quote: CRCL, usd: 1, liq: 9e12 }, { base: CRCL, quote: USDG, usd: 47.5, liq: 2e6 }],
    });
    check("a pool against a token of somebody's own making never prices it, nor one quoted in the stock", (await one(r, "robinhood", CRCL))?.priceUsd === 47.5);
    const s = world({ ds: [{ base: CRCL, quote: USDG, usd: 47, liq: 999 }], cg: [{ base: CRCL, quote: USDG, usd: 47, liq: 999 }] });
    check("nor does a pool one trade could move", (await one(s, "robinhood", CRCL)) === null);
  }

  // ── How long an answer is good for ──
  {
    const r = world({ ds: [{ base: AMC, quote: USDC, usd: 4, liq: 5e5 }] });
    const first = await one(r, "solana", AMC);
    clock += 30_000;
    const kept = await one(r, "solana", AMC);
    check("kept its minute, with the time it was asked", asked.dexScreener === 1 && kept?.readAt === first?.readAt, asked);
    const young = await one(r, "solana", AMC, { maxAgeMs: 5_000 });
    check("someone about to act on it gets a new one", asked.dexScreener === 2 && young?.readAt === clock, asked);
  }

  // ── The whole registry in one go ──
  {
    const all = allSpotEquities().map((e) => e.mint);
    const r = world({ ds: all.map((base) => ({ base, quote: USDC, usd: 10, liq: 5e5 })) });
    const marks = await r.stockMarks("solana", all);
    check("the whole list is one read of the shares and one call a batch", marks.size === all.length && asked.nodes === 1 && asked.dexScreener === Math.ceil(all.length / 30), asked);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
