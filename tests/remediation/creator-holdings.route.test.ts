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
// The LP leg runs for real as well: the shared helper the route calls
// (src/lib/portfolio/lpPositions.ts) and the app's valuation arithmetic are run
// from their sources, on the same counting stand-ins. So a count below is what
// one request spends in all: database queries, token-account reads, pool reads.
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
const LP_HELPER = "src/lib/portfolio/lpPositions.ts";
const VALUATION = "src/lib/launchpad/lpValuation.ts";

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
  creatorUnknown?: boolean;
  lpPositions?: { poolId: string; valueUsd: number | null; sharePct: number }[] | null;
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

/** Program-derived addresses, made readable: a launch's pool, its LP mint, its quote marker. */
const derived = (seed: string, mint: string) =>
  (({ pool: "Am", lp_mint: "Lp", pool_quote: "Qu" })[seed] + mint).slice(0, 44);
const poolOf = (mint: string) => derived("pool", mint);
const lpMintOf = (mint: string) => derived("lp_mint", mint);
const quoteOf = (mint: string) => derived("pool_quote", mint);
/** What sits at an address on chain. */
type OnChain =
  | { pool: { solReserves: bigint; lpSupply: bigint } }
  | { garbage: true }
  | { quoteMarker: true }
  /** An address that was only sent lamports: an account is there, with no data. */
  | { lamportsOnly: true };
/** An account's data as a read returns it: the stand-in itself, with the byte
 *  count a marker is asked for. Only an account that was sent lamports and
 *  nothing else holds no data. */
const stored = (a: OnChain) => ({ ...a, length: "lamportsOnly" in a ? 0 : 1 });
/** A pool of `sol` whole SOL with 1,000 LP tokens outstanding. */
const pool = (sol: bigint, lpSupply = 1_000n): OnChain => ({ pool: { solReserves: sol * 1_000_000_000n, lpSupply } });

