// Verification harness for the TIERED Vault scan-in price.
//
//   npx tsx scripts/verify-vault-cost-tiers.ts
//
// The scan route itself needs an authenticated session, which this environment cannot create,
// so instead we exercise the REAL function that produces the charged number —
// vaultChargeForBadges() from src/lib/diamonds/vault.ts — over the badge arrays that
// src/lib/badges.ts actually emits for each entitlement combination, with and without MAXX AI.
// resolveVaultCharge() (server/vaultCost.ts) does nothing but
// `getBadgesForUser + getMaxAiAccess → vaultChargeForBadges(...)` (asserted at the bottom), so
// proving this function proves the price the server charges.
//
// The prices are the founder's of 2026-12-27: "It's 2000 to scan. And we should give breaks to
// users. Like 1500 per scan for Matrix badge owners and 1000 to scan for Maxx ai subscribers".
// Written out here, not read from the table, so a change of the table fails this until it is
// changed here too.
//
// The badge literals below are transcribed from src/lib/badges.ts:
//   ORG owner     → { kind: "ORG",          goldCheck: true }   (line ~155, $99/mo org base)
//   DELTA seat    → { kind: "DELTA" }                            (line ~174, $9/seat/mo)
//   GREEN_MATRIX  → { kind: "GREEN_MATRIX" }                     (line ~216, $18/mo personal)
//   FOUNDER       → { kind: "FOUNDER",      goldCheck: true }    (line ~141)
//   PLATFORM_DELTA→ { kind: "PLATFORM_DELTA" }                   (line ~200, founder-granted Δ)
// and the GRACE_PERIOD case is real, not hypothetical: badges.ts queries
//   kind: "GREEN_MATRIX", status: { in: ["ACTIVE", "GRACE_PERIOD"] }
// so a Matrix subscriber in grace emits exactly the same GREEN_MATRIX badge as an active one.
// The assertion at the bottom re-reads badges.ts to prove that clause still exists.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  vaultChargeForBadges,
  VAULT_COST_BY_TIER,
  VAULT_COST_MAX,
  VAULT_COST_TIER_LABEL,
  VAULT_PRIZES,
  type VaultBadgeLike,
} from "../src/lib/diamonds/vault";

const ORG: VaultBadgeLike = { kind: "ORG", goldCheck: true };
const DELTA: VaultBadgeLike = { kind: "DELTA" };
const MATRIX: VaultBadgeLike = { kind: "GREEN_MATRIX" };
const FOUNDER: VaultBadgeLike = { kind: "FOUNDER", goldCheck: true };
const PLATFORM_DELTA: VaultBadgeLike = { kind: "PLATFORM_DELTA" };

interface Case {
  name: string;
  badges: VaultBadgeLike[];
  maxxAi?: boolean;
  expectTier: string;
  expectCost: number;
}

const CASES: Case[] = [
  // ── the three prices ──
  { name: "no plan, no badge", badges: [], expectTier: "FREE", expectCost: 2000 },
  { name: "Matrix badge (ACTIVE)", badges: [MATRIX], expectTier: "MATRIX", expectCost: 1500 },
  { name: "Matrix in GRACE_PERIOD", badges: [MATRIX], expectTier: "MATRIX", expectCost: 1500 },
  { name: "MAXX AI, no badge", badges: [], maxxAi: true, expectTier: "MAXX_AI", expectCost: 1000 },
  // ── what the older plans pay ──
  { name: "gold check (old ORG owner)", badges: [ORG], expectTier: "MAXX_AI", expectCost: 1000 },
  { name: "founder (gold check)", badges: [FOUNDER], expectTier: "MAXX_AI", expectCost: 1000 },
  { name: "Delta seat", badges: [DELTA], expectTier: "DELTA", expectCost: 1500 },
  { name: "platform Δ (founder-granted)", badges: [PLATFORM_DELTA], expectTier: "DELTA", expectCost: 1500 },
  // ── more than one: the cheapest they qualify for ──
  { name: "MAXX AI + Matrix", badges: [MATRIX], maxxAi: true, expectTier: "MAXX_AI", expectCost: 1000 },
  { name: "MAXX AI + Delta", badges: [DELTA], maxxAi: true, expectTier: "MAXX_AI", expectCost: 1000 },
  { name: "Matrix + Delta", badges: [MATRIX, DELTA], expectTier: "MATRIX", expectCost: 1500 },
  { name: "gold + Delta + Matrix", badges: [ORG, DELTA, MATRIX], expectTier: "MAXX_AI", expectCost: 1000 },
  // Order must not matter — the rule is cheapest-qualifying, not first-listed.
  { name: "Delta listed BEFORE gold", badges: [DELTA, ORG], expectTier: "MAXX_AI", expectCost: 1000 },
];

