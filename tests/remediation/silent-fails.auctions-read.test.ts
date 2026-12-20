// Failures that are shown (M4): the auctions board's read.
//
// The Diamonds marketplace rail says so when its read of GET /api/auctions
// fails. But the read behind that route caught its own database failure and
// answered an empty list (or the demo seed), so the route answered 200 and the
// rail never heard of it: "could not load" read as "no auctions".
//
// The read now reports whether it answered, the route passes that on as
// `error` beside the rows, and the rail treats it as a failed read. The route
// and the read are run here from their sources on stand-ins: no database, no
// session, no network. An import this file has no stand-in for fails the test.
//
//   npx tsx --test tests/remediation/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as vm from "node:vm";
import * as ts from "typescript";
import * as zod from "zod";

const ROUTE = "src/app/api/auctions/route.ts";
const READ = "src/lib/auctions/getAuctions.ts";
const UNITS = "src/lib/auctions/clientUnits.ts";

/** Runs one TypeScript module from its source with the given imports. */
function load<T>(file: string, imports: Record<string, unknown>, log: (...line: unknown[]) => void = () => {}): T {
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  const requireStandIn = (name: string) => {
    assert.ok(name in imports, `${file} imports "${name}", which this test has no stand-in for`);
    return imports[name];
  };
  vm.compileFunction(js, ["require", "module", "exports", "console"], { filename: file })(requireStandIn, mod, mod.exports, {
    warn: log,
    error: log,
  });
  return mod.exports as T;
}

/** A LIVE auction row as the board's query returns it. */
const row = (id: string) => ({
  id,
  kind: "NFT",
  title: `Lot ${id}`,
  imageUrl: null,
  glyph: "◆",
  tier: null,
  currency: "DIAMONDS",
  startPrice: 100n,
  minIncrement: 10n,
  reservePrice: null,
  currentBid: 250n,
  bidCount: 3,
  endsAt: new Date("2030-01-01T00:00:00.000Z"),
  status: "LIVE",
  odds: null,
  sellerUserId: "seller-1",
  assetId: null,
  seller: { id: "seller-1", username: "seller", displayName: "Seller", avatarUrl: null },
  bids: [{ bidder: { username: "bidder" } }],
});
const SEED = [{ id: "demo-auction-1" }, { id: "demo-auction-2" }];

type Answer = { auctions: { id: string }[]; won: unknown[]; error?: string };

/** The route and the read behind it, on a database that can be told to fail. */
function harness() {
  const world = {
    board: [] as ReturnType<typeof row>[] | "throws",
    demo: false,
    /** The viewer's settled wins come from a second query, which has its own catch. */
    wins: "none" as "none" | "throws",
  };
  const logged: string[] = [];
  const prisma = {
    auction: {
      findMany: async (args: { where: { status?: unknown } }) => {
        // The board asks for LIVE rows; the wins query asks for a set of statuses.
        if (args.where.status === "LIVE") {
          if (world.board === "throws") throw new Error("database is down");
          return world.board;
        }
        if (world.wins === "throws") throw new Error("database is down");
        return [];
      },
    },
  };
  const read = load<Record<string, unknown>>(
    READ,
    {
      "server-only": {},
      "@/lib/prisma": { prisma },
      "./demo": { demoAuctions: () => SEED },
      "@/lib/badges": { getBadgesForUsers: async () => new Map() },
      "./clientUnits": load(UNITS, {}),
    },
    (...line) => logged.push(line.map(String).join(" "))
  );
  const json = (body: unknown, init?: { status?: number }) =>
    new Response(JSON.stringify(body), { status: init?.status ?? 200, headers: { "content-type": "application/json" } });
  const route = load<{ GET: () => Promise<Response> }>(ROUTE, {
    "next/server": { NextResponse: { json } },
    zod,
    "@/lib/auth": { requireUser: async () => ({ id: "viewer" }), getCurrentUser: async () => ({ id: "viewer" }) },
    "@/lib/prisma": { prisma },
    "@/lib/rateLimit": { rateLimit: async () => ({ ok: true }), rateLimited: () => json({ error: "RATE_LIMITED" }, { status: 429 }) },
    "@/lib/admin": { isAdminUser: () => false },
    "@/lib/bagwork/entitlement": { canPostBounty: async () => ({ ok: false }) },
    "@/lib/auctions/getAuctions": read,
    "@/lib/demoModeServer": { getDemoMode: async () => world.demo },
  });
  const get = async () => {
    const res = await route.GET();
    return { status: res.status, body: (await res.json()) as Answer };
  };
  return { world, get, logged, read };
}