/** The route under test, on in-memory stand-ins that count what they are asked. */
function harness() {
  const calls = { ...NOTHING };
  /** Every question the route put to the limiter, in order. */
  let asked: { key: string; opts: { max: number; windowMs: number } }[] = [];
  /** What the route wrote to the server log. */
  const logged: string[] = [];
  /** Program addresses derived so far: the pool, the LP mint and the quote marker each count one. */
  let derivations = 0;
  const world = {
    rows: [] as Row[],
    /** The creator's token accounts by token program. `amount` is the raw
     *  balance the LP leg reads; it defaults to the uiAmount's digits. A node
     *  may send no display amount at all (null). */
    held: {} as Record<string, { mint: string; uiAmount: number | null; amount?: string }[]>,
    chain: "up" as "up" | "down",
    database: "up" as "up" | "down",
    /** The two later queries, which can fail on their own. */
    rowsQuery: "up" as "up" | "down",
    graduatedQuery: "up" as "up" | "down",
    /** Graduated Solana launches, in the order the database returns them. */
    graduated: [] as { mint: string; ticker: string }[],
    /** What sits at an address on chain. An address that is not here has no account. */
    accounts: {} as Record<string, OnChain>,
    /** Addresses whose read fails. */
    unreadable: [] as string[],
    solUsd: 100 as number | "down",
    limiter: "allow" as "allow" | "refuse",
    /** Addresses with the shape of a wallet that are not a key. */
    notKeys: [] as string[],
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
      findMany: async (args: { where: { mint?: { in: string[] }; status?: string; chain?: string } }) => {
        if (args.where.mint === undefined) {
          // The LP leg's query: every graduated Solana launch.
          calls.graduatedReads++;
          await pause();
          assert.deepEqual(args.where, { status: "GRADUATED", chain: "solana" });
          if (world.graduatedQuery === "down") throw new Error("database is down");
          return world.graduated.map((g) => ({ ...g }));
        }
        const held = args.where.mint.in;
        calls.rowReads++;
        await pause();
        if (world.rowsQuery === "down") throw new Error("database is down");
        return world.rows
          .filter((r) => held.includes(r.mint))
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
          account: {
            data: {
              parsed: { info: { mint: a.mint, tokenAmount: { uiAmount: a.uiAmount, amount: a.amount ?? String(a.uiAmount) } } },
            },
          },
        })),
      };
    },
    getMultipleAccountsInfo: async (keys: PublicKey[]) => {
      calls.poolReads++;
      await pause();
      if (keys.some((k) => world.unreadable.includes(k.address))) throw new Error("fetch failed");
      return keys.map((k) => (k.address in world.accounts ? { data: stored(world.accounts[k.address]) } : null));
    },
  };
  class PublicKey {
    constructor(readonly address: string) {}
    toBase58() {
      return this.address;
    }
    toBuffer() {
      return Buffer.from(this.address);
    }
    static findProgramAddressSync(seeds: Buffer[]): [PublicKey, number] {
      derivations++;
      return [new PublicKey(derived(seeds[0].toString(), seeds[1].toString())), 255];
    }
  }
  const log = (...line: unknown[]) => logged.push(line.map(String).join(" "));
  /** What the route and the LP helper both import. */
  const chainAndDatabase = {
    "@solana/web3.js": { PublicKey },
    "@solana/spl-token": { TOKEN_PROGRAM_ID: "classic", TOKEN_2022_PROGRAM_ID: "token-2022" },
    "@/lib/solanaConfig": { getConnection: () => connection },
    "@/lib/prisma": { prisma },
  };
  // The shared LP read, from its source. Its valuation is the app's real
  // arithmetic (plain code with no imports of its own).
  const lpPositions = load(
    LP_HELPER,
    {
      ...chainAndDatabase,
      "server-only": {},
      "@/lib/launchpad/solUsdOracle": {
        fetchSolUsd: async () => {
          calls.priceReads++;
          await pause();
          if (world.solUsd === "down") throw new Error("the price source did not answer");
          return world.solUsd;
        },
      },
      "@/lib/solana/dexPrograms": {
        DEX_PROGRAM_ID: new PublicKey(id("DexProgram")),
        deriveDexPool: (mint: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from("pool"), mint.toBuffer()]),
      },
      "@/lib/solana/dexPoolDecode": {
        decodePoolAccount: (data: OnChain) => ("pool" in data ? data.pool : null),
      },
      "@/lib/launchpad/lpValuation": load(VALUATION, {}, () => world.clock),
    },
    () => world.clock,
    log
  );
  const json = (body: unknown, init?: { status?: number; headers?: Record<string, string> }) =>
    new Response(JSON.stringify(body), {
      status: init?.status ?? 200,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  const route = load<RouteModule>(
    ROUTE,
    {
      "next/server": { NextResponse: { json } },
      ...chainAndDatabase,
      "@/lib/portfolio/lpPositions": lpPositions,
      "@/lib/launchpad/evmNetwork": { ROBINHOOD_NETWORK_FILTER: { OR: [] } },
      // The real path-param guard: it is plain code with no imports of its own.
      "@/lib/launchpad/mintParam": load(MINT_PARAM, {}, () => world.clock),
      "@/lib/stocks/spotEquities": { isSpotEquityMint: () => false },
      "@/lib/rateLimit": { rateLimit, rateLimited },
      // The app's wallet test asks for the right shape and a real key. The ids
      // here are readable, not real keys, so the stand-in is told which are not.
      "@/lib/wallets": {
        isValidSolana: (address: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) && !world.notKeys.includes(address),
      },
    },
    () => world.clock,
    log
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
    Object.assign(calls, NOTHING);
    return seen;
  };
  /** What the limiter was asked since the last call of this. */
  const asks = () => {
    const seen = asked;
    asked = [];
    return seen;
  };
  /** How many program addresses were derived since the last call of this. */
  const derivedSince = () => {
    const seen = derivations;
    derivations = 0;
    return seen;
  };
  return { world, get, cost, asks, logged, derivations: derivedSince };
}

const CREATOR = id("Creator");
const MINT_A = id("MintA");
const MINT_B = id("MintB");
/** What one request can spend. Database: the launch row (lookups), the rows of
 *  what is held (rowReads), the graduated launches (graduatedReads). Chain: the
 *  token-account reads (chainReads) and the pool reads (poolReads). And the SOL
 *  price (priceReads), which the real oracle helper answers from its own store. */
const NOTHING = { lookups: 0, chainReads: 0, rowReads: 0, graduatedReads: 0, priceReads: 0, poolReads: 0 };
const spent = (some: Partial<typeof NOTHING>) => ({ ...NOTHING, ...some });
/** One read of one mint whose creator holds tokens and no LP, with no launch
 *  graduated yet: the launch row, both token programs, the held launches' rows,
 *  and the LP leg's one query, which finds no pool to read. */
const ONE_READ = spent({ lookups: 1, chainReads: 2, rowReads: 1, graduatedReads: 1 });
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
  assert.deepEqual(cost(), spent({ lookups: 1, chainReads: 2 }), "callers that fail together still share one read");
  world.chain = "up";
  assert.equal((await get(MINT_A)).status, 200);
  assert.deepEqual(cost(), ONE_READ, "the read after a failed one goes to the chain again");

  const unknown = id("Unknown");
  for (let i = 0; i < 2; i++) {
    const answer = await get(unknown);
    assert.equal(answer.status, 404);
    assert.equal(answer.cacheControl, "no-store");
  }
  assert.deepEqual(cost(), spent({ lookups: 2 }), "an unknown mint is looked up each time and never reaches the chain");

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
  assert.deepEqual(cost(), spent({ lookups: 1 }));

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

// ── The LP leg: the creator's LP positions, from the one read of their wallet ──
const [GRAD_X, GRAD_Y] = [id("GradX"), id("GradY")];
/** The LP leg as the checks read it: [launch mint, dollar value, share of the pool in percent]. */
const lpOf = (body: Body) => body.lpPositions?.map((p) => [p.poolId, p.valueUsd, p.sharePct]);

/** The seeded creator, who also holds a quarter of the X pool (40 SOL) and half
 *  of the Y pool (64 SOL). A pool's LP mint is created under the pool's own
 *  token program, and so are the LP accounts. X is an older pool, under the
 *  classic program. Y is the pool of a Token-2022 launch, as every current one
 *  is, so its LP is under Token-2022. */
function seededWithLp() {
  const h = seeded();
  h.world.graduated = [{ mint: GRAD_X, ticker: "XXX" }, { mint: GRAD_Y, ticker: "YYY" }];
  h.world.held.classic.push({ mint: lpMintOf(GRAD_X), uiAmount: 0.00025, amount: "250" });
  h.world.held["token-2022"].push({ mint: lpMintOf(GRAD_Y), uiAmount: 0.0005, amount: "500" });
  h.world.accounts = { [poolOf(GRAD_X)]: pool(40n), [poolOf(GRAD_Y)]: pool(64n) };
  return h;
}
/** With SOL at $100, both legs of each position: 0.5 x 64 x 100 x 2, then 0.25 x 40 x 100 x 2. */
const BOTH_POSITIONS = [[GRAD_Y, 6_400, 50], [GRAD_X, 2_000, 25]];
/** The seeded read, plus the price and one read per pool the creator holds LP in. */
const ONE_READ_WITH_LP = spent({ lookups: 1, chainReads: 2, rowReads: 1, graduatedReads: 1, priceReads: 1, poolReads: 2 });

test("M1 route: the creator's LP positions come with the holdings, and their wallet is read once", async () => {
  const { world, get, cost } = seededWithLp();

  const first = await get(MINT_A);
  assert.equal(first.status, 200);
  assert.match(first.cacheControl, CDN);
  assert.equal(first.body.creator, CREATOR);
  assert.deepEqual(first.body.tokens?.map((t) => t.mint).sort(), [MINT_A, MINT_B].sort(), "the holdings are what they were");
  assert.deepEqual(lpOf(first.body), BOTH_POSITIONS, "the LP under each token program is listed, most valuable first");
  assert.deepEqual(
    cost(),
    ONE_READ_WITH_LP,
    "the two token-account reads serve both legs: the LP leg adds one query, the price and one read per pool"
  );

  // One kept answer for both legs.
  world.clock += 1_000;
  assert.deepEqual(await get(MINT_A, "?again=1"), first);
  assert.deepEqual(cost(), NOTHING);
});

test("M1 route: LP is read under both token programs, so LP in a Token-2022 pool is never answered as no LP", async () => {
  /** One read of the seeded creator with LP in one pool: the price and that pool's read are added. */
  const ONE_POOL = spent({ lookups: 1, chainReads: 2, rowReads: 1, graduatedReads: 1, priceReads: 1, poolReads: 1 });

  // The usual case today: the only LP the creator holds is in the pool of a
  // Token-2022 launch, so the LP account is under Token-2022 and nowhere else.
  const current = seeded();
  current.world.graduated = [{ mint: GRAD_Y, ticker: "YYY" }];
  current.world.accounts = { [poolOf(GRAD_Y)]: pool(64n) };
  current.world.held["token-2022"].push({ mint: lpMintOf(GRAD_Y), uiAmount: 0.0005, amount: "500" });
  const listed = await current.get(MINT_A);
  assert.equal(listed.status, 200);
  assert.deepEqual(lpOf(listed.body), [[GRAD_Y, 6_400, 50]], "the position is listed: not an empty list, and not unknown");
  assert.match(listed.cacheControl, CDN);
  assert.deepEqual(current.cost(), ONE_POOL, "from the two reads the route makes anyway: no chain call is added");
  await current.get(MINT_A);
  assert.deepEqual(current.cost(), NOTHING, "and it is the listed answer that is kept");

  // An older pool, whose LP is under the classic program, is listed as it was.
  const older = seeded();
  older.world.graduated = [{ mint: GRAD_X, ticker: "XXX" }];
  older.world.accounts = { [poolOf(GRAD_X)]: pool(40n) };
  older.world.held.classic.push({ mint: lpMintOf(GRAD_X), uiAmount: 0.00025, amount: "250" });
  assert.deepEqual(lpOf((await older.get(MINT_A)).body), [[GRAD_X, 2_000, 25]]);
  assert.deepEqual(older.cost(), ONE_POOL);

  // Two LP accounts for one pool are one position, as on the viewer's route.
  const twice = seeded();
  twice.world.graduated = [{ mint: GRAD_Y, ticker: "YYY" }];
  twice.world.accounts = { [poolOf(GRAD_Y)]: pool(64n) };
  twice.world.held["token-2022"].push(
    { mint: lpMintOf(GRAD_Y), uiAmount: 0.00025, amount: "250" },
    { mint: lpMintOf(GRAD_Y), uiAmount: 0.00025, amount: "250" }
  );
  assert.deepEqual(lpOf((await twice.get(MINT_A)).body), [[GRAD_Y, 6_400, 50]]);
  assert.deepEqual(twice.cost(), ONE_POOL);
});

test("M1 route: a token account whose raw balance cannot be read makes the LP leg unknown, under either token program", async () => {
  for (const program of ["classic", "token-2022"]) {
    const { world, get, cost, logged } = seededWithLp();
    // The holdings leg reads the display amount, which is fine. The LP leg
    // reads the raw amount, and this one is not a whole number of base units.
    world.held[program].push({ mint: id("OddAccount"), uiAmount: 1, amount: "12.5" });
    const answer = await get(MINT_A);
    assert.equal(answer.status, 200, `${program}: the holdings still answer`);
    assert.deepEqual(answer.body.tokens?.map((t) => t.mint).sort(), [MINT_A, MINT_B].sort(), program);
    assert.equal(answer.body.lpPositions, null, `${program}: unknown, never the positions that happened to be read first`);
    assert.equal(answer.cacheControl, "no-store", program);
    assert.deepEqual(cost(), spent({ lookups: 1, chainReads: 2, rowReads: 1 }), `${program}: nothing is spent on a leg that cannot be answered`);
    assert.ok(logged.some((line) => line.includes("[launchpad/creator-holdings] LP read failed")), `${program}: the server log says so`);
  }
});

test("M1 route: a creator with no LP gets an empty list, which is a real answer and is kept", async () => {
  // Pools exist, the creator is in none of them.
  const some = seeded();
  some.world.graduated = [{ mint: GRAD_X, ticker: "XXX" }];
  some.world.accounts = { [poolOf(GRAD_X)]: pool(40n) };
  const none = await some.get(MINT_A);
  assert.deepEqual(none.body.lpPositions, []);
  assert.match(none.cacheControl, CDN);
  assert.deepEqual(some.cost(), spent({ lookups: 1, chainReads: 2, rowReads: 1, graduatedReads: 1, priceReads: 1 }), "no pool is read");
  await some.get(MINT_A);
  assert.deepEqual(some.cost(), NOTHING, "kept");

  // A wallet with nothing in it: no balance could be LP, so the leg asks nothing at all.
  const empty = seeded();
  empty.world.held = {};
  empty.world.graduated = [{ mint: GRAD_X, ticker: "XXX" }];
  assert.deepEqual((await empty.get(MINT_A)).body, { creator: CREATOR, tokens: [], lpPositions: [] });
  assert.deepEqual(empty.cost(), spent({ lookups: 1, chainReads: 2 }));

  // LP and nothing the holdings leg counts: the LP leg does not depend on it.
  // (No display amount for the account, so the holdings leg passes it over.
  // The LP leg reads the raw balance.)
  // The wallet has no account under the classic program at all.
  const lpOnly = seededWithLp();
  lpOnly.world.rows = [{ mint: MINT_A, creatorAddress: CREATOR }];
  lpOnly.world.held = { "token-2022": [{ mint: lpMintOf(GRAD_Y), uiAmount: null, amount: "500" }] };
  const answered = await lpOnly.get(MINT_A);
  assert.deepEqual(answered.body.tokens, []);
  assert.deepEqual(lpOf(answered.body), [[GRAD_Y, 6_400, 50]]);
  assert.deepEqual(
    lpOnly.cost(),
    spent({ lookups: 1, chainReads: 2, graduatedReads: 1, priceReads: 1, poolReads: 1 }),
    "no rows query when nothing held is counted, and the LP leg still runs"
  );
});

test("M1 route: an LP leg that could not be read is unknown, never an empty or a partial list, and is not kept", async () => {
  const broken: [what: string, breakIt: (w: ReturnType<typeof harness>["world"]) => void, poolReads: number, priceReads: number][] = [
    ["the graduated-launch query fails", (w) => (w.graduatedQuery = "down"), 0, 0],
    ["a pool's read fails", (w) => w.unreadable.push(poolOf(GRAD_X)), 2, 1],
    ["a pool account is missing", (w) => delete w.accounts[poolOf(GRAD_X)], 2, 1],
    ["a pool account does not decode", (w) => (w.accounts[poolOf(GRAD_X)] = { garbage: true }), 2, 1],
    ["a pool reports no LP supply", (w) => (w.accounts[poolOf(GRAD_X)] = pool(40n, 0n)), 2, 1],
  ];
  for (const [what, breakIt, poolReads, priceReads] of broken) {
    const { world, get, cost, logged } = seededWithLp();
    const healthy = { ...world, accounts: { ...world.accounts }, unreadable: [...world.unreadable] };
    breakIt(world);

    const answer = await get(MINT_A);
    assert.equal(answer.status, 200, `${what}: the holdings still answer`);
    assert.deepEqual(answer.body.tokens?.map((t) => t.mint).sort(), [MINT_A, MINT_B].sort(), what);
    assert.equal(answer.body.lpPositions, null, `${what}: the LP leg is unknown (null), not [] and not the pools that did read`);
    assert.equal(answer.cacheControl, "no-store", `${what}: an answer with an unknown part is not for the CDN`);
    assert.deepEqual(cost(), { ...ONE_READ_WITH_LP, poolReads, priceReads }, what);
    assert.ok(logged.some((line) => line.includes("[launchpad/creator-holdings] LP read")), `${what}: the server log says so`);

    // Not kept: the next caller reads again, and gets the positions once the read is whole.
    Object.assign(world, healthy);
    const whole = await get(MINT_A);
    assert.deepEqual(lpOf(whole.body), BOTH_POSITIONS, what);
    assert.match(whole.cacheControl, CDN);
    assert.deepEqual(cost(), ONE_READ_WITH_LP, `${what}: the unknown answer was not kept`);
  }
});

test("M1 route: with the SOL price down a position is listed without a value, and that answer is not kept", async () => {
  const { world, get, cost } = seededWithLp();
  world.solUsd = "down";
  const unpriced = await get(MINT_A);
  assert.equal(unpriced.status, 200);
  // The positions are real and so are their shares. Unvalued rows keep the launch order.
  assert.deepEqual(lpOf(unpriced.body), [[GRAD_X, null, 25], [GRAD_Y, null, 50]]);
  assert.equal(unpriced.cacheControl, "no-store");
  assert.deepEqual(cost(), ONE_READ_WITH_LP);

  world.solUsd = 100;
  const priced = await get(MINT_A);
  assert.deepEqual(lpOf(priced.body), BOTH_POSITIONS);
  assert.match(priced.cacheControl, CDN);
  assert.deepEqual(cost(), ONE_READ_WITH_LP, "the answer without a price was not kept");
  await get(MINT_A);
  assert.deepEqual(cost(), NOTHING, "the whole one is");
});

test("M1 route: a quote-denominated pool's value is withheld by rule, so that answer is whole and is kept", async () => {
  const { world, get, cost } = seededWithLp();
  world.accounts[quoteOf(GRAD_X)] = { quoteMarker: true };
  const answer = await get(MINT_A);
  assert.deepEqual(lpOf(answer.body), [[GRAD_Y, 6_400, 50], [GRAD_X, null, 25]], "listed with its share, unvalued, after the valued one");
  assert.match(answer.cacheControl, CDN);
  assert.deepEqual(cost(), ONE_READ_WITH_LP);
  await get(MINT_A);
  assert.deepEqual(cost(), NOTHING);
});

test("M1 route: an address that was only sent lamports is not a quote marker, so the pool is valued as the SOL pool it is", async () => {
  // sigma-dex decides a quote pool by the marker account holding data. Sending
  // lamports to the marker's address makes an account there with none.
  const { world, get, cost } = seededWithLp();
  world.accounts[quoteOf(GRAD_X)] = { lamportsOnly: true };
  const answer = await get(MINT_A);
  assert.deepEqual(lpOf(answer.body), BOTH_POSITIONS, "valued exactly as with nothing at that address");
  assert.match(answer.cacheControl, CDN);
  assert.deepEqual(cost(), ONE_READ_WITH_LP);
});

test("M1 route: one uncached request costs at most 3 queries and 2 + P chain calls, for P up to 20 pools", async () => {
  const inPools = (count: number) => {
    const h = seeded();
    const launches = Array.from({ length: count }, (_, i) => id(`Grad${"ABCDEFGHJKLMNPQRSTUVWXYZ"[i]}`));
    h.world.graduated = launches.map((mint) => ({ mint, ticker: "GRAD" }));
    for (const [i, mint] of launches.entries()) {
      // Older and current pools by turns: the LP is spread over both token programs.
      h.world.held[i % 2 === 0 ? "token-2022" : "classic"].push({ mint: lpMintOf(mint), uiAmount: 0.0001, amount: "100" });
      h.world.accounts[poolOf(mint)] = pool(10n);
    }
    return h;
  };
  for (const p of [0, 1, 5, 20]) {
    const { get, cost } = inPools(p);
    const answer = await get(MINT_A);
    assert.equal(answer.body.lpPositions?.length, p);
    const seen = cost();
    assert.equal(seen.chainReads, 2, "the wallet is read once per token program, whatever it holds");
    assert.equal(seen.poolReads, p, `P = ${p}: one chain call per pool`);
    assert.equal(seen.lookups + seen.rowReads + seen.graduatedReads, 3, "three database queries");
  }

  // One pool too many: no pool is read at all, and the leg is unknown rather than cut short.
  const { get, cost } = inPools(21);
  const over = await get(MINT_A);
  assert.equal(over.body.lpPositions, null);
  assert.equal(over.cacheControl, "no-store");
  assert.deepEqual(cost(), spent({ lookups: 1, chainReads: 2, rowReads: 1, graduatedReads: 1, priceReads: 1 }));
});

// ── The scan over the graduated launches: addresses are derived once ────────
test("M1 route: a launch's pool addresses are derived once, not on every read that misses the kept answer", async () => {
  const { world, get, cost, derivations } = seededWithLp();
  // Forty more graduated launches, none of which the creator is in.
  const others = Array.from({ length: 40 }, (_, i) => id(`Other${"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopq"[i]}x`));
  world.graduated.push(...others.map((mint) => ({ mint, ticker: "OTH" })));
  const laterRead = () => {
    world.clock += 10 * 60_000; // past the kept answer: the database and the chain are read again
    return get(MINT_A);
  };

  // The first read derives the LP mint of each of the 42 launches, to ask
  // whether the creator holds it, and the pool and quote marker of the 2 held.
  assert.deepEqual(lpOf((await get(MINT_A)).body), BOTH_POSITIONS);
  assert.equal(derivations(), 42 + 2 * 2);
  assert.deepEqual(cost(), ONE_READ_WITH_LP);

  // Later reads go to the database and the chain again, and derive nothing.
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(lpOf((await laterRead()).body), BOTH_POSITIONS, "the answer is what it was");
    assert.deepEqual(cost(), ONE_READ_WITH_LP, "the same queries and chain calls as the first read");
    assert.equal(derivations(), 0, "no address is derived a second time");
  }

  // A launch that graduates later is derived when it is first seen, and only it.
  const NEW = id("GradNew");
  world.graduated.push({ mint: NEW, ticker: "NEW" });
  assert.deepEqual(lpOf((await laterRead()).body), BOTH_POSITIONS);
  assert.equal(derivations(), 1);
  // The creator adds liquidity to it: its pool and quote marker are derived then, once.
  world.held["token-2022"].push({ mint: lpMintOf(NEW), uiAmount: 0.0001, amount: "100" });
  world.accounts[poolOf(NEW)] = pool(10n);
  for (const expected of [2, 0]) {
    assert.deepEqual(lpOf((await laterRead()).body), [...BOTH_POSITIONS, [NEW, 200, 10]]);
    assert.equal(derivations(), expected);
  }
  cost();

  // Only addresses are kept. What the chain and the wallet say is read every
  // time: a pool that grew, a pool that became quote-denominated, and LP the
  // creator no longer holds all show in the next answer.
  world.accounts[poolOf(GRAD_X)] = pool(80n);
  world.accounts[quoteOf(GRAD_Y)] = { quoteMarker: true };
  world.held["token-2022"] = world.held["token-2022"].filter((a) => a.mint !== lpMintOf(NEW));
  assert.deepEqual(lpOf((await laterRead()).body), [[GRAD_X, 4_000, 25], [GRAD_Y, null, 50]]);
  assert.deepEqual(cost(), ONE_READ_WITH_LP);
  assert.equal(derivations(), 0);
});