let failures = 0;
const rows: string[][] = [];
for (const c of CASES) {
  const got = vaultChargeForBadges(c.badges, c.maxxAi);
  const ok = got.tier === c.expectTier && got.cost === c.expectCost;
  if (!ok) failures++;
  rows.push([
    c.name,
    [...(c.maxxAi ? ["MAXX AI"] : []), ...c.badges.map((b) => b.kind)].join(" + ") || "—",
    got.tier,
    String(got.cost),
    ok ? "PASS" : `FAIL (expected ${c.expectTier}/${c.expectCost})`,
  ]);
}

const HEAD = ["scenario", "held", "tier", "cost", "result"];
const width = HEAD.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
const line = (r: string[]) => r.map((c, i) => c.padEnd(width[i])).join("  |  ");
console.log(line(HEAD));
console.log(width.map((w) => "-".repeat(w)).join("--+--"));
for (const r of rows) console.log(line(r));

// The tier table itself, so a silently-edited price is visible in the output.
console.log("\ntier table:", JSON.stringify(VAULT_COST_BY_TIER));

// Prove GRACE_PERIOD really does emit the Matrix badge (the row above is only meaningful if
// badges.ts still grants it in grace).
const badgesSrc = readFileSync(join(__dirname, "..", "src", "lib", "badges.ts"), "utf8");
const graceGranted = /status:\s*\{\s*in:\s*\[\s*"ACTIVE",\s*"GRACE_PERIOD"\s*\]\s*\}/.test(badgesSrc);
console.log(
  `badges.ts grants GREEN_MATRIX in GRACE_PERIOD: ${graceGranted ? "YES" : "NO"} ` +
    `→ a grace-period Matrix subscriber ${graceGranted ? "DOES" : "does NOT"} get the Matrix price`
);
if (!graceGranted) failures++;

function check(what: string, ok: boolean) {
  console.log(`${what}: ${ok ? "YES" : "NO"}`);
  if (!ok) failures++;
}

// First match wins only while the tiers are tested in ascending price order.
check(
  "no tier is cheaper than the one tested before it",
  VAULT_COST_BY_TIER.MAXX_AI <= VAULT_COST_BY_TIER.MATRIX &&
    VAULT_COST_BY_TIER.MATRIX <= VAULT_COST_BY_TIER.DELTA &&
    VAULT_COST_BY_TIER.DELTA <= VAULT_COST_BY_TIER.FREE
);
check("a viewer nobody can place is quoted the dearest price", VAULT_COST_MAX === Math.max(...Object.values(VAULT_COST_BY_TIER)));
check("every tier says why", Object.keys(VAULT_COST_BY_TIER).every((t) => !!VAULT_COST_TIER_LABEL[t as keyof typeof VAULT_COST_BY_TIER]));

// "50% odds you get something overall", the green one most often, then the blue one, then gold.
const odds = Object.fromEntries(VAULT_PRIZES.map((p) => [p.key, p.prob]));
check("half of all scans find a diamond", Math.abs(odds.green + odds.blue + odds.gold - 0.5) < 1e-9 && odds.nothing === 0.5);
check("green is likelier than blue, and blue than gold", odds.green > odds.blue && odds.blue > odds.gold && odds.gold > 0);

// The wrapper the page and the scan route share: badges and MAXX AI, from the session's own row.
const costSrc = readFileSync(join(__dirname, "..", "src", "lib", "diamonds", "server", "vaultCost.ts"), "utf8");
check(
  "the server prices from its own badges and its own MAXX AI answer",
  /Promise\.all\(\[getBadgesForUser\(user\.id\), getMaxAiAccess\(user\)\]\)/.test(costSrc) &&
    /return vaultChargeForBadges\(badges, maxx\.unlocked\)/.test(costSrc)
);
for (const [what, path] of [
  ["the scan route charges it", ["src", "app", "api", "diamonds", "vault", "scan", "route.ts"]],
  ["the page quotes it", ["src", "app", "(app)", "diamonds", "page.tsx"]],
] as const) {
  const src = readFileSync(join(__dirname, "..", ...path), "utf8");
  check(what, /resolveVaultCharge\(user!?\)/.test(src) && !/resolveVaultCharge\((?!user!?\))/.test(src.replace(/^\s*\/\/.*$/gm, "")));
}

// Prove nothing still imports a flat vault cost constant.
const vaultSrc = readFileSync(join(__dirname, "..", "src", "lib", "diamonds", "vault.ts"), "utf8");
const flatConstGone = !/export\s+const\s+VAULT_COST\s*=/.test(vaultSrc);
console.log(`flat VAULT_COST constant removed: ${flatConstGone ? "YES" : "NO"}`);
if (!flatConstGone) failures++;

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
