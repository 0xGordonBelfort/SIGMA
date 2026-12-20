// Creator drawer (audit M1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import * as vm from "node:vm";
import * as ts from "typescript";
const ROUTE = "src/app/api/launchpad/[mint]/creator-holdings/route.ts";
test("public creator-holdings route exists and is scoped to the launch row", () => {
  assert.ok(existsSync(ROUTE));
  const s = readFileSync(ROUTE, "utf8");
  assert.match(s, /creatorAddress/); assert.doesNotMatch(s, /searchParams\.get\("owner"\)/);
  assert.doesNotMatch(s, /resolvePortfolioOwners|getCurrentUser/); assert.match(s, /evmHoldingsUnsupported/);
  // A by-mint route keeps no address pattern of its own: the path param goes
  // through the shared guard and the creator's wallet through the shared test.
  assert.match(s, /isValidMintParam\(mint\)/); assert.match(s, /isValidSolana\(creator\)/);
  assert.doesNotMatch(s, /1-9A-HJ-NP-Za-km-z/, "a base58 pattern of the route's own");
});
test("private portfolio protection unchanged", () => {
  assert.match(readFileSync("src/lib/portfolio/owners.ts", "utf8"), /OWNER_NOT_YOURS/);
});
test("drawer reads creator-holdings, not the private portfolio", () => {
  const s = readFileSync("src/components/dock/DockSemiExpanded.tsx", "utf8");
  assert.match(s, /creator-holdings/); assert.doesNotMatch(s, /\/api\/portfolio\/holdings\?owner=/);
  // Nor the viewer's own LP route: both answer for the signed-in account only,
  // so neither may be asked about somebody else's wallet.
  assert.doesNotMatch(s, /\/api\/portfolio\/\w+\?owner=/, "a viewer-only portfolio route is asked about another wallet");
});

// ── Added with the M1 review: what the route and the drawer have to keep ────
/** The route as tsx runs it: comments gone, so prose cannot satisfy a check. */
const routeCode = () =>
  ts.transpileModule(readFileSync(ROUTE, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, removeComments: true },
  }).outputText;