test("M1 route: the kept addresses are bounded, and the launches that fit stay kept", async () => {
  // The bound is the helper's to choose. It has to be one.
  const bound = Number(/\bMAX_KEPT_POOL_ADDRESSES = ([\d_]+);/.exec(readFileSync(LP_HELPER, "utf8"))?.[1].replace(/_/g, ""));
  assert.ok(Number.isInteger(bound) && bound >= 1_000 && bound <= 100_000, `a bound on the kept launches was found: ${bound}`);

  const OVER = 7;
  const { world, get, cost, derivations } = seeded();
  world.graduated = Array.from({ length: bound + OVER }, (_, i) => ({ mint: id(`Grad${i}x`), ticker: "GRAD" }));
  assert.equal(new Set(world.graduated.map((g) => g.mint)).size, bound + OVER);

  assert.deepEqual((await get(MINT_A)).body.lpPositions, []);
  assert.equal(derivations(), bound + OVER, "the first read derives every launch's LP mint");
  for (let i = 0; i < 3; i++) {
    world.clock += 10 * 60_000;
    assert.deepEqual((await get(MINT_A)).body.lpPositions, []);
    // Not more than the bound is kept, so the launches past it are derived
    // again. And nothing kept is dropped to make room for them: the scan walks
    // every launch on every read, so the ones that fit are all still there.
    assert.equal(derivations(), OVER, "only the launches past the bound are derived again");
  }
  assert.equal(cost().poolReads, 0);
});

