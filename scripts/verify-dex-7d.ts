// verify-dex-7d — the DEX board's 7-day change from CoinGecko (founder
// 2026-10-24: "Replace the 5m, 1h, 6h, 24h metric columns with 1h, 24h, 7d
// … get the 7d data from CoinGecko or Birdeye if DexScreener won't give it").
//
// Pins the guards the research workflow's verifiers required (wf_81ed7fcc-ac1):
//   §A  the mapping, EXECUTED: (platform, address) keys, EVM lowercased on
//       both sides, Solana exact, no symbol fallback, ambiguity refused,
//       unverified platforms unused, the asserted chain → platform map
//   §B  the verdict, EXECUTED: joined by id, only the 7d field, a price
//       mismatch refused, a missing id keeps the last reading, 24h expiry
//   §C  the wiring: a key is required in production; cadence and cooldowns;
//       the step never throws and never blanks; the read route's tiers; the
//       row reads change7dPct; the SQL is additive and idempotent
//
//   npm run verify:dex-7d

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripComments } from "./lib/strip-comments.mjs";
import {
  PLATFORMS,
  PRICE_SANITY,
  SEVEN_DAY_EVERY_MS,
  LIST_COOLDOWN_MS,
  MAP_TTL_MS,
  SEVEN_DAY_MAX_AGE_MS,
  MAX_ABS_7D_PCT,
  buildContractIndex,
  cgConfig,
  coinIdFor,
  normalizeAddress,
  servable7d,
  verdictFor,
  verifiedPlatforms,
} from "../src/lib/marketTokens/coingecko7d";

const ROOT = join(__dirname, "..");
let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passes += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures += 1;
    console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ""}`);
  }
}
function section(title: string) {
  console.log(`\n${title}`);
}
const read = (rel: string) => stripComments(readFileSync(join(ROOT, rel), "utf8"), rel);

// ─────────────────────────────────────────────────────────────────────────
section("§A  The mapping (executed)");
{
  check(
    "the asserted chain → platform map: solana, ethereum (1), base (8453), bsc → binance-smart-chain (56), hyperevm (999), robinhood (4663)",
    PLATFORMS.solana.platform === "solana" && PLATFORMS.ethereum.chainIdentifier === 1 && PLATFORMS.base.chainIdentifier === 8453 &&
      PLATFORMS.bsc.platform === "binance-smart-chain" && PLATFORMS.bsc.chainIdentifier === 56 &&
      PLATFORMS.hyperevm.platform === "hyperevm" && PLATFORMS.hyperevm.chainIdentifier === 999 &&
      PLATFORMS.robinhood.chainIdentifier === 4663
  );
  const plats = verifiedPlatforms([
    { id: "solana", chain_identifier: null },
    { id: "ethereum", chain_identifier: 1 },
    { id: "base", chain_identifier: 8453 },
    { id: "binance-smart-chain", chain_identifier: 56 },
    { id: "hyperevm", chain_identifier: 12345 }, // wrong id → not used
  ]);
  check("a platform is used only when /asset_platforms confirms its chain id (a mismatch or a missing one is dropped)", plats.has("base") && plats.has("binance-smart-chain") && !plats.has("hyperevm") && !plats.has("robinhood"));
  const coins: Array<{ id: string; platforms: Record<string, string | null> }> = [
    { id: "pepe", platforms: { ethereum: "0x6982508145454Ce325dDbE47a25d4ec3d2311933", base: null } },
    { id: "bonk", platforms: { solana: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" } },
    { id: "resolv-usr", platforms: { base: "0x35E5dB674D8e93a03d814FA0ADa70731efe8a4b9" } },
    { id: "resolv-rlp", platforms: { "binance-smart-chain": "0x35E5dB674D8e93a03d814FA0ADa70731efe8a4b9" } },
    { id: "dup-a", platforms: { base: "0xAAAA000000000000000000000000000000000001" } },
    { id: "dup-b", platforms: { base: "0xaaaa000000000000000000000000000000000001" } },
    { id: "hyper-coin", platforms: { hyperevm: "0xbbbb000000000000000000000000000000000002" } },
  ];
  const idx = buildContractIndex(coins, plats);
  check("EVM: trimmed + lowercased on BOTH sides", coinIdFor(idx, "ethereum", " 0x6982508145454ce325ddbe47a25d4ec3d2311933 ") === "pepe" && normalizeAddress("base", " 0xABC ") === "0xabc");
  check("Solana: exact, case-sensitive (base58) — a lowercased mint does not match", coinIdFor(idx, "solana", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263") === "bonk" && coinIdFor(idx, "solana", "dezxaz8z7pnrnrjjz3wxborgixca6xjnb7yab1ppb263") === null);
  check("keyed on (platform, address): the same EVM address is different coins on different chains", coinIdFor(idx, "base", "0x35e5db674d8e93a03d814fa0ada70731efe8a4b9") === "resolv-usr" && coinIdFor(idx, "bsc", "0x35e5db674d8e93a03d814fa0ada70731efe8a4b9") === "resolv-rlp");
  check("an address claimed by two ids maps to NOTHING (never ids[0])", coinIdFor(idx, "base", "0xaaaa000000000000000000000000000000000001") === null);
  check("an unverified platform maps nothing; an unknown chain maps nothing", coinIdFor(idx, "hyperevm", "0xbbbb000000000000000000000000000000000002") === null && coinIdFor(idx, "tron", "x") === null);
  const lib = read("src/lib/marketTokens/coingecko7d.ts");
  check("no symbol or name fallback anywhere in the mapping", !/\.symbol|\.name\b|symbol ===|name ===/.test(lib.slice(lib.indexOf("export function buildContractIndex"), lib.indexOf("export type SevenDayVerdict"))));
}

// ─────────────────────────────────────────────────────────────────────────
section("§B  The verdict (executed)");
{
  const byId = new Map([
    ["pepe", { current_price: 0.00001, price_change_percentage_7d_in_currency: 12.345678 }],
    ["young", { current_price: 1, price_change_percentage_7d_in_currency: null }],
    ["wrong", { current_price: 50, price_change_percentage_7d_in_currency: 3 }],
  ]);
  const v1 = verdictFor(byId, "pepe", 0.0000101);
  check("joined by id, only the 7d field, 4 decimals", v1.kind === "value" && v1.pct === 12.3457, JSON.stringify(v1));
  const v2 = verdictFor(byId, "young", 1.01);
  check("a coin under 7 days old reads null (an em dash), never 0", v2.kind === "value" && v2.pct === null);
  const v3 = verdictFor(byId, "wrong", 1);
  check(`a CoinGecko price outside ±${Math.round(PRICE_SANITY * 100)}% of the board's REFUSES the reading (a wrong-token guard)`, v3.kind === "refuse");
  const v4 = verdictFor(byId, "missing", 1);
  check("an id missing from the response KEEPS the last reading (never blanks it)", v4.kind === "keep");
  const now = Date.parse("2026-10-24T12:00:00Z");
  const v5 = verdictFor(new Map([["huge", { current_price: 1, price_change_percentage_7d_in_currency: 2_000_000 }]]), "huge", 1);
  check(`a 7d figure at or beyond ±${MAX_ABS_7D_PCT.toLocaleString()}% is REFUSED, never written (the column is Decimal(10,4))`, v5.kind === "refuse" && (v5 as { reason: string }).reason === "OUT_OF_RANGE");
  check("a reading is served within 24h of OUR fetch and expires after (ToS §6.1)", servable7d(5, new Date(now - 60_000), now) === 5 && servable7d(5, new Date(now - SEVEN_DAY_MAX_AGE_MS - 1), now) === null && servable7d(null, new Date(now), now) === null);
}

