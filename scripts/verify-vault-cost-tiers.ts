// Verification harness for the TIERED Vault scan-in price.
//
//   npx tsx scripts/verify-vault-cost-tiers.ts
//
// The scan route itself needs an authenticated session, which this environment cannot create,
// so instead we exercise the REAL function that produces the charged number —
// vaultChargeForBadges() from src/lib/diamonds/vault.ts — over the badge arrays that
// src/lib/badges.ts actually emits for each entitlement combination. resolveVaultCharge()
// (server/vaultCost.ts) does nothing but `getBadgesForUser(userId) → vaultChargeForBadges(...)`,
// so proving this function proves the price the server charges.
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
  expectTier: string;
  expectCost: number;
}

const CASES: Case[] = [
  // ── the seven the brief asks for ──
  { name: "gold-check only (ORG owner)", badges: [ORG], expectTier: "GOLD_CHECK", expectCost: 500 },
  { name: "Delta only", badges: [DELTA], expectTier: "DELTA_OR_MATRIX", expectCost: 1000 },
  { name: "Matrix only (ACTIVE)", badges: [MATRIX], expectTier: "DELTA_OR_MATRIX", expectCost: 1000 },
  { name: "gold + Delta", badges: [ORG, DELTA], expectTier: "GOLD_CHECK", expectCost: 500 },
  { name: "Matrix + Delta", badges: [MATRIX, DELTA], expectTier: "DELTA_OR_MATRIX", expectCost: 1000 },
  { name: "none (no subscription)", badges: [], expectTier: "FREE", expectCost: 2000 },
  { name: "Matrix in GRACE_PERIOD", badges: [MATRIX], expectTier: "DELTA_OR_MATRIX", expectCost: 1000 },
  // ── extra combinations the tier rule has to survive ──
  { name: "gold + Matrix", badges: [ORG, MATRIX], expectTier: "GOLD_CHECK", expectCost: 500 },
  { name: "gold + Delta + Matrix", badges: [ORG, DELTA, MATRIX], expectTier: "GOLD_CHECK", expectCost: 500 },
  { name: "founder (gold check)", badges: [FOUNDER], expectTier: "GOLD_CHECK", expectCost: 500 },
  { name: "platform Δ (founder-granted)", badges: [PLATFORM_DELTA], expectTier: "DELTA_OR_MATRIX", expectCost: 1000 },
  // Order must not matter — the rule is cheapest-qualifying, not first-listed.
  { name: "Delta listed BEFORE gold", badges: [DELTA, ORG], expectTier: "GOLD_CHECK", expectCost: 500 },
];

let failures = 0;
const rows: string[][] = [];
for (const c of CASES) {
  const got = vaultChargeForBadges(c.badges);
  const ok = got.tier === c.expectTier && got.cost === c.expectCost;
  if (!ok) failures++;
  rows.push([
    c.name,
    c.badges.map((b) => b.kind).join(" + ") || "—",
    got.tier,
    String(got.cost),
    ok ? "PASS" : `FAIL (expected ${c.expectTier}/${c.expectCost})`,
  ]);
}

const HEAD = ["scenario", "badges held", "tier", "cost", "result"];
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
    `→ a grace-period Matrix subscriber ${graceGranted ? "DOES" : "does NOT"} get the 1,000 rate`
);
if (!graceGranted) failures++;

// Prove nothing still imports a flat vault cost constant.
const vaultSrc = readFileSync(join(__dirname, "..", "src", "lib", "diamonds", "vault.ts"), "utf8");
const flatConstGone = !/export\s+const\s+VAULT_COST\s*=/.test(vaultSrc);
console.log(`flat VAULT_COST constant removed: ${flatConstGone ? "YES" : "NO"}`);
if (!flatConstGone) failures++;

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
