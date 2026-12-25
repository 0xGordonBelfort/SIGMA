// The board's five-minute sync: every row it keeps is read again, whether or
// not that run's queries turned it up, and reading them never deletes one.
//
// 92 of 330 were (2026-12-25); the rest stood at the price of the day they
// were last found, for up to a week.
//
// The real sync runs over a feed and a database made up here: nothing leaves
// the machine, and no table is touched.
//
// Run: npx tsx src/lib/marketTokens/sync.check.ts

import { createRequire } from "node:module";

let passed = 0;
let failed = 0;
function check(what: string, ok: boolean, got?: unknown) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
}

const SOL = "So11111111111111111111111111111111111111112";
const DAY = 86_400_000;

interface Row {
  id: string;
  chain: string;
  tokenAddress: string;
  pairAddress: string;
  symbol: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  imageUrl: string | null;
  lastSyncedAt: Date;
  updatedAt: Date;
}
let table: Row[] = [];

interface Pool {
  base: string;
  pair: string;
  symbol: string;
  usd: number;
  liq: number;
  cap: number;
  vol: number;
  quote?: string;
  image?: string;
}
const pairOf = (p: Pool) => ({
  chainId: "solana",
  pairAddress: p.pair,
  baseToken: { address: p.base, symbol: p.symbol, name: p.symbol },
  quoteToken: { address: p.quote ?? SOL, symbol: "SOL" },
  priceUsd: String(p.usd),
  liquidity: { usd: p.liq },
  marketCap: p.cap,
  fdv: p.cap,
  volume: { h24: p.vol },
  info: p.image ? { imageUrl: p.image } : undefined,
});

/** What the queries turn up. */
let found: Pool[] = [];
/** What there is, asked for by name. */
let market: Pool[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const [, a, b, c, d, e] = url.pathname.split("/");
  if (url.host !== "api.dexscreener.com") return json({}, 503);
  if (a === "token-boosts") return json([]);
  if (c === "search") return json({ pairs: found.map(pairOf) });
  if (a === "tokens" && b === "v1") return json(market.filter((p) => c === "solana" && d.split(",").includes(p.base)).map(pairOf));
  if (c === "pairs") return json({ pairs: market.filter((p) => d === "solana" && e.split(",").includes(p.pair)).map(pairOf) });
  return json({}, 503);
}) as typeof fetch;

const load = createRequire(__filename);
const stand = (id: string, exports: unknown) => {
  const at = load.resolve(id);
  load.cache[at] = { id: at, filename: at, loaded: true, exports } as unknown as NodeJS.Module;
};
stand("server-only", {});
stand("./coingecko7d", { runSevenDayStep: async () => null });
stand("../prisma", {
  prisma: {
    marketToken: {
      upsert: async (q: { where: { chain_tokenAddress: { chain: string; tokenAddress: string } }; create: Partial<Row>; update: Partial<Row> }) => {
        const { chain, tokenAddress } = q.where.chain_tokenAddress;
        const held = table.find((r) => r.chain === chain && r.tokenAddress === tokenAddress);
        if (held) Object.assign(held, q.update, { updatedAt: new Date() });
        else table.push({ id: `new:${tokenAddress}`, ...q.create, updatedAt: new Date() } as Row);
        return { id: "x" };
      },
      update: async (q: { where: { id: string }; data: Partial<Row> }) => {
        Object.assign(table.find((r) => r.id === q.where.id)!, q.data, { updatedAt: new Date() });
        return { id: q.where.id };
      },
      findMany: async (q: { where?: { OR: ({ updatedAt: { lt: Date } } | { chain: string; tokenAddress: string })[] }; take?: number }) =>
        table
          .filter((r) =>
            !q.where ||
            q.where.OR.some((w) => ("updatedAt" in w ? r.updatedAt < w.updatedAt.lt : r.chain === w.chain && r.tokenAddress === w.tokenAddress))
          )
          .sort((x, y) => x.updatedAt.getTime() - y.updatedAt.getTime())
          .slice(0, q.take ?? Infinity),
      deleteMany: async (q: { where: { id?: { in: string[] }; lastSyncedAt?: { lt: Date } } }) => {
        const before = table.length;
        table = table.filter((r) => !(q.where.id?.in.includes(r.id) || (q.where.lastSyncedAt && r.lastSyncedAt < q.where.lastSyncedAt.lt)));
        return { count: before - table.length };
      },
    },
  },
});

