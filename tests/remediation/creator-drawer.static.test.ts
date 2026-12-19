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
});
test("private portfolio protection unchanged", () => {
  assert.match(readFileSync("src/lib/portfolio/owners.ts", "utf8"), /OWNER_NOT_YOURS/);
});
test("drawer reads creator-holdings, not the private portfolio", () => {
  const s = readFileSync("src/components/dock/DockSemiExpanded.tsx", "utf8");
  assert.match(s, /creator-holdings/); assert.doesNotMatch(s, /\/api\/portfolio\/holdings\?owner=/);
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
  // The fetch itself, not the mention of the route in the component's notes.
  const at = s.indexOf("/api/portfolio/lp?owner=${");
  assert.ok(at > 0, "the LP fetch was found");
  const lp = s.slice(at);
  assert.match(lp.slice(0, 900), /if \(!r\.ok\) return null;/, "a refused LP read is unknown, not 0");
  assert.match(lp.slice(0, 1600), /\}, null\),/, "and so is one that threw");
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
 * The drawer's holdings leg, cut out of the component with the `safe` wrapper
 * it runs in, and run here against a stand-in fetch. Nothing else of the
 * component is loaded and no request leaves this process.
 */
function holdingsLeg(): (fetchStandIn: () => Promise<unknown>, walletOk?: boolean) => Promise<{ got: unknown; asked: string[] }> {
  const s = readFileSync(DRAWER, "utf8");
  const safeAt = s.indexOf("const safe = async <T,>(");
  const safeEnd = s.indexOf("const launchesByMint", safeAt);
  const legsAt = s.indexOf("await Promise.all([", s.indexOf("const [rawHoldings, lpUsd, liquid, markets, listings] ="));
  const lpAt = s.indexOf("safe<number | null>(async () => {", legsAt);
  assert.ok(safeAt > 0 && safeEnd > safeAt && legsAt > safeEnd && lpAt > legsAt, "the holdings leg was found in the drawer");
  const leg = s.slice(legsAt + "await Promise.all([".length, lpAt).trim().replace(/,\s*$/, "");
  assert.match(leg, /creator-holdings/, "the first leg of the load is the holdings read");
  const js = ts.transpileModule(`${s.slice(safeAt, safeEnd)}\nreturn (${leg});`, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const body = vm.compileFunction(`return (async () => {\n${js}\n})();`, ["fetch", "walletOk", "l"]);
  return async (fetchStandIn, walletOk = true) => {
    const asked: string[] = [];
    const got = await body((url: string) => (asked.push(url), fetchStandIn()), walletOk, { mint: "MintOfTheLaunch" });
    return { got, asked };
  };
}

test("drawer: a holdings read that cannot be answered is unknown, never an empty wallet", async () => {
  const run = holdingsLeg();
  const responds = (status: number, body?: unknown) => async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError("not JSON");
      return body;
    },
  });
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
  assert.deepEqual(noWallet, { got: [], asked: [] });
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
