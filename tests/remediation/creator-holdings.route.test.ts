// Creator holdings route (M1): what one mint costs, and what is never kept.
//
// The route's own source is transpiled and run here with every import replaced
// by a stand-in and with its own clock, so nothing real is loaded: no database
// client, no RPC client, no network. An import this file has no stand-in for
// fails the test instead of loading the real module.
//
// The per-IP limit is a stand-in too, and it counts: what is checked is when the
// route asks it, with which key, and what a refused caller gets. The refusal
// itself is built by the app's own rateLimited(), run from its source.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as vm from "node:vm";
import * as ts from "typescript";

const ROUTE = "src/app/api/launchpad/[mint]/creator-holdings/route.ts";
const MINT_PARAM = "src/lib/launchpad/mintParam.ts";
const RATE_LIMIT = "src/lib/rateLimit.ts";

type RouteModule = {
  GET: (req: Request, ctx: { params: Promise<{ mint: string }> }) => Promise<Response>;
};
/** The fields of the route's JSON answers that the checks below read. */
type Body = {
  creator?: string | null;
  tokens?: { mint: string }[];
  error?: string;
  evmHoldingsUnsupported?: boolean;
  retryAfterMs?: number;
  retryAfterSeconds?: number;
};

/** Runs one TypeScript module from its source, with the given imports, clock and log. */
function load<T>(
  file: string,
  imports: Record<string, unknown>,
  now: () => number,
  log: (...line: unknown[]) => void = () => {}
): T {
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  const requireStandIn = (name: string) => {
    assert.ok(name in imports, `${file} imports "${name}", which this test has no stand-in for`);
    return imports[name];
  };
  // The module's only source of time is Date.now(), and it logs through console.error.
  vm.compileFunction(js, ["require", "module", "exports", "Date", "console"], { filename: file })(
    requireStandIn,
    mod,
    mod.exports,
    { now },
    { error: log }
  );
  return mod.exports as T;
}

/** A base58-shaped id that is easy to read in a failure message. */
const id = (tag: string) => tag.padEnd(44, "1");
const pause = () => new Promise((resolve) => setImmediate(resolve));
const CDN = /^public, s-maxage=\d+, stale-while-revalidate=\d+$/;

type Row = { mint: string; creatorAddress: string | null; lastPriceUsd?: string | null };