async function main() {
  const { runMarketTokenSync } = load("./sync") as typeof import("./sync");
  const threeDaysAgo = new Date(Date.now() - 3 * DAY);
  const stored = (id: string, more: Partial<Row> = {}): Row => ({
    id,
    chain: "solana",
    tokenAddress: id,
    pairAddress: `${id}-pool`,
    symbol: id.toUpperCase(),
    priceUsd: 1,
    marketCapUsd: 1e6,
    fdvUsd: 1e6,
    liquidityUsd: 1e5,
    volume24hUsd: 5e4,
    imageUrl: "https://pictures/old.png",
    lastSyncedAt: threeDaysAgo,
    updatedAt: threeDaysAgo,
    ...more,
  });
  const pool = (base: string, more: Partial<Pool> = {}): Pool => ({
    base,
    pair: `${base}-pool`,
    symbol: base.toUpperCase(),
    usd: 2,
    liq: 1e5,
    cap: 2e6,
    vol: 6e4,
    ...more,
  });
  const row = (id: string) => table.find((r) => r.tokenAddress === id);

  // Enough of a batch that the rules and the prune run.
  found = Array.from({ length: 24 }, (_, i) => pool(`found${i}`));
  found.push(pool("odd", { usd: 659_429, liq: 15.4e6, cap: 2e9, quote: "SomebodysOwnToken" }));
  table = [
    stored("quiet"),
    stored("dormant"),
    stored("fallen"),
    stored("gone"),
    stored("stable", { symbol: "USDC" }),
    stored("lp", { symbol: "FOUND3" }),
  ];
  market = [
    pool("quiet", { usd: 0.25, cap: 250_000, image: "https://pictures/new.png" }),
    pool("dormant", { usd: 0.01, cap: 10_000, liq: 900, vol: 3 }),
    pool("fallen", { usd: 0.001, cap: 900, liq: 5_000 }),
    pool("odd", { usd: 659_429, liq: 15.4e6, cap: 2e9, quote: "SomebodysOwnToken" }),
    { ...pool("odd", { usd: 70, liq: 36_000, cap: 9e5 }), pair: "odd-real" },
  ];

  const now = new Date();
  const out = await runMarketTokenSync(now, { budgetMs: 700 });
  check("the queries' own tokens are written", out.upserted === 25 && row("found0")?.priceUsd === 2, out);
  check("a token they did not turn up is read again by name", row("quiet")?.priceUsd === 0.25 && row("quiet")?.marketCapUsd === 250_000, row("quiet"));
  check("with its new picture", row("quiet")?.imageUrl === "https://pictures/new.png");
  check("and one that has none now keeps the one it had", row("dormant")?.imageUrl === "https://pictures/old.png");
  check("the day a query last found it is left alone", row("quiet")?.lastSyncedAt.getTime() === threeDaysAgo.getTime());
  check("a token found only in a pool that prices nothing is read again too", row("odd")?.priceUsd === 70 && row("odd")?.pairAddress === "odd-real", row("odd"));
  check("one the vendor no longer knows keeps its last figures", row("gone")?.priceUsd === 1, row("gone"));
  check("the count is of those that changed", out.refreshed === 4, out.refreshed);
  check("a stablecoin still leaves the board", row("stable") === undefined);
  check("so does the smaller contract under a ticker", row("lp") === undefined, table.filter((r) => r.symbol === "FOUND3"));

  // The next run judges what the last one wrote.
  const again = await runMarketTokenSync(new Date(), { budgetMs: 700 });
  check("gone quiet, or fallen below its own pool: it stays, and by its figures", row("dormant")?.volume24hUsd === 3 && row("fallen")?.marketCapUsd === 900, { again, ids: table.map((r) => r.id) });
  found = [...found.slice(0, 24), pool("fallen", { usd: 0.001, cap: 900, liq: 5_000 }), pool("found-lp", { liq: 3e8, cap: 3e8 })];
  await runMarketTokenSync(new Date(), { budgetMs: 700 });
  check("a pool token the queries turn up never gets on", row("found-lp") === undefined);

  // An outage writes nothing at all.
  const was = JSON.stringify(table);
  found = [];
  const down = await runMarketTokenSync(new Date(), { budgetMs: 700 });
  check("nothing found is an outage: no row is touched", down.degraded && down.refreshed === 0 && JSON.stringify(table) === was, down);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
void main();
