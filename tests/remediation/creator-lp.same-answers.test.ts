// Viewer's LP route (M1): lifting its read into a shared helper changed nothing.
//
// The creator drawer's LP figure has to come from the same valuation the
// viewer's own GET /api/portfolio/lp uses, so that code now lives in
// src/lib/portfolio/lpPositions.ts and both routes call it. This file runs the
// viewer's route twice over the same stand-in database, chain and price: once
// from its source as it was before the lift (read from git history), once from
// its source as it is now with the helper run from its own source. Both runs
// must give the same answer, byte for byte, and make the same calls in the
// same order.
//
// Every import is a stand-in, so nothing real is loaded: no database client, no
// RPC client, no network, no session. An import with no stand-in fails the test.
// Each case also states the answer it expects, so the checks still mean
// something in a checkout whose history does not reach back to the old route.
// After the cases written by hand, the same comparison runs over a few thousand
// worlds drawn from a seeded generator. Last, ONE loaded copy of the code
// answers all of those worlds in turn: the helper keeps each launch's derived
// addresses in memory between requests, and that must change no answer.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import * as vm from "node:vm";
import * as ts from "typescript";

const ROUTE = "src/app/api/portfolio/lp/route.ts";
const HELPER = "src/lib/portfolio/lpPositions.ts";
const VALUATION = "src/lib/launchpad/lpValuation.ts";
const RATE_LIMIT = "src/lib/rateLimit.ts";
/** The last commit in which the route did the whole read itself. */
const BEFORE_THE_LIFT = "436b964b13c7eb1b8c0b2fbce819b6592de88ba9";