/** The route under test, on in-memory stand-ins that count what they are asked. */
function harness() {
  const calls = { lookups: 0, chainReads: 0, rowReads: 0 };
  /** Every question the route put to the limiter, in order. */
  let asked: { key: string; opts: { max: number; windowMs: number } }[] = [];
  /** What the route wrote to the server log. */
  const logged: string[] = [];
  const world = {
    rows: [] as Row[],
    held: {} as Record<string, { mint: string; uiAmount: number }[]>,
    chain: "up" as "up" | "down",
    database: "up" as "up" | "down",
    limiter: "allow" as "allow" | "refuse",
    /** A limiter answer that is slow for one key: it waits for this first. */
    limiterWaits: {} as Record<string, Promise<void>>,
    clock: 1_000_000,
  };
  // Async, like the real one: a route that forgot to await it would refuse everyone.
  const rateLimit = async (key: string, opts: { max: number; windowMs: number }) => {
    asked.push({ key, opts });
    await world.limiterWaits[key];
    return world.limiter === "refuse" ? { ok: false, retryAfterMs: RETRY_AFTER_MS } : { ok: true };
  };
  // The app's own refusal, from its source. Its two imports are the shared
  // store's client, which only rateLimit() itself would touch.
  const { rateLimited } = load<{ rateLimited: (retryAfterMs: number) => Response }>(
    RATE_LIMIT,
    { "@upstash/ratelimit": { Ratelimit: class {} }, "@upstash/redis": { Redis: class {} } },
    () => world.clock
  );
  const prisma = {
    tokenLaunch: {
      findUnique: async (args: { where: { mint: string } }) => {
        calls.lookups++;
        await pause();
        if (world.database === "down") throw new Error("database is down");
        const row = world.rows.find((r) => r.mint === args.where.mint);
        return row ? { creatorAddress: row.creatorAddress, chain: "solana" } : null;
      },
      findMany: async (args: { where: { mint: { in: string[] } } }) => {
        calls.rowReads++;
        await pause();
        return world.rows
          .filter((r) => args.where.mint.in.includes(r.mint))
          .map((r) => ({
            mint: r.mint,
            ticker: "TKR",
            name: "Token",
            imageUrl: null,
            status: "LIVE",
            lastPriceUsd: r.lastPriceUsd ?? null,
            change24hPct: null,
          }));
      },
    },
  };
  const connection = {
    getParsedTokenAccountsByOwner: async (_owner: unknown, filter: { programId: string }) => {
      calls.chainReads++;
      await pause();
      if (world.chain === "down") throw new Error("429 Too Many Requests");
      const accounts = world.held[filter.programId] ?? [];
      return {
        value: accounts.map((a) => ({
          account: { data: { parsed: { info: { mint: a.mint, tokenAmount: { uiAmount: a.uiAmount } } } } },
        })),
      };
    },
  };
  const json = (body: unknown, init?: { status?: number; headers?: Record<string, string> }) =>
    new Response(JSON.stringify(body), {
      status: init?.status ?? 200,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  const route = load<RouteModule>(
    ROUTE,
    {
      "next/server": { NextResponse: { json } },
      "@solana/web3.js": { PublicKey: class { constructor(readonly address: string) {} } },
      "@solana/spl-token": { TOKEN_PROGRAM_ID: "classic", TOKEN_2022_PROGRAM_ID: "token-2022" },
      "@/lib/solanaConfig": { getConnection: () => connection },
      "@/lib/prisma": { prisma },
      "@/lib/launchpad/evmNetwork": { ROBINHOOD_NETWORK_FILTER: { OR: [] } },
      // The real path-param guard: it is plain code with no imports of its own.
      "@/lib/launchpad/mintParam": load(MINT_PARAM, {}, () => world.clock),
      "@/lib/stocks/spotEquities": { isSpotEquityMint: () => false },
      "@/lib/rateLimit": { rateLimit, rateLimited },
    },
    () => world.clock,
    (...line) => logged.push(line.map(String).join(" "))
  );
  /** One GET, as a caller sees it. The query string is whatever the caller likes. */
  const get = async (mint: string, query = "", headers: Record<string, string> = {}) => {
    const req = new Request(`http://localhost/api/launchpad/${mint}/creator-holdings${query}`, { headers });
    const res = await route.GET(req, { params: Promise.resolve({ mint }) });
    return {
      status: res.status,
      cacheControl: res.headers.get("cache-control") ?? "",
      retryAfter: res.headers.get("retry-after"),
      body: (await res.json()) as Body,
    };
  };
  /** What the stand-ins were asked since the last call of this. */
  const cost = () => {
    const seen = { ...calls };
    calls.lookups = calls.chainReads = calls.rowReads = 0;
    return seen;
  };
  /** What the limiter was asked since the last call of this. */
  const asks = () => {
    const seen = asked;
    asked = [];
    return seen;
  };
  return { world, get, cost, asks, logged };
}

const CREATOR = id("Creator");
const MINT_A = id("MintA");
const MINT_B = id("MintB");
/** One read of one mint: the launch row, both token programs, the held launches' rows. */
const ONE_READ = { lookups: 1, chainReads: 2, rowReads: 1 };
const NOTHING = { lookups: 0, chainReads: 0, rowReads: 0 };
/** The limit the route asks for, and what the stand-in tells a refused caller to wait. */
const LIMIT = { max: 120, windowMs: 60_000 };
const RETRY_AFTER_MS = 12_345;
const KEY = (ip: string) => `launchpad:creator-holdings:${ip}`;
const from = (ip: string) => ({ "x-forwarded-for": ip });

function seeded() {
  const h = harness();
  h.world.rows = [
    { mint: MINT_A, creatorAddress: CREATOR, lastPriceUsd: "0.5" },
    { mint: MINT_B, creatorAddress: CREATOR, lastPriceUsd: "2" },
  ];
  h.world.held = {
    classic: [{ mint: MINT_A, uiAmount: 100 }],
    "token-2022": [{ mint: MINT_B, uiAmount: 7 }],
  };
  return h;
}

test("M1 route: a burst on one mint is one read, and every caller gets an answer of its own", async () => {
  const { get, cost } = seeded();
  const burst = await Promise.all(Array.from({ length: 8 }, (_, i) => get(MINT_A, `?n=${i}`)));
  assert.deepEqual(cost(), ONE_READ, "eight callers at once, whatever their query strings, cost one read");
  for (const answer of burst) {
    assert.equal(answer.status, 200);
    assert.match(answer.cacheControl, CDN);
    assert.equal(answer.body.creator, CREATOR);
    assert.deepEqual(answer.body.tokens?.map((t) => t.mint).sort(), [MINT_A, MINT_B].sort());
  }
});

test("M1 route: a repeat read of a fresh answer costs nothing, and the answer ages out", async () => {
  const { world, get, cost } = seeded();
  const first = await get(MINT_A);
  assert.deepEqual(cost(), ONE_READ);
  for (let i = 0; i < 5; i++) {
    world.clock += 1_000;
    const again = await get(MINT_A, `?again=${i}`);
    assert.deepEqual(again, first, "the kept answer is the answer that was read");
  }
  assert.deepEqual(cost(), NOTHING, "five repeat reads in five seconds went to neither the database nor the chain");
  // Kept for a short time only. How short is the route's to choose; ten
  // minutes on, the mint has to be read again.
  world.clock += 10 * 60_000;
  await get(MINT_A);
  assert.deepEqual(cost(), ONE_READ, "an answer is not kept for good");
});

test("M1 route: a refusal or a failure is never kept", async () => {
  const { world, get, cost, logged } = seeded();

  world.chain = "down";
  const failing = await Promise.all(Array.from({ length: 4 }, () => get(MINT_A)));
  for (const answer of failing) {
    assert.equal(answer.status, 502);
    assert.equal(answer.cacheControl, "no-store");
    assert.deepEqual(answer.body, { error: "RPC_FAILED" });
  }
  assert.deepEqual(cost(), { lookups: 1, chainReads: 2, rowReads: 0 }, "callers that fail together still share one read");
  world.chain = "up";
  assert.equal((await get(MINT_A)).status, 200);
  assert.deepEqual(cost(), ONE_READ, "the read after a failed one goes to the chain again");

  const unknown = id("Unknown");
  for (let i = 0; i < 2; i++) {
    const answer = await get(unknown);
    assert.equal(answer.status, 404);
    assert.equal(answer.cacheControl, "no-store");
  }
  assert.deepEqual(cost(), { lookups: 2, chainReads: 0, rowReads: 0 }, "an unknown mint is looked up each time and never reaches the chain");

  world.database = "down";
  const broken = await get(MINT_B);
  assert.equal(broken.status, 500);
  assert.equal(broken.cacheControl, "no-store");
  assert.deepEqual(broken.body, { error: "QUERY_FAILED" });
  assert.ok(
    logged.some((line) => line.includes("database is down")),
    "the database's own message goes to the server log, not to the caller"
  );
  world.database = "up";
  assert.equal((await get(MINT_B)).status, 200);
  cost();

  const notAMint = await get("abc");
  assert.equal(notAMint.status, 400);
  assert.equal(notAMint.cacheControl, "no-store");
  assert.deepEqual(cost(), NOTHING, "a path param that is not a mint costs nothing");
});

test("M1 route: the kept answers are bounded, and one launch has one entry", async () => {
  const { world, get, cost } = seeded();

  // A checksummed 0x address and its stored (lowercase) form are the same launch.
  const evm = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
  world.rows.push({ mint: evm.toLowerCase(), creatorAddress: "0x1111111111111111111111111111111111111111" });
  assert.equal((await get(evm)).body.evmHoldingsUnsupported, true);
  assert.equal((await get(evm.toLowerCase())).body.evmHoldingsUnsupported, true);
  assert.deepEqual(cost(), { lookups: 1, chainReads: 0, rowReads: 0 });

  // The key comes from the caller, so the store must forget its oldest entry
  // at some size. Launches with no creator on record answer without a chain read.
  const CEILING = 2_000;
  const launches = Array.from({ length: CEILING }, (_, i) => id(`Launch${String(i).replace(/0/g, "z")}x`));
  for (const mint of launches) world.rows.push({ mint, creatorAddress: "" });
  let forgotten = false;
  for (let i = 0; i < CEILING && !forgotten; i++) {
    await get(launches[i]);
    if (i % 50 === 49) {
      cost();
      await get(launches[0]);
      forgotten = cost().lookups === 1;
    }
  }
  assert.ok(forgotten, `after ${CEILING} different launches the first answer was still held: the store is not bounded`);
});

// ── The per-IP limit: counted before a read, never for a kept answer ───────
test("M1 route: a read asks the limiter once, by caller IP, and a kept answer never asks", async () => {
  const { world, get, cost, asks } = seeded();

  // The caller is the first hop of x-forwarded-for, as the sibling holders route takes it.
  assert.equal((await get(MINT_A, "", from("203.0.113.7, 10.0.0.1"))).status, 200);
  assert.deepEqual(asks(), [{ key: KEY("203.0.113.7"), opts: LIMIT }], "one read asks the limiter once");
  assert.deepEqual(cost(), ONE_READ);

  for (let i = 0; i < 5; i++) {
    world.clock += 1_000;
    assert.equal((await get(MINT_A, `?again=${i}`, from("198.51.100.9"))).status, 200);
  }
  assert.deepEqual(asks(), [], "a kept answer asks the limiter nothing, whoever the caller is");
  assert.deepEqual(cost(), NOTHING);

  // No forwarding header: one shared bucket, never an uncounted caller.
  world.clock += 10 * 60_000;
  assert.equal((await get(MINT_A)).status, 200);
  assert.deepEqual(asks(), [{ key: KEY("unknown"), opts: LIMIT }]);
  assert.deepEqual(cost(), ONE_READ);

  // Callers that end up sharing one read are each counted: any of them could have started it.
  world.clock += 10 * 60_000;
  await Promise.all(Array.from({ length: 8 }, (_, i) => get(MINT_A, `?n=${i}`, from(`192.0.2.${i}`))));
  assert.deepEqual(asks().map((a) => a.key).sort(), Array.from({ length: 8 }, (_, i) => KEY(`192.0.2.${i}`)));
  assert.deepEqual(cost(), ONE_READ);

  // A path param that is not a mint is turned away before the limiter.
  assert.equal((await get("abc", "", from("203.0.113.7"))).status, 400);
  assert.deepEqual(asks(), []);
});

test("M1 route: a refused call answers 429, costs no database or chain call, and is never kept", async () => {
  const { world, get, cost, asks } = seeded();

  world.limiter = "refuse";
  const refused = await Promise.all(Array.from({ length: 3 }, () => get(MINT_A, "", from("203.0.113.7"))));
  for (const answer of refused) {
    assert.equal(answer.status, 429);
    assert.deepEqual(answer.body, { error: "RATE_LIMITED", retryAfterMs: RETRY_AFTER_MS, retryAfterSeconds: 13 });
    assert.equal(answer.retryAfter, "13");
    assert.equal(answer.cacheControl, "no-store", "one caller's refusal must not be the next caller's answer");
  }
  assert.equal(asks().length, 3);
  assert.deepEqual(cost(), NOTHING, "a refused call reaches neither the database nor the chain");

  // The refusal comes before the launch lookup, so an unknown mint is not looked up either.
  assert.equal((await get(id("Unknown"), "", from("203.0.113.7"))).status, 429);
  assert.deepEqual(cost(), NOTHING);
  asks();

  // Not kept, and nothing is left behind for the next caller to wait on.
  world.limiter = "allow";
  const read = await get(MINT_A, "", from("203.0.113.7"));
  assert.equal(read.status, 200);
  assert.match(read.cacheControl, CDN);
  assert.deepEqual(cost(), ONE_READ);
  assert.equal(asks().length, 1);

  // An answer that is already kept is served to a caller the limiter would refuse.
  world.limiter = "refuse";
  const kept = await get(MINT_A, "", from("203.0.113.7"));
  assert.deepEqual(kept, read);
  assert.deepEqual(asks(), []);
  assert.deepEqual(cost(), NOTHING);
});

test("M1 route: a caller the limiter held up while a read finished gets that read, not a second one", async () => {
  const { world, get, cost } = seeded();
  let release!: () => void;
  world.limiterWaits[KEY("198.51.100.9")] = new Promise<void>((resolve) => (release = resolve));

  // Both arrive before anything is kept. The first is counted at once and
  // reads; the second is still waiting for its limiter answer when that read
  // is done and kept.
  const first = get(MINT_A, "", from("203.0.113.7"));
  const second = get(MINT_A, "?late=1", from("198.51.100.9"));
  assert.equal((await first).status, 200);
  assert.deepEqual(cost(), ONE_READ);

  release();
  assert.deepEqual(await second, await first);
  assert.deepEqual(cost(), NOTHING, "the answer that arrived while it waited is used: the mint is not read twice");
});
