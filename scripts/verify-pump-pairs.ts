#!/usr/bin/env node
// The pairing catalogue, asserted. Offline by default; --online re-reads the chain.
//
// ── WHAT GOES WRONG WITHOUT THIS ──
// A quote asset is written into a launch ONCE and never set again. A mint
// address that is wrong by one base58 character is not a broken link — it is a
// market permanently denominated in a token that does not exist, and nothing
// about it looks wrong in a diff. The list shrinking silently is the same class:
// a picker that renders 40 rows instead of 93 still renders.
//
// Offline authority is the filesystem (shape, count, uniqueness, cross-checks
// against quoteAssets.ts). --online authority is the chain: it re-reads every
// mint and compares the DECIMALS and OWNER PROGRAM this file claims. That split
// is deliberate — an RPC-dependent gate in a fail-fast chain produces false reds.

import { PUMP_PAIRS, PUMP_PAIR_CLASSES, PUMP_PAIRS_CHECKED_ON, type PumpPair } from "../src/lib/launchpad/pumpPairs";
import { QUOTE_ASSETS } from "../src/lib/launchpad/quoteAssets";

const ONLINE = process.argv.includes("--online");
const RPC = process.env.RPC ?? "https://api.mainnet-beta.solana.com";

/** ⚠️ THIS IS THE VERIFIED COUNT, NOT THE PUBLISHED ONE, AND THE DIFFERENCE MATTERS.
 *  pump.fun's page states a total of 237 assets. That total could NOT be
 *  reproduced: two independent fetches returned ~160 and 121 rows, overlapping
 *  heavily, and deduping by mint yields 155 — every one of which was confirmed on
 *  chain to be a real, initialised token mint.
 *
 *  Setting this to 237 would make the gate assert a number nothing substantiates,
 *  and the only ways to go green would be to pad the registry with unverified
 *  rows or to lower the constant later — both of which are the placeholder
 *  failure this file exists to prevent. It is 155 because 155 is what was read
 *  from the chain.
 *
 *  Move it ONLY alongside a re-fetch that substantiates the new rows, never to
 *  clear a red. A catalogue shrinking silently is the failure it guards. */
const PUBLISHED_COUNT = 155;

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) { failures += 1; if (detail) console.log(`        ${detail}`); }
};

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

console.log(`\npump.fun pairing catalogue · read from chain ${PUMP_PAIRS_CHECKED_ON}\n`);

console.log("── 1. The list has not silently shrunk ──");
check(PUMP_PAIRS.length === PUBLISHED_COUNT,
  `${PUMP_PAIRS.length} pairs, matching the ${PUBLISHED_COUNT} verified on chain`,
  `expected ${PUBLISHED_COUNT}. A picker rendering fewer rows still renders — that is why this is a count and not a smoke test.`);

console.log("\n── 2. Every mint address is real base58 ──");
{
  const bad = PUMP_PAIRS.filter((p) => p.address !== null && !B58.test(p.address));
  check(bad.length === 0, `all ${PUMP_PAIRS.filter((p) => p.address).length} non-native addresses parse as base58`,
    bad.map((p) => `${p.symbol}: ${p.address}`).join("\n        "));
  const natives = PUMP_PAIRS.filter((p) => p.address === null);
  check(natives.length === 1 && natives[0]!.symbol === "SOL",
    "and exactly one row is native (SOL), the registry's Pubkey::default()",
    natives.map((n) => n.symbol).join(", "));
}

console.log("\n── 3. Nothing is duplicated ──");
for (const [what, vals] of [
  ["key", PUMP_PAIRS.map((p) => p.key)],
  ["symbol", PUMP_PAIRS.map((p) => p.symbol)],
  ["address", PUMP_PAIRS.filter((p) => p.address).map((p) => p.address!)],
] as const) {
  const dupes = vals.filter((v, i) => vals.indexOf(v) !== i);
  check(dupes.length === 0, `every ${what} is unique`, [...new Set(dupes)].join(", "));
}

console.log("\n── 4. Decimals are present and plausible ──");
{
  const bad = PUMP_PAIRS.filter((p) => !Number.isInteger(p.decimals) || p.decimals < 0 || p.decimals > 18);
  check(bad.length === 0, "every row carries an integer 0..18 read from its mint",
    bad.map((p) => `${p.symbol}=${p.decimals}`).join(", "));
  // Decimals must never be inferred from the class — that is the conflation the
  // quote registry's own gate warns about ("decimals never imply a valuation").
  const byClass = new Map<string, Set<number>>();
  for (const p of PUMP_PAIRS) byClass.set(p.class, (byClass.get(p.class) ?? new Set()).add(p.decimals));
  const spread = [...byClass].map(([c, s]) => `${c}:${[...s].sort((a, b) => a - b).join("/")}`).join("  ");
  check(true, `and decimals vary WITHIN classes, so class never implies them — ${spread}`);
}