test("M1 route: when the holdings cannot be answered, nothing is spent on the LP leg", async () => {
  const rows = seededWithLp();
  rows.world.rowsQuery = "down";
  const failed = await rows.get(MINT_A);
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.body, { error: "QUERY_FAILED" });
  assert.equal(failed.cacheControl, "no-store");
  assert.deepEqual(rows.cost(), spent({ lookups: 1, chainReads: 2, rowReads: 1 }));

  const chain = seededWithLp();
  chain.world.chain = "down";
  const down = await chain.get(MINT_A);
  assert.equal(down.status, 502);
  assert.deepEqual(down.body, { error: "RPC_FAILED" });
  assert.deepEqual(chain.cost(), spent({ lookups: 1, chainReads: 2 }));
});

test("M1 route: an EVM creator and an unknown creator keep the answers they had", async () => {
  const { world, get, cost } = seededWithLp();
  const evmCreator = "0x1111111111111111111111111111111111111111";
  const [EVM_MADE, NOBODY, ODD, NEAR] = [id("EvmMade"), id("Nobody"), id("WeirdMaker"), id("NearMaker")];
  // The right alphabet and length, and still not a key.
  const notAKey = id("NotAKey");
  world.notKeys.push(notAKey);
  world.rows.push(
    { mint: EVM_MADE, creatorAddress: evmCreator },
    { mint: NOBODY, creatorAddress: null },
    { mint: ODD, creatorAddress: "not a wallet" },
    { mint: NEAR, creatorAddress: notAKey }
  );
  assert.deepEqual((await get(EVM_MADE)).body, { creator: evmCreator, chain: "evm", tokens: [], evmHoldingsUnsupported: true });
  assert.deepEqual((await get(NOBODY)).body, { creator: null, tokens: [], creatorUnknown: true });
  assert.deepEqual((await get(ODD)).body, { creator: "not a wallet", tokens: [], creatorUnknown: true });
  // The wallet test is the app's shared one, so an address that only looks like
  // a key is unknown too, and is not sent to the chain to fail there.
  const near = await get(NEAR);
  assert.equal(near.status, 200);
  assert.deepEqual(near.body, { creator: notAKey, tokens: [], creatorUnknown: true });
  assert.deepEqual(cost(), spent({ lookups: 4 }), "none of them reaches the chain or the LP leg");
});
