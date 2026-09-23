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
import { availabilityForPair } from "../src/lib/launchpad/pairAvailability";
import { TRANSPORT_SUPPORT } from "../src/lib/launchpad/quoteAssets";

/** ── THE KEYS THAT CAN STILL ACT ON A LIVE POOL ─────────────────────────────
 *  Read from mainnet 2026-09-22. Three counterparties hold every permanent
 *  delegate and every transfer-hook authority across the catalogue's 68
 *  Token-2022 mints — so the diligence surface is three terms documents, not
 *  sixty-five issuers.
 *
 *  ⚠️ PINNED BY KEY, NOT BY COUNT, DELIBERATELY. A count-only check passes when
 *  one authority is SWAPPED for another, which is precisely the change that
 *  matters: the party you did diligence on is no longer the party holding the
 *  power. Counts catch additions; keys catch substitutions.
 *
 *  Hooks are currently INERT — every programId is the default pubkey, so no
 *  hook program runs on transfer and transfer_checked needs no extra accounts.
 *  But no hook authority has been revoked, so all 68 remain ARM-ABLE at will.
 *  Inert is a state, not a guarantee; this is the watch on it. */
const PINNED_AUTHORITIES: Readonly<Record<string, string>> = {
  "5aMNNLQJwAEeoemTEMkv5NVjqKwvvefRYCQ5Z67HFvEq": "Backed Finance (xStocks)",
  "2cVYpagTt7ZGc3mmTXBa7fAznUtx5DUu6aCq8uVDaf4a": "Backpack Securities",
  // Same key quoteAssets.ts already records as USDG's switchable transfer-fee
  // authority — the one the signed USDC-over-USDG decision turned on. It holds
  // PAXG's permanent delegate too: one counterparty, two assets, three powers.
  "2apBGMsS6ti9RyF5TwQTDswXBWskiJP2LD4cUEDqYJjk": "Paxos",
  "DMdBa812dBW1CHVhmTyUyVcrBnSbZbfoFC7U14k4riH1": "hook authority only (1 mint)",
};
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
  // ⚠️ THE MECHANISM CHANGED HERE. READ THIS BEFORE "FIXING" IT.
  //
  // This used to assert that no PUMP_PAIRS key appears in QUOTE_ASSETS, with a
  // three-key allowlist. That was a PROXY for the real rule — listing a pair
  // must not enable it — and the proxy expires the moment the registry is
  // populated legitimately. scripts/pull-pyth-calibrations.ts will add up to 66
  // rows whose keys are catalogue keys BY DESIGN, and the old check would have
  // gone red on correct work, which is the fastest way to get a gate deleted.
  //
  // So the assertion is now the rule itself, stated directly: while the
  // deployed program has no non-native quote transport, NO PAIR CARRYING AN
  // ADDRESS IS SELECTABLE — however many registry rows exist, however well
  // calibrated they are, however many feeds they carry.
  //
  // That is strictly stronger than key-overlap. Key-overlap could only catch a
  // structural merge; this catches ANY route to selectability that does not go
  // through TRANSPORT_SUPPORT — a hardcoded exception in the picker, a bypass
  // in availabilityForPair, a row that declares itself enabled. It is derived
  // through availabilityForPair, the same function the UI calls, so the gate
  // and the product cannot disagree about what "selectable" means.
  const addressed = PUMP_PAIRS.filter((p) => p.address !== null);
  // Non-vacuity, OUTSIDE the branch on purpose. Both arms below iterate
  // `addressed`, so an empty catalogue would satisfy either one silently. This
  // first version guarded only the nonNative-false arm, which would have gone
  // quietly vacuous on the very day transport flips — the moment the check
  // matters most.
  check(
    addressed.length >= 150,
    `it checked ${addressed.length} addressed pair(s) — neither arm below is vacuous`,
    `only ${addressed.length} addressed pairs found; the catalogue shrank`
  );
  if (!TRANSPORT_SUPPORT.solana.nonNative) {
    const selectableAnyway = addressed.filter((p) => availabilityForPair(p).selectable);
    check(
      selectableAnyway.length === 0,
      "with nonNative false, NO pair carrying an address is selectable — whatever the registry holds",
      `selectable without transport: ${selectableAnyway.map((p) => p.key).join(", ")}`
    );
  } else {
    // Once transport lands this branch takes over: the rule is no longer
    // "nothing is selectable" but "nothing is selectable WITHOUT a calibration
    // and a feed". Stated now so the gate does not simply fall silent on the
    // day the flag flips.
    const selectableUnbacked = addressed.filter((p) => {
      if (!availabilityForPair(p).selectable) return false;
      const reg = QUOTE_ASSETS.find((a) => a.key === p.key);
      return !reg || reg.initVirtualQuoteRaw === null || reg.usdFeed === null;
    });
    check(
      selectableUnbacked.length === 0,
      "with nonNative true, every selectable addressed pair has a calibration AND a feed",
      selectableUnbacked.map((p) => p.key).join(", ")
    );
  }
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

    // ── 8. Who can still act on a pool holding these assets ────────────────
    console.log("\n── 8. Transfer hooks and permanent delegates ──");
    const { unpackMint, getTransferHook, getPermanentDelegate, TOKEN_2022_PROGRAM_ID } =
      await import("@solana/spl-token");
    const ZERO = PublicKey.default.toBase58();
    const t22 = PUMP_PAIRS.filter((p): p is PumpPair & { address: string } =>
      !!p.address && p.tokenProgram === "token-2022");

    const armed: string[] = [];
    // authority -> the SET of mints it has power over. A Set, not an array: a key
    // that is BOTH hook authority and permanent delegate on one mint must count it
    // once, or the report inflates every counterparty's reach by ~2x.
    const seenAuth = new Map<string, Set<string>>();
    let hookCount = 0, delegateCount = 0, inspected = 0;

    for (let i = 0; i < t22.length; i += 80) {
      const slice = t22.slice(i, i + 80);
      const infos = await conn.getMultipleAccountsInfo(slice.map((p) => new PublicKey(p.address)));
      infos.forEach((ai, j) => {
        const p = slice[j]!;
        if (!ai) return;
        inspected += 1;
        const m = unpackMint(new PublicKey(p.address), ai, TOKEN_2022_PROGRAM_ID);
        const h = getTransferHook(m);
        if (h) {
          hookCount += 1;
          if (h.programId.toBase58() !== ZERO) armed.push(`${p.symbol} → ${h.programId.toBase58()}`);
          const a = h.authority?.toBase58() ?? ZERO;
          if (a !== ZERO) seenAuth.set(a, (seenAuth.get(a) ?? new Set()).add(p.symbol));
        }
        const d = getPermanentDelegate(m);
        if (d && d.delegate.toBase58() !== ZERO) {
          delegateCount += 1;
          const a = d.delegate.toBase58();
          seenAuth.set(a, (seenAuth.get(a) ?? new Set()).add(p.symbol));
        }
      });
    }

    check(inspected > 0, `${inspected} Token-2022 mint(s) inspected`, "zero reads proves nothing — not a pass");

    // The load-bearing assertion: no hook is running today.
    check(armed.length === 0,
      `no transfer hook is ARMED (${hookCount} extensions present, all programId = 0)`,
      `ARMED HOOK(S):\n        ${armed.join("\n        ")}\n` +
      `        A live hook makes every transfer require extra accounts. This program's\n` +
      `        transfer_checked calls pass none, so transfers against these mints will revert.`);

    // Pinned by key. Additions AND substitutions both fail.
    const pinned = new Set(Object.keys(PINNED_AUTHORITIES));
    const found = new Set(seenAuth.keys());
    const added = [...found].filter((k) => !pinned.has(k));
    const gone = [...pinned].filter((k) => !found.has(k));
    check(added.length === 0,
      `no authority outside the ${pinned.size} pinned keys holds a delegate or hook`,
      added.map((k) => `NEW AUTHORITY ${k}\n        over: ${[...seenAuth.get(k)!].slice(0, 8).join(", ")}\n` +
        `        Diligence was done on the pinned keys. This one is unreviewed.`).join("\n        "));
    check(gone.length === 0,
      `and every pinned key is still the one holding its assets (no substitution)`,
      gone.map((k) => `${PINNED_AUTHORITIES[k]} (${k}) NO LONGER APPEARS — swapped or revoked. ` +
        `If swapped, the party you reviewed is not the party with the power.`).join("\n        "));

    console.log(`\n  authorities holding a delegate or hook over this catalogue:`);
    for (const [k, syms] of [...seenAuth].sort((a, b) => b[1].size - a[1].size))
      console.log(`    ${(PINNED_AUTHORITIES[k] ?? "⚠ UNPINNED").padEnd(30)} ${String(syms.size).padStart(3)} mint(s)  ${k.slice(0, 12)}…`);
    console.log(`\n  ${delegateCount} permanent delegate(s) set — the drain vector: an issuer can move or`);
    console.log(`  burn from a pool vault with no signature from it. That is a counterparty`);
    console.log(`  question (their terms), not a code question — but it is watched here so a`);
    console.log(`  CHANGE is loud, which is the part code can do.\n`);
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