const routeBefore: string | null = (() => {
  try {
    return execFileSync("git", ["show", `${BEFORE_THE_LIFT}:${ROUTE}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
})();
const routeNow = readFileSync(ROUTE, "utf8");
const helperNow = readFileSync(HELPER, "utf8");

/** Each source is compiled once, then run as often as a case needs it. */
const compiled = new Map<string, (...args: unknown[]) => unknown>();
/** Runs one TypeScript module from its source with the given imports and nothing else. */
function load<T>(source: string, file: string, imports: Record<string, unknown>): T {
  let run = compiled.get(source);
  if (!run) {
    const js = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    run = vm.compileFunction(js, ["require", "module", "exports"], { filename: file }) as (...args: unknown[]) => unknown;
    compiled.set(source, run);
  }
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  const requireStandIn = (name: string) => {
    assert.ok(name in imports, `${file} imports "${name}", which this test has no stand-in for`);
    return imports[name];
  };
  run(requireStandIn, mod, mod.exports);
  return mod.exports as T;
}

// ── A small world: who is signed in, what is launched, what the chain holds ──
/** A base58-shaped id that is easy to read in a failure message. */
const id = (tag: string) => tag.padEnd(44, "1");
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Program-derived addresses, made readable: the pool, its LP mint, its quote marker. */
const derived = (seed: string, mint: string) =>
  (({ pool: "Am", lp_mint: "Lp", pool_quote: "Qu" })[seed] + mint).slice(0, 44);
const poolOf = (mint: string) => derived("pool", mint);
const lpMintOf = (mint: string) => derived("lp_mint", mint);
const quoteOf = (mint: string) => derived("pool_quote", mint);

type PoolState = { solReserves: bigint; lpSupply: bigint };
type OnChain =
  | { pool: PoolState }
  | { garbage: true }
  | { decodeThrows: true }
  | { quoteMarker: true }
  /** An address that was only sent lamports: an account is there, with no data. */
  | { lamportsOnly: true };
/** An account's data as a read returns it: the stand-in itself, with the byte
 *  count a marker is asked for. Only an account that was sent lamports and
 *  nothing else holds no data. */
const stored = (a: OnChain) => ({ ...a, length: "lamportsOnly" in a ? 0 : 1 });
type World = {
  limiter: "allow" | "refuse";
  session: { owners: string[] } | { refused: 401 | 403; error: string } | "throws";
  launches: { mint: string; ticker: string; status?: string; chain?: string }[] | "throws";
  connection: "up" | "throws";
  solUsd: number | "throws";
  /** Classic token accounts by wallet: [mint, raw amount]. "throws" = that wallet's read fails. */
  wallets: Record<string, [unknown, unknown][] | "throws">;
  /** What sits at an address. An address that is not here has no account. */
  accounts: Record<string, OnChain>;
  /** Addresses whose read fails. */
  unreadable: string[];
};

const VIEWER = id("ViewerA");
const SECOND = id("ViewerB");
const [MINT_A, MINT_B, MINT_C, MINT_D] = ["MintA", "MintB", "MintC", "MintD"].map(id);
const SOL = 1_000_000_000n;
/** A pool of `sol` whole SOL with 1,000 LP tokens outstanding. */
const pool = (sol: bigint, lpSupply = 1_000n): OnChain => ({ pool: { solReserves: sol * SOL, lpSupply } });

const world = (over: Partial<World> = {}): World => ({
  limiter: "allow",
  session: { owners: [VIEWER] },
  launches: [{ mint: MINT_A, ticker: "AAA" }],
  connection: "up",
  solUsd: 100,
  wallets: { [VIEWER]: [[lpMintOf(MINT_A), "250"]] },
  accounts: { [poolOf(MINT_A)]: pool(40n) },
  unreadable: [],
  ...over,
});

type Outcome =
  | { status: number; contentType: string | null; cacheControl: string | null; retryAfter: string | null; body: string }
  | { threw: string };

type RouteModule = { GET: (req: Request) => Promise<Response> };
/** What a run is answered from, and what it is seen to do. Both can be swapped
 *  between runs, so one loaded copy of the code can be asked again in another
 *  world. `derivations` counts the program addresses derived. */
type Scene = { w: World; calls: string[]; derivations: number };

/** The stand-ins for everything the route and the helper import. They answer from `at`. */
function standIns(at: Scene): Record<string, unknown> {
  class PublicKey {
    constructor(readonly address: string) {
      if (typeof address !== "string" || !B58.test(address)) throw new Error(`Invalid public key input`);
    }
    toBase58() {
      return this.address;
    }
    toBuffer() {
      return Buffer.from(this.address);
    }
    static findProgramAddressSync(seeds: Buffer[]): [PublicKey, number] {
      at.derivations++;
      return [new PublicKey(derived(seeds[0].toString(), seeds[1].toString())), 255];
    }
  }
  const DEX_PROGRAM_ID = new PublicKey(id("DexProgram"));
  const connection = {
    getParsedTokenAccountsByOwner: async (owner: PublicKey, filter: { programId: unknown }) => {
      const { w, calls } = at;
      calls.push(`chain: token accounts of ${owner.address} under ${String(filter.programId)}`);
      const held = w.wallets[owner.address] ?? [];
      if (held === "throws") throw new Error("429 Too Many Requests");
      return {
        value: held.map(([mint, amount]) => ({
          account: { data: { parsed: { info: { mint, tokenAmount: { amount } } } } },
        })),
      };
    },
    getMultipleAccountsInfo: async (keys: PublicKey[]) => {
      const { w, calls } = at;
      calls.push(`chain: accounts ${keys.map((k) => k.address).join(" + ")}`);
      if (keys.some((k) => w.unreadable.includes(k.address))) throw new Error("fetch failed");
      return keys.map((k) => (k.address in w.accounts ? { data: stored(w.accounts[k.address]) } : null));
    },
  };
  const json = (body: unknown, init?: { status?: number; headers?: Record<string, string> }) =>
    new Response(JSON.stringify(body), {
      status: init?.status ?? 200,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  const imports: Record<string, unknown> = {
    "next/server": { NextResponse: { json } },
    "@solana/web3.js": { PublicKey },
    "@solana/spl-token": { TOKEN_PROGRAM_ID: "the classic token program" },
    "@/lib/solanaConfig": {
      getConnection: () => {
        const { w, calls } = at;
        calls.push("connection");
        if (w.connection === "throws") throw new Error("the RPC URL is not usable");
        return connection;
      },
    },
    "@/lib/prisma": {
      prisma: {
        tokenLaunch: {
          findMany: async (args: { where: { status: string; chain: string }; select: Record<string, boolean> }) => {
            const { w, calls } = at;
            calls.push(`db: launches ${JSON.stringify(args)}`);
            if (w.launches === "throws") throw new Error("database is down");
            return w.launches
              .filter((r) => (r.status ?? "GRADUATED") === args.where.status && (r.chain ?? "solana") === args.where.chain)
              .map((r) => Object.fromEntries(Object.keys(args.select).map((k) => [k, r[k as "mint" | "ticker"]])));
          },
        },
      },
    },
    "@/lib/launchpad/solUsdOracle": {
      fetchSolUsd: async () => {
        const { w, calls } = at;
        calls.push("price: SOL");
        if (w.solUsd === "throws") throw new Error("the price source did not answer");
        return w.solUsd;
      },
    },
    "@/lib/solana/dexPrograms": {
      DEX_PROGRAM_ID,
      deriveDexPool: (mint: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from("pool"), mint.toBuffer()]),
    },
    "@/lib/solana/dexPoolDecode": {
      decodePoolAccount: (data: OnChain) => {
        at.calls.push("decode");
        if ("decodeThrows" in data) throw new RangeError("offset is out of range");
        return "pool" in data ? data.pool : null;
      },
    },
    // The real arithmetic: plain code with no imports of its own.
    "@/lib/launchpad/lpValuation": load(readFileSync(VALUATION, "utf8"), VALUATION, {}),
    "@/lib/portfolio/owners": {
      resolvePortfolioOwners: async (req: Request) => {
        const { w, calls } = at;
        calls.push(`session: ${new URL(req.url).search}`);
        if (w.session === "throws") throw new Error("the session store did not answer");
        return "owners" in w.session
          ? { ok: true, owners: w.session.owners, userId: "user-1" }
          : { ok: false, status: w.session.refused, error: w.session.error };
      },
    },
    "@/lib/rateLimit": {
      rateLimit: async (key: string, opts: unknown) => {
        const { w, calls } = at;
        calls.push(`limit: ${key} ${JSON.stringify(opts)}`);
        return w.limiter === "refuse" ? { ok: false, retryAfterMs: 4_200 } : { ok: true };
      },
      // The app's own refusal. Its two imports are the shared store's client,
      // which only rateLimit() itself would touch.
      rateLimited: load<{ rateLimited: (ms: number) => Response }>(readFileSync(RATE_LIMIT, "utf8"), RATE_LIMIT, {
        "@upstash/ratelimit": { Ratelimit: class {} },
        "@upstash/redis": { Redis: class {} },
      }).rateLimited,
    },
  };
  return imports;
}

/** The route from the given source, with the helper from its source when the
 *  route imports one. A fresh copy of each: nothing an earlier copy kept. */
function loaded(at: Scene, routeSource: string, helperSource?: string): RouteModule {
  const imports = standIns(at);
  if (helperSource !== undefined) {
    imports["@/lib/portfolio/lpPositions"] = load(helperSource, HELPER, { ...imports, "server-only": {} });
  }
  return load<RouteModule>(routeSource, ROUTE, imports);
}

/** One GET of a loaded route, as its caller sees it. */
async function ask(route: RouteModule): Promise<Outcome> {
  const req = new Request(`http://localhost/api/portfolio/lp?owner=${VIEWER}`, {
    headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" },
  });
  try {
    const res = await route.GET(req);
    return {
      status: res.status,
      contentType: res.headers.get("content-type"),
      cacheControl: res.headers.get("cache-control"),
      retryAfter: res.headers.get("retry-after"),
      body: await res.text(),
    };
  } catch (e) {
    return { threw: (e as Error).message };
  }
}

/** One GET of the viewer's LP route, run from the given source, in the given
 *  world, by a copy of the code that has answered nothing before. */
async function get(routeSource: string, w: World, helperSource?: string): Promise<{ outcome: Outcome; calls: string[] }> {
  const at: Scene = { w, calls: [], derivations: 0 };
  const outcome = await ask(loaded(at, routeSource, helperSource));
  return { outcome, calls: at.calls };
}

// ── The cases ───────────────────────────────────────────────────────────────
/** What a case expects of the route as it is now. */
type Expected =
  | { positions: [mint: string, valueUsd: number | null, sharePct: number][]; chainCalls: number; dbCalls: number }
  | { status: number; body: unknown; chainCalls: number; dbCalls: number }
  | { threw: string };

const CASES: [name: string, w: World, expected: Expected][] = [
  [
    "an account with no Solana wallet",
    world({ session: { owners: [] } }),
    { positions: [], chainCalls: 0, dbCalls: 0 },
  ],
  [
    "no graduated launches",
    world({ launches: [] }),
    { positions: [], chainCalls: 0, dbCalls: 1 },
  ],
  [
    "launches that are not graduated, or not on Solana, are not read",
    world({
      launches: [
        { mint: MINT_A, ticker: "AAA", status: "LIVE" },
        { mint: MINT_B, ticker: "BBB", chain: "robinhood" },
      ],
      wallets: { [VIEWER]: [[lpMintOf(MINT_A), "250"], [lpMintOf(MINT_B), "250"]] },
      accounts: { [poolOf(MINT_A)]: pool(40n), [poolOf(MINT_B)]: pool(40n) },
    }),
    { positions: [], chainCalls: 0, dbCalls: 1 },
  ],
  [
    "a wallet whose read throws is skipped, and the other wallet still counts",
    world({
      session: { owners: [VIEWER, SECOND] },
      wallets: { [VIEWER]: "throws", [SECOND]: [[lpMintOf(MINT_A), "500"]] },
    }),
    // Half of a 40 SOL pool at $100, both legs: 0.5 x 40 x 100 x 2.
    { positions: [[MINT_A, 4_000, 50]], chainCalls: 3, dbCalls: 1 },
  ],
  [
    "the only wallet's read throws",
    world({ wallets: { [VIEWER]: "throws" } }),
    { positions: [], chainCalls: 1, dbCalls: 1 },
  ],
  [
    "an address on the account that is not a key is skipped",
    world({
      session: { owners: ["not-a-key", VIEWER] },
    }),
    { positions: [[MINT_A, 2_000, 25]], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "a wallet with tokens but no LP",
    world({ wallets: { [VIEWER]: [[MINT_A, "9000000"], [id("SomeToken"), "12"]] } }),
    { positions: [], chainCalls: 1, dbCalls: 1 },
  ],
  [
    "an LP token account that is empty",
    world({ wallets: { [VIEWER]: [[lpMintOf(MINT_A), "0"]] } }),
    { positions: [], chainCalls: 1, dbCalls: 1 },
  ],
  [
    "one SOL pool",
    world(),
    // A quarter of a 40 SOL pool at $100, both legs: 0.25 x 40 x 100 x 2.
    { positions: [[MINT_A, 2_000, 25]], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "one quote-denominated pool: listed with its share, its value withheld",
    world({ accounts: { [poolOf(MINT_A)]: pool(40n), [quoteOf(MINT_A)]: { quoteMarker: true } } }),
    { positions: [[MINT_A, null, 25]], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "the SOL price read fails: the position stays, its value is unknown",
    world({ solUsd: "throws" }),
    { positions: [[MINT_A, null, 25]], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "a pool with no LP supply",
    world({ accounts: { [poolOf(MINT_A)]: pool(40n, 0n) } }),
    { positions: [], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "a missing pool account",
    world({ accounts: {} }),
    { positions: [], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "a pool account that does not decode",
    world({ accounts: { [poolOf(MINT_A)]: { garbage: true } } }),
    { positions: [], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "a pool whose decode throws, beside one that reads",
    world({
      launches: [{ mint: MINT_A, ticker: "AAA" }, { mint: MINT_B, ticker: "BBB" }],
      wallets: { [VIEWER]: [[lpMintOf(MINT_A), "250"], [lpMintOf(MINT_B), "125"]] },
      accounts: { [poolOf(MINT_A)]: { decodeThrows: true }, [poolOf(MINT_B)]: pool(16n) },
    }),
    { positions: [[MINT_B, 400, 12.5]], chainCalls: 3, dbCalls: 1 },
  ],
  [
    "a pool whose read throws, beside one that reads",
    world({
      launches: [{ mint: MINT_A, ticker: "AAA" }, { mint: MINT_B, ticker: "BBB" }],
      wallets: { [VIEWER]: [[lpMintOf(MINT_A), "250"], [lpMintOf(MINT_B), "125"]] },
      accounts: { [poolOf(MINT_A)]: pool(40n), [poolOf(MINT_B)]: pool(16n) },
      unreadable: [poolOf(MINT_A)],
    }),
    { positions: [[MINT_B, 400, 12.5]], chainCalls: 3, dbCalls: 1 },
  ],
  [
    "a launch row whose mint is not a key, beside one that reads",
    world({
      launches: [{ mint: "0xnotakey", ticker: "BAD" }, { mint: MINT_A, ticker: "AAA" }],
    }),
    { positions: [[MINT_A, 2_000, 25]], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "two wallets of one account in the same pool are one position",
    world({
      session: { owners: [VIEWER, SECOND] },
      wallets: { [VIEWER]: [[lpMintOf(MINT_A), "250"]], [SECOND]: [[lpMintOf(MINT_A), "125"]] },
    }),
    { positions: [[MINT_A, 3_000, 37.5]], chainCalls: 3, dbCalls: 1 },
  ],
  [
    "two token accounts of one wallet for the same LP mint are summed",
    world({ wallets: { [VIEWER]: [[lpMintOf(MINT_A), "250"], [lpMintOf(MINT_A), "250"]] } }),
    { positions: [[MINT_A, 4_000, 50]], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "three pools in mixed value order, and a quote pool: most valuable first, unvalued last",
    world({
      launches: [
        { mint: MINT_D, ticker: "DDD" },
        { mint: MINT_A, ticker: "AAA" },
        { mint: MINT_B, ticker: "BBB" },
        { mint: MINT_C, ticker: "CCC" },
      ],
      wallets: {
        [VIEWER]: [
          [lpMintOf(MINT_A), "250"],
          [lpMintOf(MINT_B), "500"],
          [lpMintOf(MINT_C), "125"],
          [lpMintOf(MINT_D), "250"],
        ],
      },
      accounts: {
        [poolOf(MINT_A)]: pool(40n),
        [poolOf(MINT_B)]: pool(64n),
        [poolOf(MINT_C)]: pool(16n),
        [poolOf(MINT_D)]: pool(40n),
        [quoteOf(MINT_D)]: { quoteMarker: true },
      },
    }),
    {
      positions: [[MINT_B, 6_400, 50], [MINT_A, 2_000, 25], [MINT_C, 400, 12.5], [MINT_D, null, 25]],
      chainCalls: 5,
      dbCalls: 1,
    },
  ],
  [
    "three pools with the SOL price down keep the launch order",
    world({
      solUsd: "throws",
      launches: [{ mint: MINT_C, ticker: "CCC" }, { mint: MINT_A, ticker: "AAA" }, { mint: MINT_B, ticker: "BBB" }],
      wallets: { [VIEWER]: [[lpMintOf(MINT_A), "250"], [lpMintOf(MINT_B), "500"], [lpMintOf(MINT_C), "125"]] },
      accounts: { [poolOf(MINT_A)]: pool(40n), [poolOf(MINT_B)]: pool(64n), [poolOf(MINT_C)]: pool(16n) },
    }),
    { positions: [[MINT_C, null, 12.5], [MINT_A, null, 25], [MINT_B, null, 50]], chainCalls: 4, dbCalls: 1 },
  ],
  [
    "a token account whose amount is not a number stops that wallet's read where it stands",
    world({
      launches: [{ mint: MINT_A, ticker: "AAA" }, { mint: MINT_B, ticker: "BBB" }],
      wallets: { [VIEWER]: [[lpMintOf(MINT_A), "250"], [id("Broken"), "12.5"], [lpMintOf(MINT_B), "125"]] },
      accounts: { [poolOf(MINT_A)]: pool(40n), [poolOf(MINT_B)]: pool(16n) },
    }),
    // The account before the unreadable one is counted, the one after it is not.
    { positions: [[MINT_A, 2_000, 25]], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "token accounts with no mint or no amount are passed over",
    world({ wallets: { [VIEWER]: [[undefined, "5"], [lpMintOf(MINT_A), undefined], [lpMintOf(MINT_A), 250], [lpMintOf(MINT_A), "250"]] } }),
    { positions: [[MINT_A, 2_000, 25]], chainCalls: 2, dbCalls: 1 },
  ],
  [
    "signed out",
    world({ session: { refused: 401, error: "UNAUTHENTICATED" } }),
    { status: 401, body: { error: "UNAUTHENTICATED" }, chainCalls: 0, dbCalls: 0 },
  ],
  [
    "a wallet that is not the viewer's",
    world({ session: { refused: 403, error: "OWNER_NOT_YOURS" } }),
    { status: 403, body: { error: "OWNER_NOT_YOURS" }, chainCalls: 0, dbCalls: 0 },
  ],
  [
    "over the limit",
    world({ limiter: "refuse" }),
    { status: 429, body: { error: "RATE_LIMITED", retryAfterMs: 4_200, retryAfterSeconds: 5 }, chainCalls: 0, dbCalls: 0 },
  ],
  ["the session read throws", world({ session: "throws" }), { threw: "the session store did not answer" }],
  ["the launch query throws", world({ launches: "throws" }), { threw: "database is down" }],
  ["the connection cannot be made", world({ connection: "throws" }), { threw: "the RPC URL is not usable" }],
];

const count = (calls: string[], kind: string) => calls.filter((c) => c.startsWith(kind)).length;

for (const [name, w, expected] of CASES) {
  test(`viewer's LP route, ${name}`, async () => {
    const now = await get(routeNow, w, helperNow);

    // What the route answers now, stated outright.
    if ("threw" in expected) {
      assert.deepEqual(now.outcome, { threw: expected.threw }, "the failure reaches the caller as it did: nothing swallows it");
    } else {
      assert.ok(!("threw" in now.outcome), `the route threw: ${JSON.stringify(now.outcome)}`);
      const outcome = now.outcome as Exclude<Outcome, { threw: string }>;
      if ("positions" in expected) {
        assert.equal(outcome.status, 200);
        const body = JSON.parse(outcome.body) as {
          lpPositions: { poolId: string; valueUsd: number | null; sharePct: number; feesEarnedUsd: null; aprPct: null }[];
        };
        assert.deepEqual(Object.keys(body), ["lpPositions"]);
        assert.deepEqual(
          body.lpPositions.map((p) => [p.poolId, p.valueUsd, p.sharePct]),
          expected.positions
        );
        for (const p of body.lpPositions) {
          assert.deepEqual(Object.keys(p), ["poolId", "ticker", "colorRgb", "valueUsd", "sharePct", "feesEarnedUsd", "aprPct"]);
          assert.deepEqual([p.feesEarnedUsd, p.aprPct], [null, null], "fees and APR are not tracked: null, never 0");
        }
      } else {
        assert.equal(outcome.status, expected.status);
        assert.deepEqual(JSON.parse(outcome.body), expected.body);
      }
      assert.equal(outcome.cacheControl, null, "the viewer's own figures carry no cache header");
      assert.equal(count(now.calls, "chain:"), expected.chainCalls, "chain calls");
      assert.equal(count(now.calls, "db:"), expected.dbCalls, "database queries");
    }
    // The limit is asked first, with the route's own key, and before the session.
    assert.equal(now.calls[0], 'limit: portfolio:lp:203.0.113.7 {"max":30,"windowMs":60000}');
    if (now.calls.length > 1) assert.equal(now.calls[1], `session: ?owner=${VIEWER}`);

    // And the route as it was answers the same, having made the same calls.
    if (routeBefore !== null) {
      const before = await get(routeBefore, w);
      assert.deepEqual(now.outcome, before.outcome, "the answer changed");
      assert.deepEqual(now.calls, before.calls, "the calls made, or their order, changed");
    }
  });
}

test(
  `viewer's LP route: all ${CASES.length} cases were compared with the route as it was before the lift`,
  { skip: routeBefore === null ? `this checkout's history does not contain ${BEFORE_THE_LIFT.slice(0, 8)}` : false },
  () => {
    assert.ok(routeBefore !== null);
    // The comparison is between two different sources, not one source with itself.
    assert.notEqual(routeBefore, routeNow);
    assert.match(routeBefore, /getMultipleAccountsInfo/, "before the lift the route read the pools itself");
    assert.doesNotMatch(routeBefore, /portfolio\/lpPositions/, "and did not import the helper");
  }
);

// ── The one world where the answer is meant to differ ───────────────────────
test("viewer's LP route: an address that was only sent lamports is not a quote marker, so the pool keeps its value", async () => {
  // sigma-dex decides a quote pool by the marker account holding data
  // (`!pool_quote.data_is_empty()`). Sending lamports to the marker's address
  // makes an account there with no data: not a marker, so the pool is the SOL
  // pool it always was. No other case above and no generated world below holds
  // such an account, so everywhere else the two sources still answer the same.
  const funded = world({ accounts: { [poolOf(MINT_A)]: pool(40n), [quoteOf(MINT_A)]: { lamportsOnly: true } } });
  const now = await get(routeNow, funded, helperNow);
  const untouched = await get(routeNow, world(), helperNow);
  assert.deepEqual(now.outcome, untouched.outcome, "valued exactly as with nothing at that address");
  assert.deepEqual(now.calls, untouched.calls);
  assert.ok(!("threw" in now.outcome));
  const { lpPositions } = JSON.parse((now.outcome as { body: string }).body) as {
    lpPositions: { poolId: string; valueUsd: number | null; sharePct: number }[];
  };
  // A quarter of a 40 SOL pool at $100, both legs: 0.25 x 40 x 100 x 2.
  assert.deepEqual(lpPositions.map((p) => [p.poolId, p.valueUsd, p.sharePct]), [[MINT_A, 2_000, 25]]);

  // The route as it was read any account at that address as a marker and
  // withheld the value. Same calls, one different figure.
  if (routeBefore !== null) {
    const before = await get(routeBefore, funded);
    assert.deepEqual(before.calls, now.calls);
    const was = JSON.parse((before.outcome as { body: string }).body) as { lpPositions: { valueUsd: number | null }[] };
    assert.deepEqual(was.lpPositions.map((p) => p.valueUsd), [null]);
  }
});

// ── And on worlds nobody wrote by hand ──────────────────────────────────────
/** A world drawn from a seeded generator: the same worlds on every run. */
function randomWorlds(count: number, seed: number): World[] {
  const next = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const chance = (p: number) => next() < p;
  const pick = <T,>(from: T[]): T => from[Math.floor(next() * from.length)];
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1));
  const wallets = ["ViewerA", "ViewerB", "ViewerC", "ViewerD"].map(id);
  const mints = ["MintA", "MintB", "MintC", "MintD", "MintE", "MintF"].map(id);
  const otherTokens = ["TokenX", "TokenY"].map(id);

  return Array.from({ length: count }, (): World => {
    const held: World["wallets"] = {};
    for (const wallet of wallets) {
      held[wallet] = chance(0.1)
        ? "throws"
        : Array.from({ length: int(0, 6) }, (): [unknown, unknown] => [
            chance(0.7) ? lpMintOf(pick(mints)) : chance(0.9) ? pick(otherTokens) : undefined,
            // Mostly a raw balance. Sometimes zero, missing, a number, or not an integer.
            chance(0.12) ? "0" : chance(0.05) ? undefined : chance(0.05) ? 250 : chance(0.05) ? "12.5" : String(int(1, 1_000)),
          ]);
    }
    const accounts: World["accounts"] = {};
    const unreadable: string[] = [];
    for (const mint of mints) {
      const kind = next();
      if (kind < 0.78) accounts[poolOf(mint)] = pool(BigInt(int(1, 500)), chance(0.06) ? 0n : BigInt(int(1, 4_000)));
      else if (kind < 0.84) accounts[poolOf(mint)] = { garbage: true };
      else if (kind < 0.9) accounts[poolOf(mint)] = { decodeThrows: true };
      if (chance(0.25)) accounts[quoteOf(mint)] = { quoteMarker: true };
      if (chance(0.08)) unreadable.push(chance(0.8) ? poolOf(mint) : quoteOf(mint));
    }
    return {
      limiter: chance(0.03) ? "refuse" : "allow",
      session: chance(0.03)
        ? "throws"
        : chance(0.04)
          ? { refused: chance(0.5) ? 401 : 403, error: "REFUSED" }
          : { owners: Array.from({ length: int(0, 3) }, () => (chance(0.05) ? "not-a-key" : pick(wallets))) },
      launches: chance(0.03)
        ? "throws"
        : mints
            .filter(() => chance(0.6))
            .sort(() => next() - 0.5)
            .map((mint) => ({
              mint: chance(0.04) ? "0xnotakey" : mint,
              ticker: "TKR",
              ...(chance(0.1) ? { status: "LIVE" } : {}),
              ...(chance(0.08) ? { chain: "robinhood" } : {}),
            })),
      connection: chance(0.02) ? "throws" : "up",
      solUsd: chance(0.15) ? "throws" : int(20, 400) + (chance(0.5) ? 0.37 : 0),
      wallets: held,
      accounts,
      unreadable,
    };
  });
}

const RANDOM_WORLDS = 2_000;
test(
  `viewer's LP route: ${RANDOM_WORLDS} random worlds get the same answer, by the same calls, before and after the lift`,
  { skip: routeBefore === null ? `this checkout's history does not contain ${BEFORE_THE_LIFT.slice(0, 8)}` : false },
  async () => {
    assert.ok(routeBefore !== null);
    const seen = { positions: 0, unvalued: 0, empty: 0, refused: 0, threw: 0 };
    for (const [i, w] of randomWorlds(RANDOM_WORLDS, 20261219).entries()) {
      const now = await get(routeNow, w, helperNow);
      const before = await get(routeBefore, w);
      assert.deepEqual(now.outcome, before.outcome, `world ${i}: the answer changed`);
      assert.deepEqual(now.calls, before.calls, `world ${i}: the calls made, or their order, changed`);
      if ("threw" in now.outcome) seen.threw++;
      else if (now.outcome.status !== 200) seen.refused++;
      else {
        const list = (JSON.parse(now.outcome.body) as { lpPositions: { valueUsd: number | null }[] }).lpPositions;
        if (list.length === 0) seen.empty++;
        seen.positions += list.length;
        seen.unvalued += list.filter((p) => p.valueUsd === null).length;
      }
    }
    // The worlds are not all the same easy one: every kind of outcome came up, many times.
    for (const [kind, times] of Object.entries(seen)) assert.ok(times > 50, `only ${times} worlds with ${kind}`);
  }
);

// ── And on one instance that has answered before ────────────────────────────
// Every run above loads the helper fresh, so nothing it keeps in memory was
// ever there. Here one loaded copy answers every random world in turn. The
// same few launches come back with other wallets, pools, prices and failures,
// and each answer must be the answer of a copy that has answered nothing.
test(`viewer's LP route: one warm instance answers ${RANDOM_WORLDS} random worlds as a fresh one does, and derives each address once`, async () => {
  const worlds = randomWorlds(RANDOM_WORLDS, 20261219);
  /** The launch mints in these worlds that are keys: the ones an address can be derived for. */
  const launchMints = new Set(
    worlds.flatMap((w) => (w.launches === "throws" ? [] : w.launches.map((l) => l.mint))).filter((mint) => B58.test(mint))
  );
  assert.ok(launchMints.size > 1 && launchMints.size < 50, `the worlds share a few launches: ${launchMints.size}`);
  const at: Scene = { w: world(), calls: [], derivations: 0 };
  const warm = loaded(at, routeNow, helperNow);
  let positions = 0;
  for (const [i, w] of worlds.entries()) {
    at.w = w;
    at.calls = [];
    const outcome = await ask(warm);
    const fresh = await get(routeNow, w, helperNow);
    assert.deepEqual(outcome, fresh.outcome, `world ${i}: a warm instance answers differently`);
    assert.deepEqual(at.calls, fresh.calls, `world ${i}: a warm instance makes other calls, or in another order`);
    if (!("threw" in outcome) && outcome.status === 200) {
      positions += (JSON.parse(outcome.body) as { lpPositions: unknown[] }).lpPositions.length;
    }
  }
  assert.ok(positions > 500, `only ${positions} positions were listed: the worlds did not exercise the read`);
  // A launch has three addresses: its LP mint, its pool, its quote marker.
  // Over all those worlds each was derived at most once.
  assert.ok(at.derivations > 0, "the stand-in counts derivations");
  assert.ok(
    at.derivations <= 3 * launchMints.size,
    `${at.derivations} addresses were derived for ${launchMints.size} launches: they are derived again on later requests`
  );
});

// ── Where the code lives now ────────────────────────────────────────────────
/** A source as it runs: comments gone, so prose cannot satisfy a check. */
const code = (source: string) =>
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, removeComments: true },
  }).outputText;

test("the viewer's LP route keeps its limit and its session check, and reads nothing itself", () => {
  const route = code(routeNow);
  assert.match(route, /rateLimit\(`portfolio:lp:\$\{ip\}`, \{ max: 30, windowMs: 60_?000 \}\)/);
  assert.match(route, /resolvePortfolioOwners\(req\)/);
  assert.ok(route.indexOf("rateLimit(") < route.indexOf("resolvePortfolioOwners("), "the limit comes before the session read");
  assert.match(route, /readLpPositions\(\{ owners \}\)/, "the read is the shared helper's, for the session's wallets");
  assert.doesNotMatch(
    route,
    /prisma|getConnection|getMultipleAccountsInfo|getParsedTokenAccountsByOwner|decodePoolAccount|findProgramAddressSync|fetchSolUsd/,
    "the route no longer reads the database, the chain or the price itself"
  );
});

test("the shared read values a pool through lpPositionValueUsd and never by hand, and reads no session", () => {
  const helper = code(helperNow);
  assert.match(helper, /valueUsd: lpPositionValueUsd\(/);
  assert.doesNotMatch(helper.replace(/\s+/g, " "), /solReserves\s*\)\s*\/\s*1e9/, "no lamport conversion by hand");
  assert.doesNotMatch(helper, /assetUsd: (?!solUsd \?\? null)/, "a pool is priced with the SOL price or not at all");
  assert.doesNotMatch(
    helper,
    /getCurrentUser|resolvePortfolioOwners|cookies\(|searchParams|new URL\(|Request\b/,
    "whose wallets are read is the caller's decision: the helper sees no request and no session"
  );
  assert.match(readFileSync(HELPER, "utf8"), /^import "server-only";$/m);
});
