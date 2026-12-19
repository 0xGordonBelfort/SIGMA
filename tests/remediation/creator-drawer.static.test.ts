// Creator drawer (audit M1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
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
  assert.match(s, /const totalUnknown = failed \|\| \(data != null && data\.lpUsd == null\);/);
  assert.match(s, /total == null\s*\?\s*totalUnknown\s*\?\s*"—"\s*:\s*"…"/, 'an unknown total renders "—", not a load that never ends');
});