// ─────────────────────────────────────────────────────────────────────────
section("§C  The wiring");
{
  check("production WITHOUT a key → no config (the step skips; keyless is not for scheduled polling)", cgConfig({ NODE_ENV: "production" } as NodeJS.ProcessEnv) === null);
  const demo = cgConfig({ NODE_ENV: "production", COINGECKO_API_KEY: "k" } as NodeJS.ProcessEnv);
  const pro = cgConfig({ NODE_ENV: "production", COINGECKO_API_KEY: "k", COINGECKO_API_TIER: "pro" } as NodeJS.ProcessEnv);
  check("a Demo key → api.coingecko.com + x-cg-demo-api-key; TIER=pro → pro-api + x-cg-pro-api-key", !!demo && demo.base === "https://api.coingecko.com/api/v3" && demo.headers["x-cg-demo-api-key"] === "k" && !!pro && pro.base === "https://pro-api.coingecko.com/api/v3" && pro.headers["x-cg-pro-api-key"] === "k");
  check("keyless only off-production (local runs, scripts)", cgConfig({ NODE_ENV: "development" } as NodeJS.ProcessEnv)?.keyless === true);
  check("cadence: 7d ≤ every 20 min, the 4 MB list ≤ every 6h and only for unchecked/day-old mappings", SEVEN_DAY_EVERY_MS === 20 * 60_000 && LIST_COOLDOWN_MS === 6 * 3_600_000 && MAP_TTL_MS === 24 * 3_600_000);
  const lib = read("src/lib/marketTokens/coingecko7d.ts");
  check("the step never throws and keeps stored readings on any error (429 / timeout / 5xx)", /export async function runSevenDayStep[\s\S]*?\} catch \(err\) \{\s*out\.error =/.test(lib) && !/change7dPct: null, change7dAt: null[\s\S]{0,40}catch/.test(lib));
  check("a row that LOSES its mapping loses its reading with it; markets are joined by id, ≤250 ids a call, only price_change_percentage=7d asked", /\{ coingeckoId: null, coingeckoCheckedAt: now, change7dPct: null, change7dAt: null \}/.test(lib) && /for \(const m of page\) byId\.set\(m\.id, m\);/.test(lib) && /price_change_percentage=7d`/.test(lib) && /const MARKETS_BATCH = 250;/.test(lib));
  check("one failed write batch does not stop the others (counted in batchErrors)", /const runBatches = async/.test(lib) && /out\.batchErrors\+\+;/.test(lib) && !/for \(let i = 0; i < (writes|updates)\.length; i \+= 50\) await prisma\.\$transaction/.test(lib));
  check("a deadline: the step starts no CoinGecko call it cannot finish (list refresh needs two calls' reserve, each markets page one)", /deadlineAt = Number\.POSITIVE_INFINITY/.test(lib) && /timeLeft\(\) > 2 \* CALL_RESERVE_MS/.test(lib) && /if \(timeLeft\(\) < CALL_RESERVE_MS\) \{\s*out\.error = "DEADLINE";/.test(lib));
  const sync = read("src/lib/marketTokens/sync.ts");
  check("the sync hands the step what is left of the cron's 60s (started + 52s)", /const syncStartedAt = Date\.now\(\);/.test(sync) && /runSevenDayStep\(now, syncStartedAt \+ SEVEN_DAY_DEADLINE_MS\)/.test(sync) && /const SEVEN_DAY_DEADLINE_MS = 52_000;/.test(sync));
  check("the sync runs the step after its upserts and reports it", /out\.sevenDay = await runSevenDayStep\(now, syncStartedAt \+ SEVEN_DAY_DEADLINE_MS\);/.test(sync) && /sevenDay: SevenDayResult \| null;/.test(sync));
  check("the sync's upserts return only their id (they never touch the 7d columns, so a DB without them still syncs)", /update: d,\s*select: \{ id: true \},/.test(sync));
  const route = read("src/app/api/market-tokens/route.ts");
  check("the read falls back in FOUR tiers: everything → without 7d → without the windows but WITH 7d → legacy; only on a missing column", /select: MARKET_TOKEN_WINDOWS_SELECT/.test(route) && /select: MARKET_TOKEN_LEGACY_7D_SELECT/.test(route) && /select: MARKET_TOKEN_LEGACY_SELECT/.test(route) && /if \(!isMissingColumn\(err\)\) throw err;/.test(route) && /degraded: "SEVEN_DAY_COLUMNS_MISSING"/.test(route));
  const dex = read("src/components/launchpad/DexScreener.tsx");
  check("CoinGecko's attribution shows below the rows (outside the header grid) whenever a real row carries a 7d figure", /allRows\.slice\(0, realRowCount\)\.some\(\(r\) => r\.change7d !== null\)/.test(dex) && /Powered by CoinGecko/.test(dex) && /data-testid="dex-coingecko-attribution"/.test(dex) && /text-\[11px\]/.test(dex.slice(dex.indexOf("dex-coingecko-attribution") - 200, dex.indexOf("dex-coingecko-attribution"))));
  check("the read serves 7d only within 24h of the fetch", /change7dPct: servable7d\(/.test(route));
  const data = read("src/components/launchpad/dexScreenerData.ts");
  check("the row's 7d column reads it (null = em dash); 1h and 24h stay DexScreener's", /change7d: t\.change7dPct \?\? null,/.test(data) && /change1h: t\.change1hPct,/.test(data) && /change24h: orZero\(t\.change24hPct\),/.test(data));
  const sql = readFileSync(join(ROOT, "prisma/sql/2026-10-24-market-token-7d.sql"), "utf8");
  check("the SQL adds exactly the four nullable columns, IF NOT EXISTS, nothing destructive", (sql.match(/ADD COLUMN IF NOT EXISTS/g) ?? []).length === 4 && /"change7dPct"\s+DECIMAL\(10,4\)/.test(sql) && /"coingeckoCheckedAt" TIMESTAMP\(3\)/.test(sql) && !/\b(DROP|TRUNCATE|DELETE FROM|UPDATE )\b/.test(sql.replace(/--.*$/gm, "")));
  const schema = readFileSync(join(ROOT, "prisma/schema.prisma"), "utf8");
  const mt = schema.slice(schema.indexOf("model MarketToken {"), schema.indexOf("\n}", schema.indexOf("model MarketToken {")));
  check("schema declares the same four nullable columns", /change7dPct\s+Decimal\?\s+@db\.Decimal\(10, 4\)/.test(mt) && /change7dAt\s+DateTime\?/.test(mt) && /coingeckoId\s+String\?/.test(mt) && /coingeckoCheckedAt\s+DateTime\?/.test(mt));
  check("the key is documented by NAME only in .env.example", /^COINGECKO_API_KEY=$/m.test(readFileSync(join(ROOT, ".env.example"), "utf8")));
}

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) process.exit(1);