test("auctions route: a board that was read carries no error, with rows and without", async () => {
  const { world, get, logged } = harness();
  world.board = [row("a1"), row("a2")];
  const withRows = await get();
  assert.equal(withRows.status, 200);
  assert.deepEqual(Object.keys(withRows.body), ["auctions", "won"]);
  assert.deepEqual(withRows.body.auctions.map((a) => a.id), ["a1", "a2"]);

  // An empty board is a real answer: no auctions, and nothing went wrong.
  world.board = [];
  const empty = await get();
  assert.deepEqual(empty.body, { auctions: [], won: [] });

  // The demo switch seeds an empty board. That is still a board that was read.
  world.demo = true;
  const seeded = await get();
  assert.deepEqual(Object.keys(seeded.body), ["auctions", "won"]);
  assert.deepEqual(seeded.body.auctions, SEED);
  assert.deepEqual(logged, []);
});

test("auctions route: a board that could not be read says so beside whatever rows it sends", async () => {
  const { world, get, logged } = harness();
  world.board = "throws";
  const failed = await get();
  // Still 200: a reader that only wants the rows gets a list, as before.
  assert.equal(failed.status, 200);
  assert.deepEqual(failed.body, { auctions: [], won: [], error: "READ_FAILED" });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /getAuctions failed: database is down/);

  // With the demo switch on the seed is sent, and it is still not the board.
  world.demo = true;
  const seeded = await get();
  assert.deepEqual(seeded.body, { auctions: SEED, won: [], error: "READ_FAILED" });

  // The database comes back: the error goes away with it.
  world.board = [row("a1")];
  const back = await get();
  assert.deepEqual(Object.keys(back.body), ["auctions", "won"]);
  assert.deepEqual(back.body.auctions.map((a) => a.id), ["a1"]);
});

test("auctions route: the error is about the board only, not the viewer's settled wins", async () => {
  const { world, get } = harness();
  world.board = [row("a1")];
  world.wins = "throws";
  const answer = await get();
  assert.deepEqual(Object.keys(answer.body), ["auctions", "won"], "the wins list has its own empty fallback, as before");
  assert.deepEqual(answer.body.won, []);
});

test("auctions read: getAuctions still returns the rows alone, for callers with no use for the difference", async () => {
  const { world, read } = harness();
  const getAuctions = read.getAuctions as (viewerId: string | null, demo: boolean) => Promise<{ id: string }[]>;
  const readAuctions = read.readAuctions as (
    viewerId: string | null,
    demo: boolean
  ) => Promise<{ auctions: { id: string }[]; failed: boolean }>;
  world.board = [row("a1")];
  assert.deepEqual((await getAuctions(null, false)).map((a) => a.id), ["a1"]);
  assert.equal((await readAuctions(null, false)).failed, false);
  world.board = "throws";
  assert.deepEqual(await getAuctions(null, false), []);
  assert.deepEqual(await getAuctions(null, true), SEED);
  assert.deepEqual(await readAuctions(null, false), { auctions: [], failed: true });
  assert.deepEqual(await readAuctions(null, true), { auctions: SEED, failed: true });
});

test("the marketplace rail reads `error` beside the rows as a failed read", () => {
  const s = ts.transpileModule(readFileSync("src/components/collections/DiamondsMarketplaceLanding.tsx", "utf8"), {
    fileName: "DiamondsMarketplaceLanding.tsx",
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.Preserve, removeComments: true },
  }).outputText;
  const at = s.indexOf('fetch("/api/auctions")');
  assert.ok(at >= 0);
  const read = s.slice(at, at + 900);
  // The failure is decided before any row is taken from the answer.
  const failure = read.indexOf('if (!d?.auctions || typeof d.error === "string") {');
  assert.ok(failure >= 0, "a list sent beside `error` is a failed read");
  assert.ok(failure < read.indexOf("setARows(d.auctions);"), "and its rows are not put on the rail as the board");
  assert.ok(failure < read.indexOf("setARowsError(false);"), "nor does it clear an earlier failure");
});
