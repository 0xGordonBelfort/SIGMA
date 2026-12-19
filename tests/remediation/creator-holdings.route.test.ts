// Creator holdings route (M1): what one mint costs, and what is never kept.
//
// The route's own source is transpiled and run here with every import replaced
// by a stand-in and with its own clock, so nothing real is loaded: no database
// client, no RPC client, no network. An import this file has no stand-in for
// fails the test instead of loading the real module.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as vm from "node:vm";
import * as ts from "typescript";

const ROUTE = "src/app/api/launchpad/[mint]/creator-holdings/route.ts";
const MINT_PARAM = "src/lib/launchpad/mintParam.ts";

type RouteModule = {
  GET: (req: Request, ctx: { params: Promise<{ mint: string }> }) => Promise<Response>;
};
/** The fields of the route's JSON answers that the checks below read. */
type Body = {
  creator?: string | null;
  tokens?: { mint: string }[];
  error?: string;
  evmHoldingsUnsupported?: boolean;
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
  /** What the route wrote to the server log. */
  const logged: string[] = [];
  const world = {
    rows: [] as Row[],
    held: {} as Record<string, { mint: string; uiAmount: number }[]>,
    chain: "up" as "up" | "down",
    database: "up" as "up" | "down",
    clock: 1_000_000,
  };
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
    },
    () => world.clock,
    (...line) => logged.push(line.map(String).join(" "))
  );
  /** One GET, as a caller sees it. The query string is whatever the caller likes. */
  const get = async (mint: string, query = "") => {
    const req = new Request(`http://localhost/api/launchpad/${mint}/creator-holdings${query}`);
    const res = await route.GET(req, { params: Promise.resolve({ mint }) });
    return {
      status: res.status,
      cacheControl: res.headers.get("cache-control") ?? "",
      body: (await res.json()) as Body,
    };
  };
  /** What the stand-ins were asked since the last call of this. */
  const cost = () => {
    const seen = { ...calls };
    calls.lookups = calls.chainReads = calls.rowReads = 0;
    return seen;
  };
  return { world, get, cost, logged };
}

const CREATOR = id("Creator");
const MINT_A = id("MintA");
const MINT_B = id("MintB");
/** One read of one mint: the launch row, both token programs, the held launches' rows. */
const ONE_READ = { lookups: 1, chainReads: 2, rowReads: 1 };
const NOTHING = { lookups: 0, chainReads: 0, rowReads: 0 };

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