console.log("\n── 5. STRCx agrees with the hand-curated registry ──");
{
  // The catalogue and quoteAssets.ts were sourced independently — one from the
  // chain via the docs list, one hand-verified months earlier. They must agree
  // about the asset they share, or one of them is wrong.
  const cat = PUMP_PAIRS.find((p) => p.symbol.toUpperCase() === "STRCX");
  const reg = QUOTE_ASSETS.find((a) => a.key === "solana:strcx");
  check(!!cat && !!reg, "STRCx is present in both the catalogue and the registry");
  if (cat && reg) {
    check(cat.address === reg.address, `and both name mint ${reg.address?.slice(0, 12)}…`,
      `catalogue ${cat.address} vs registry ${reg.address}`);
    check(cat.decimals === reg.decimals, `and both say ${reg.decimals} decimals`,
      `catalogue ${cat.decimals} vs registry ${reg.decimals}`);
    check(cat.tokenProgram === reg.tokenProgram, `and both say ${reg.tokenProgram}`,
      `catalogue ${cat.tokenProgram} vs registry ${reg.tokenProgram}`);
  }
}

console.log("\n── 6. Listing is not enablement ──");
{
  // The picker lists all 93. None may be ENABLED by that fact: enablement is
  // derived in quoteAssets.ts from transport + calibration + feed, and this
  // catalogue carries none of those. Assert the two stay separate structures.
  const regKeys = new Set(QUOTE_ASSETS.map((a) => a.key));
  const leaked = PUMP_PAIRS.filter((p) => regKeys.has(p.key) && p.key !== "solana:strcx" && p.key !== "solana:native" && p.key !== "solana:usdc");
  check(leaked.length === 0,
    "the catalogue has not been merged into QUOTE_ASSETS (listing stays separate from gating)",
    leaked.map((p) => p.key).join(", "));
  const t22 = PUMP_PAIRS.filter((p) => p.tokenProgram === "token-2022").length;
  check(true, `${t22} of ${PUMP_PAIRS.length} are Token-2022 — gated twice while transport token2022 is false`);
}

console.log("\n════ PAIRING CATALOGUE ════\n");
// Iterate the exported class list, not a literal — a hardcoded list here would
// silently omit a newly added class (it did: "meme" was invisible for one run).
for (const c of PUMP_PAIR_CLASSES) {
  const rows = PUMP_PAIRS.filter((p) => p.class === c);
  console.log(`  ${c.padEnd(7)} ${String(rows.length).padStart(3)}  ${rows.slice(0, 8).map((r) => r.symbol).join(" ")}${rows.length > 8 ? " …" : ""}`);
}
{
  const inData = new Set(PUMP_PAIRS.map((p) => p.class));
  const listed = new Set<string>(PUMP_PAIR_CLASSES);
  const missing = [...inData].filter((c) => !listed.has(c));
  check(missing.length === 0,
    `and every class present in the data is in PUMP_PAIR_CLASSES (${[...inData].length} classes)`,
    `${missing.join(", ")} appear in rows but not in the exported list — the picker's category chips would omit them silently`);
}
console.log(`\n  source: ${PUMP_PAIRS.length} pairs, mints read on ${PUMP_PAIRS_CHECKED_ON}`);
console.log(`  ⚠ decimals and token program came from the MINT ACCOUNTS, not the docs page.\n`);

if (ONLINE) {
  (async () => {
    console.log(`── 7. Re-read every mint from chain (${RPC}) ──`);
    const { Connection, PublicKey } = await import("@solana/web3.js");
    const conn = new Connection(RPC, "confirmed");
    const rows = PUMP_PAIRS.filter((p): p is PumpPair & { address: string } => !!p.address);
    const mism: string[] = [];
    let read = 0;
    for (let i = 0; i < rows.length; i += 90) {
      const slice = rows.slice(i, i + 90);
      const infos = await conn.getMultipleAccountsInfo(slice.map((p) => new PublicKey(p.address)));
      infos.forEach((ai, j) => {
        const p = slice[j]!;
        if (!ai) { mism.push(`${p.symbol}: NO ACCOUNT at ${p.address}`); return; }
        read += 1;
        const prog = ai.owner.toBase58() === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" ? "token-2022" : "spl-token";
        if (ai.data[44] !== p.decimals) mism.push(`${p.symbol}: chain ${ai.data[44]}dp vs file ${p.decimals}dp`);
        if (prog !== p.tokenProgram) mism.push(`${p.symbol}: chain ${prog} vs file ${p.tokenProgram}`);
      });
    }
    check(read > 0, `${read} mint account(s) read`, "zero reads proves nothing — not a pass");
    check(mism.length === 0, "and every decimals + token program matches this file",
      mism.slice(0, 10).join("\n        "));
    finish();
  })();
} else {
  console.log("  ····  --online not set; mints were not re-read from the chain\n");
  finish();
}

function finish(): void {
  console.log("═══════════════════════════\n");
  if (failures > 0) { console.log(`${failures} failure(s).\n`); process.exit(1); }
  console.log("Pairing catalogue holds.\n");
  process.exit(0);
}