test("the route's subject comes from the path and the launch row, never from the query or a session", () => {
  const s = routeCode();
  assert.doesNotMatch(s, /searchParams|new URL\(/, "no query string is read");
  assert.doesNotMatch(s, /cookies\(|createServerClient|supabase|getCurrentUser|resolvePortfolioOwners/, "no session is read");
  assert.match(s, /isValidMintParam\(mint\)/, "the path param goes through the shared guard");
  assert.match(s, /normalizeMintParam\(/, "a checksummed 0x address is looked up in its stored form");
});

test("the LP leg reads no wallet of its own: it is given the balances the route has read", () => {
  const s = routeCode();
  assert.match(s, /readLpPositions\(\{ balances, maxPools: MAX_LP_POOLS \}\)/, "the creator's balances, and a ceiling on the pools");
  assert.doesNotMatch(s, /owners\s*:/, "no list of wallets is built here: the subject stays the launch row's creator");
  // A pool's LP mint and LP accounts sit under the pool's own token program
  // (Token-2022 for a Token-2022 launch, the classic program for an older
  // one), so the leg is given the accounts of BOTH reads, never one of them.
  assert.match(s, /\[TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID\]\.map\(/, "the wallet is read under both token programs");
  assert.match(s, /tokenAccounts = results\.flatMap\(\(r\) => r\.value\);/, "the LP leg gets the accounts of both reads");
  assert.doesNotMatch(s, /results\[\d+\]/, "one program's read is singled out");
  // One place builds the answer that carries the LP field, and it is where
  // keeping is decided: kept only when no part is unknown.
  assert.equal([...s.matchAll(/lpPositions:/g)].length, 1);
  assert.match(s, /\{ creator, tokens, lpPositions: lp\.positions \},\s*\{ headers: lp\.complete \? CACHE : NO_STORE \}/);
});

test("only a success is cached; every refusal and failure says no-store", () => {
  const s = routeCode();
  const statuses = new Set([...s.matchAll(/status:\s*(\d{3})/g)].map((m) => m[1]));
  for (const code of ["400", "404", "500", "502"]) assert.ok(statuses.has(code), `the ${code} answer was found`);
  assert.doesNotMatch(s, /status:\s*\d{3}(?!,\s*headers:\s*NO_STORE)/, "an error response without no-store");
  assert.match(s, /NO_STORE\s*=\s*\{\s*"cache-control":\s*"no-store"\s*\}/);
  assert.match(s, /CACHE\s*=\s*\{\s*"cache-control":\s*"public, s-maxage=\d+, stale-while-revalidate=\d+"\s*\}/);
});

test("a withheld price or 24h move is flagged, never turned into a zero", () => {
  const s = routeCode();
  // The shape scripts/verify-usd-surfaces.mjs §11 refuses on a new surface.
  assert.doesNotMatch(
    s,
    /\?\s*Number\(\s*[\w.]*\b(lastPriceUsd|marketCapUsd|volume24hUsd|change24hPct)\b[^)]*\)\s*:\s*0/,
    "a withheld USD column is coerced to 0"
  );
  assert.match(s, /unpriced: true/);
  assert.match(s, /change24hUnknown: true/);
});

test("drawer: an LP leg that cannot be read is unknown, and the total says so", () => {
  const s = readFileSync("src/components/dock/DockSemiExpanded.tsx", "utf8");
  // The leg is a figure only for a list. What it answers for each kind of
  // read is run further down, with the holdings leg it shares a request with.
  assert.match(
    s,
    /const rows = j\?\.lpPositions;\s*if \(!Array\.isArray\(rows\)\) return null;/,
    "no list from the route is unknown, not 0"
  );
  assert.match(
    s,
    /const totalUnknown =\s*failed \|\| \(data != null && \(data\.lpUsd == null \|\| tokensUsd == null\)\);/,
    "an unknown LP leg or an unknown tokens figure makes the total unknown"
  );
  assert.match(s, /total == null\s*\?\s*totalUnknown\s*\?\s*"—"\s*:\s*"…"/, 'an unknown total renders "—", not a load that never ends');
});

// ── Added with the M1 fix pass: a holdings read that fails is not an empty wallet ──
const DRAWER = "src/components/dock/DockSemiExpanded.tsx";

/**
 * The drawer's two money legs (holdings and LP), cut out of the component with
 * the one request they share and the `safe` wrapper they run in, and run here
 * against a stand-in fetch. Nothing else of the component is loaded and no
 * request leaves this process. `got` is the holdings leg, `lp` the LP leg.
 */
function moneyLegs(): (
  fetchStandIn: () => Promise<unknown>,
  walletOk?: boolean
) => Promise<{ got: unknown; lp: unknown; asked: string[] }> {
  const s = readFileSync(DRAWER, "utf8");
  const safeAt = s.indexOf("const safe = async <T,>(");
  const safeEnd = s.indexOf("const launchesByMint", safeAt);
  const readAt = s.indexOf("const creatorRead = safe<", safeEnd);
  const legsIntro = s.indexOf("const [rawHoldings, lpUsd, liquid, markets, listings] =", readAt);
  const legsAt = s.indexOf("await Promise.all([", legsIntro);
  const thirdLegAt = s.indexOf("safe(async () => {", legsAt);
  assert.ok(
    safeAt > 0 && safeEnd > safeAt && readAt > safeEnd && legsIntro > readAt && legsAt > legsIntro && thirdLegAt > legsAt,
    "the shared read and the two money legs were found in the drawer"
  );
  const read = s.slice(readAt, legsIntro);
  const legs = s.slice(legsAt + "await Promise.all([".length, thirdLegAt);
  assert.match(read, /creator-holdings/, "the one request is the launch's own route");
  assert.equal(legs.match(/await creatorRead;/g)?.length, 2, "both money legs wait for that one request");
  assert.doesNotMatch(legs, /fetch\(/, "and neither makes a request of its own");
  const js = ts.transpileModule(`${s.slice(safeAt, safeEnd)}\n${read}\nreturn Promise.all([${legs}]);`, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const body = vm.compileFunction(`return (async () => {\n${js}\n})();`, ["fetch", "walletOk", "l"]);
  return async (fetchStandIn, walletOk = true) => {
    const asked: string[] = [];
    const [got, lp] = (await body((url: string) => (asked.push(url), fetchStandIn()), walletOk, {
      mint: "MintOfTheLaunch",
    })) as [unknown, unknown];
    return { got, lp, asked };
  };
}
/** A stand-in answer: a status, and a JSON body (none = the body is not JSON). */
const responds = (status: number, body?: unknown) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => {
    if (body === undefined) throw new SyntaxError("not JSON");
    return body;
  },
});

test("drawer: a holdings read that cannot be answered is unknown, never an empty wallet", async () => {
  const run = moneyLegs();
  const row = { mint: "MintOfTheLaunch", ticker: "TKR", valueUsd: 5 };

  // Real answers stay what they are, and the read is the launch's own route.
  const held = await run(responds(200, { creator: "C", tokens: [row] }));
  assert.deepEqual(held.got, [row]);
  assert.deepEqual(held.asked, ["/api/launchpad/MintOfTheLaunch/creator-holdings"]);
  assert.deepEqual((await run(responds(200, { creator: "C", tokens: [] }))).got, [], "an empty wallet is a real answer");

  // Everything else is unknown (null). An empty list here would print the
  // empty-wallet sentence and a tokens figure of $0.
  const unknown: [string, () => Promise<unknown>][] = [
    ["400", responds(400, { error: "BAD_MINT" })],
    ["404", responds(404, { error: "NOT_FOUND" })],
    ["500", responds(500, { error: "QUERY_FAILED" })],
    ["502", responds(502, { error: "RPC_FAILED" })],
    ["a request that throws", async () => { throw new TypeError("Failed to fetch"); }],
    ["a body that is not JSON", responds(200)],
    ["a body with no tokens", responds(200, {})],
    ["the route's creatorUnknown answer", responds(200, { creator: null, tokens: [], creatorUnknown: true })],
    ["the route's evmHoldingsUnsupported answer", responds(200, { creator: "0x1", tokens: [], evmHoldingsUnsupported: true })],
  ];
  for (const [what, fetchStandIn] of unknown) assert.equal((await run(fetchStandIn)).got, null, `${what} is unknown`);

  // No wallet on record: nothing is asked, and the section keeps its own sentence.
  const noWallet = await run(async () => { throw new Error("no request is expected"); }, false);
  assert.deepEqual(noWallet, { got: [], lp: 0, asked: [] });
});

test("drawer: the LP leg is the creator's positions from that same answer, and unknown without a list", async () => {
  const run = moneyLegs();
  const answer = (lpPositions?: unknown) => responds(200, { creator: "C", tokens: [], ...(lpPositions === undefined ? {} : { lpPositions }) });

  // Answered with positions: the sum, from the one request both legs share.
  const two = await run(answer([{ poolId: "A", valueUsd: 2_000 }, { poolId: "B", valueUsd: 6_400.5 }]));
  assert.equal(two.lp, 8_400.5);
  assert.deepEqual(two.asked, ["/api/launchpad/MintOfTheLaunch/creator-holdings"], "one request, not one per leg");
  // Answered empty: a creator with no LP is a real zero.
  assert.equal((await run(answer([]))).lp, 0);

  // A position the route could not value (the SOL price down, a quote pool)
  // makes the leg unknown, as it always has: never a sum that leaves it out.
  assert.equal((await run(answer([{ poolId: "A", valueUsd: 2_000 }, { poolId: "Q", valueUsd: null }]))).lp, null);

  // Unknown: the route could not read the LP, or sent no list at all.
  const unknown: [string, () => Promise<unknown>][] = [
    ["lpPositions: null", answer(null)],
    ["an answer without the field", answer()],
    ["a field that is not a list", answer({ valueUsd: 5 })],
    ["the route's creatorUnknown answer", responds(200, { creator: null, tokens: [], creatorUnknown: true })],
    ["the route's evmHoldingsUnsupported answer", responds(200, { creator: "0x1", tokens: [], evmHoldingsUnsupported: true })],
    ["429", responds(429, { error: "RATE_LIMITED" })],
    ["404", responds(404, { error: "NOT_FOUND" })],
    ["500", responds(500, { error: "QUERY_FAILED" })],
    ["502", responds(502, { error: "RPC_FAILED" })],
    ["a request that throws", async () => { throw new TypeError("Failed to fetch"); }],
    ["a body that is not JSON", responds(200)],
  ];
  for (const [what, fetchStandIn] of unknown) {
    const legs = await run(fetchStandIn);
    assert.equal(legs.lp, null, `${what} is an unknown LP leg, not $0`);
    assert.equal(legs.asked.length, 1, what);
  }

  // Each leg stands on its own: holdings that answered stay, beside an LP leg that did not.
  const row = { mint: "MintOfTheLaunch", ticker: "TKR", valueUsd: 5 };
  assert.deepEqual(await run(responds(200, { creator: "C", tokens: [row], lpPositions: null })), {
    got: [row],
    lp: null,
    asked: ["/api/launchpad/MintOfTheLaunch/creator-holdings"],
  });
});

test("drawer: an unknown holdings leg reads as a dash in the section, its count and the tokens figure", () => {
  const s = readFileSync(DRAWER, "utf8");
  assert.match(s, /holdings: DockAuditHolding\[\] \| null;/, "the data shape can say unknown");
  assert.match(s, /holdings: rawHoldings && holdings,/, "the load stores null, not the empty rows built from it");
  // The figure is the drawer's rule (auditTokensUsd), which answers null for a
  // null holdings leg. creator-drawer.holdings.test.ts runs it.
  assert.match(s, /const tokensUsd = data \? auditTokensUsd\(data\.holdings\) : null;/, "no tokens figure without a holdings answer");
  assert.match(s, /liquidUsd != null && tokensUsd != null && data\.lpUsd != null/, "and no total");
  assert.match(s, /tokens \{noWallet \|\| tokensUsd == null \? "—" : formatCompactUsd\(tokensUsd\)\}/);
  assert.match(s, /\{data \? \(data\.holdings \? data\.holdings\.length : "—"\) : "…"\}/);
  assert.match(
    s,
    /data\.holdings == null\s*\?\s*"—"\s*:\s*walletOk \|\| fixture\s*\?\s*"No Sigma token holdings on this wallet\."/,
    "the empty-wallet sentence is for a read that answered"
  );
});

// ── M4: the dock component swallows no failure without saying why ───────────
test("M4: the dock component has no empty catch, and its two best-effort writes say why", () => {
  const s = readFileSync(DRAWER, "utf8");
  // The pattern the finding is listed by. A match is reported by its line.
  assert.deepEqual(
    [...s.matchAll(/\.catch\(\(\) => \{\}\)|catch \{\s*\}/g)].map((m) => s.slice(0, m.index).split("\n").length),
    [],
    "an empty catch hides a failure without a word"
  );
  // The two it found remember a community join on this device. A storage
  // failure there is still swallowed, and each catch says why that is right.
  const remembered = [
    ...s.matchAll(
      /window\.localStorage\.setItem\(`sigma:community-joined:\$\{l\.mint\}`, "1"\);\s*\} catch \{\s*\/\* localStorage unavailable\. [^*]+\*\/\s*\}/g
    ),
  ];
  assert.equal(remembered.length, 2, "both writes of the remembered join keep their catch and its reason");
});

// ── The community chat's Join: a press that failed says so ──────────────────
test("the dock's Join says so when the join was not taken, and shows the gate when it was refused by it", () => {
  const code = ts.transpileModule(readFileSync(DRAWER, "utf8"), {
    fileName: DRAWER,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.Preserve, removeComments: true },
  }).outputText;
  const from = code.indexOf("const joinCommunity = useCallback(async () => {");
  assert.ok(from >= 0, "the join handler is where it was");
  const join = code.slice(from, code.indexOf("}, [l.mint, joinBusy, chatIsFixture, demo]);", from));
  // A 403 is the gate: the wall is shown, and no toast is needed on top of it.
  assert.match(join, /if \(res\.status === 403\) \{\s*setRealGateBlocked\(true\);\s*return false;\s*\}/);
  // Every other way out that is not a join tells the reader, in the sentence
  // the community page already uses.
  const said = 'flashItemToast("Couldn\'t join. Try again.");';
  assert.equal(join.split(said).length - 1, 2, "once for an answer that was not a join, once for no answer");
  const silent = [...join.matchAll(/return false;/g)].filter((m) => {
    const before = join.slice(0, m.index).trimEnd();
    return !before.endsWith(said) && !before.endsWith("setRealGateBlocked(true);") && !before.endsWith("if (joinBusy)");
  });
  assert.deepEqual(silent.map((m) => join.slice(0, m.index).split("\n").length), [], "a way out of the join that says nothing");
});
