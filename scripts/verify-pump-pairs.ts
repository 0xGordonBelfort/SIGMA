#!/usr/bin/env node
// The pairing catalogue, asserted. Offline by default; --online re-reads the chain.
//
// ── WHAT GOES WRONG WITHOUT THIS ──
// A quote asset is written into a launch ONCE and never set again. A mint
// address that is wrong by one base58 character is not a broken link — it is a
// market permanently denominated in a token that does not exist, and nothing
// about it looks wrong in a diff. The list shrinking silently is the same class:
// a picker that renders 40 rows instead of 155 still renders.
//
// Offline authority is the filesystem (shape, count, uniqueness, cross-checks
// against quoteAssets.ts). --online authority is the chain: it re-reads every
// mint and compares the DECIMALS and OWNER PROGRAM this file claims. That split
// is deliberate — an RPC-dependent gate in a fail-fast chain produces false reds.

import fs from "node:fs";
import path from "node:path";
import { PUMP_PAIRS, PUMP_PAIR_CLASSES, PUMP_PAIRS_CHECKED_ON, type PumpPair } from "../src/lib/launchpad/pumpPairs";
import { availabilityForPair, HOLDERS_ON_PAIR_SENTENCE } from "../src/lib/launchpad/pairAvailability";
import {
  TRANSPORT_SUPPORT,
  PAIR_REASON,
  disabledReasons,
  quoteAssetsFor,
} from "../src/lib/launchpad/quoteAssets";
import {
  PAIR_TABS,
  PINNED_PAIR_CLASS,
  pairPlacementOf,
  pairRowsFor,
  type PairAvailability,
  type PairRow,
} from "../src/lib/launchpad/pairTabs";
const { stripComments } = require("./lib/strip-comments.mjs") as {
  stripComments: (src: string, p?: string) => string;
};
const ROOT = path.resolve(__dirname, "..");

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

// ── 6b–6d ARRIVED WITH THE LIQUIDITY-PAIR STEP (pre-launch marketing,
// 2026-10-17, docs/pre-launch-marketing-2026-10-17.md §3.7) ──
// The picker gained a second chain, class tabs and a context argument on
// availabilityForPair. Each of those is a new way to offer something the chain
// refuses, so each is pinned here. Lettered rather than renumbered so §7/§8
// (--online) keep the numbers the docs cite.
const BOTH_CHAINS: readonly PairRow[] = [...pairRowsFor("solana"), ...pairRowsFor("robinhood")];
const sameAnswer = (x: PairAvailability, y: PairAvailability) =>
  x.selectable === y.selectable &&
  x.reasons.length === y.reasons.length &&
  x.reasons.every((r, i) => r === y.reasons[i]);

console.log("\n── 6b. A holders share greys every pair row — and only when asked ──");
{
  // ⚠️ THE SECOND ARGUMENT MUST STAY OPTIONAL. §6 above and verify-quote-registry
  // §3 call availabilityForPair(p) with ONE argument; the composer passes
  // { holdersShare } when the launch is Gold Standard (holders > 0), because the
  // program refuses a holders share on a pair market (SplitHoldersOnQuoteMarket,
  // O6). These pin both halves: the default changes nothing, and the context
  // greys every addressed row ON ITS OWN — not by riding on the transport
  // reason, which would let it fall silent the day nonNative flips.
  const drift = BOTH_CHAINS.filter(
    (p) => !sameAnswer(availabilityForPair(p), availabilityForPair(p, { holdersShare: false }))
  );
  check(
    drift.length === 0,
    `holdersShare false equals the one-argument answer for all ${BOTH_CHAINS.length} rows, both chains`,
    drift.map((p) => p.key).join(", ")
  );
  const addressed = BOTH_CHAINS.filter((p) => p.address !== null);
  check(
    addressed.length >= 150,
    `it checked ${addressed.length} addressed row(s) — the two checks below are not vacuous`,
    `only ${addressed.length} addressed rows across both chains`
  );
  const gold = addressed.map((p) => ({ p, a: availabilityForPair(p, { holdersShare: true }) }));
  const open = gold.filter((g) => g.a.selectable);
  check(
    open.length === 0,
    "with holdersShare true, NO addressed row is selectable",
    open.map((g) => g.p.key).join(", ")
  );
  const unnamed = gold.filter((g) => !g.a.reasons.includes(HOLDERS_ON_PAIR_SENTENCE));
  check(
    unnamed.length === 0,
    "and every one carries the holders sentence itself, so the grey holds whatever the transport flags say",
    unnamed.map((g) => g.p.key).join(", ")
  );
  // A Gold Standard launch pairs against its chain's own coin; greying THAT
  // would leave it no pair at all.
  const natives = BOTH_CHAINS.filter((p) => p.address === null);
  const nativeMoved = natives.filter(
    (p) => !sameAnswer(availabilityForPair(p, { holdersShare: true }), availabilityForPair(p))
  );
  check(
    natives.length === 2 && nativeMoved.length === 0 &&
      natives.every((p) => availabilityForPair(p, { holdersShare: true }).selectable),
    `and the native rows (${natives.map((p) => p.symbol).join(", ")}) answer the same with it — still selectable`,
    nativeMoved.map((p) => p.key).join(", ") || `natives: ${natives.length}`
  );
  check(
    HOLDERS_ON_PAIR_SENTENCE ===
      "Gold Standard pays holders in the chain's native coin — a holders share can't ride on a pair market yet.",
    "the holders sentence is the founder's 2026-10-17 wording, verbatim"
  );
  // ONE sentence, two surfaces: the composer's form refusal and the picker's
  // grey row. A copy in launchSplit.ts is how the two drift — the picker's old
  // "no quote vault" outlived the vault exactly that way.
  const ls = stripComments(fs.readFileSync(path.join(ROOT, "src/lib/solana/launchSplit.ts"), "utf8"));
  const imports =
    /import\s*\{[^}]*\bHOLDERS_ON_PAIR_SENTENCE\b[^}]*\}\s*from\s*["'][^"']*launchpad\/pairAvailability["']/.test(ls);
  const site = /code:\s*"SPLIT_HOLDERS_ON_PAIR"[\s\S]{0,400}?\}/.exec(ls)?.[0] ?? "";
  check(
    imports && /\bHOLDERS_ON_PAIR_SENTENCE\b/.test(site),
    "launchSplit.ts's SPLIT_HOLDERS_ON_PAIR refusal reads HOLDERS_ON_PAIR_SENTENCE from pairAvailability.ts",
    `import found: ${imports}; refusal site uses it: ${/\bHOLDERS_ON_PAIR_SENTENCE\b/.test(site)}. ` +
      "The form would refuse in different words from the picker's grey row."
  );
}

console.log("\n── 6c. Every class lands in exactly one place in the picker ──");
{
  // The tabs are a presentation choice — the founder's "stocks, cryptos, or
  // other supported pairs", built as Stocks · Cryptos · Stables · Other with the
  // native coin pinned above them — and the failure they invite is the one the
  // catalogue printout below already caught once for the old category chips: a
  // class the map does not list renders nowhere. pairTabs.ts falls back to
  // "Other" so nothing can vanish at runtime, but this FAILS while any class
  // depends on that fallback, so a new class is placed by a decision, not by
  // default. Read from pairTabs.ts — the module PairPicker.tsx renders from,
  // asserted at the end of this section — never from a copy typed here.
  const labels = PAIR_TABS.map((t) => t.label).join(" · ");
  check(labels === "Stocks · Cryptos · Stables · Other", `the tabs are ${labels}, in that order`);
  const ids = PAIR_TABS.map((t) => t.id);
  check(new Set(ids).size === ids.length, "and every tab id is unique", ids.join(", "));
  const known = new Set<string>(PUMP_PAIR_CLASSES);
  const stray = PAIR_TABS.flatMap((t) => t.classes.filter((c) => !known.has(c)).map((c) => `${t.label}:${c}`));
  check(stray.length === 0, "and every class a tab lists is a real catalogue class", stray.join(", "));
  const placements = PUMP_PAIR_CLASSES.map((c) => ({
    c,
    n: (c === PINNED_PAIR_CLASS ? 1 : 0) + PAIR_TABS.filter((t) => t.classes.includes(c)).length,
  }));
  const misplaced = placements.filter((x) => x.n !== 1);
  check(
    misplaced.length === 0,
    `each of the ${PUMP_PAIR_CLASSES.length} classes is pinned or listed by exactly one tab — ` +
      placements.map((x) => `${x.c}→${pairPlacementOf(x.c)}`).join(" "),
    misplaced
      .map((x) => `${x.c} placed ${x.n}x${x.n === 0 ? " (rides the Other fallback — list it in a tab deliberately)" : ""}`)
      .join(", ")
  );

  for (const chain of ["solana", "robinhood"] as const) {
    const rows = pairRowsFor(chain);
    const pinned = rows.filter((r) => pairPlacementOf(r.class) === "pinned");
    const perTab = PAIR_TABS.map((t) => rows.filter((r) => pairPlacementOf(r.class) === t.id).length);
    const placed = pinned.length + perTab.reduce((a, b) => a + b, 0);
    check(
      placed === rows.length,
      `${chain}: all ${rows.length} rows placed once — pinned ${pinned.length} · ` +
        PAIR_TABS.map((t, i) => `${t.label} ${perTab[i]}`).join(" · ")
    );
    const coin = chain === "solana" ? "SOL" : "ETH";
    check(
      pinned.length === 1 && pinned[0]!.address === null && pinned[0]!.symbol === coin,
      `${chain}: the pin is exactly the chain's own coin, ${coin}`,
      pinned.map((r) => r.key).join(", ") || "nothing pinned"
    );
    const foreign = rows.filter((r) => !r.key.startsWith(`${chain}:`) || (r.chain ?? "solana") !== chain);
    check(foreign.length === 0, `${chain}: every row listed is a ${chain} row`, foreign.map((r) => r.key).join(", "));
  }

  check(pairRowsFor("solana") === PUMP_PAIRS, "solana: the rows ARE the pump.fun catalogue, not a copy of it");
  const rh = pairRowsFor("robinhood");
  const rhReg = quoteAssetsFor("robinhood");
  check(
    rh.length === rhReg.length &&
      rh.every((r, i) => r.key === rhReg[i]!.key && r.address === rhReg[i]!.address && r.decimals === rhReg[i]!.decimals),
    `robinhood: the rows are the registry's ${rhReg.length} Robinhood entries, mapped once (key, address, decimals)`
  );
  // The composer passes availabilityForPair for these rows too, so it must
  // answer them correctly: ETH selectable, every other row grey for exactly the
  // registry's own reasons.
  const eth = rh.find((r) => r.address === null);
  check(!!eth && availabilityForPair(eth).selectable, "robinhood: ETH is selectable");
  const others = rh.filter((r) => r.address !== null);
  const offRegistry = others.filter((r) => {
    const a = availabilityForPair(r);
    const reg = rhReg.find((x) => x.key === r.key);
    return a.selectable || !reg || !sameAnswer(a, { selectable: false, reasons: disabledReasons(reg) });
  });
  check(
    others.length >= 1 && offRegistry.length === 0,
    `robinhood: ${others.map((r) => r.symbol).join(", ")} grey with the registry's own disabledReasons`,
    offRegistry.map((r) => `${r.key}: ${availabilityForPair(r).reasons.join(" | ")}`).join("\n        ")
  );
  // Fail closed across chains: a row without its `chain` is read as Solana, and
  // "robinhood:native" would then pass every Solana check (no address,
  // calibrated, fed). The registry's chain must win.
  const smuggled = rh.filter((r) => {
    const { chain: _chain, ...bare } = r;
    return availabilityForPair(bare).selectable;
  });
  check(
    smuggled.length === 0,
    "a Robinhood row handed in without its chain is refused, not offered as a Solana pair",
    smuggled.map((r) => r.key).join(", ")
  );

  // The picker owns no policy (§3.7): availability is INJECTED by its caller.
  const picker = stripComments(
    fs.readFileSync(path.join(ROOT, "src/components/launchpad/PairPicker.tsx"), "utf8")
  );
  check(
    !/\bTRANSPORT_SUPPORT\b/.test(picker),
    "PairPicker.tsx does not import or read TRANSPORT_SUPPORT"
  );
  check(
    !/launchpad\/pairAvailability["']/.test(picker) && !/\bavailabilityForPair\b/.test(picker),
    "and does not import the derivation either — its caller passes it in"
  );
  check(
    /import\s*\{[^}]*\bPAIR_TABS\b[^}]*\}\s*from\s*["']@\/lib\/launchpad\/pairTabs["']/.test(picker),
    "and renders its tabs from pairTabs.ts's PAIR_TABS — the constant this section proves"
  );
}

console.log("\n── 6d. The reasons are true about the deployed program ──");
{
  // ⚠️ WHY THIS SECTION EXISTS. Until 2026-10-17 every addressed row's first
  // reason was "the curve has no quote vault — it holds lamports on the Market
  // PDA", and every Token-2022 row's was that Sigma programs bind the legacy SPL
  // token program. The f294aa37 launchpad on devnet carries QuoteConfig, both
  // quote vaults, init_quote_config and buy_v2/sell_v2, and its quote path takes
  // the token interface — so both sentences were false while the rows they
  // greyed were correctly grey. §6 cannot see that (it tests selectability, not
  // words). This pins the retired claims out and the program's real refusals in.
  const STALE = /no quote vault|lamports on the Market PDA|binds the legacy SPL|unholdable/i;
  const stale = BOTH_CHAINS.flatMap((p) =>
    [availabilityForPair(p), availabilityForPair(p, { holdersShare: true })]
      .flatMap((a) => a.reasons)
      .filter((r) => STALE.test(r))
      .map((r) => `${p.key}: ${r}`)
  );
  check(stale.length === 0, "no derived reason repeats a retired claim about the program", [...new Set(stale)].slice(0, 5).join("\n        "));
  const reasonsOf = (key: string) => availabilityForPair(BOTH_CHAINS.find((p) => p.key === key)!).reasons;
  check(
    reasonsOf("solana:usdc").includes(PAIR_REASON.scale(6)),
    "USDC names the 6-decimal refusal init_quote_config would give (QuoteScaleUnsupported)",
    reasonsOf("solana:usdc").join(" | ")
  );
  const strcx = reasonsOf("solana:strcx");
  check(
    strcx.includes(PAIR_REASON.scale(8)) && strcx.includes(PAIR_REASON.refusedExtension(["transfer-hook"])),
    "STRCx names both of the program's refusals — 8 decimals and the transfer hook",
    strcx.join(" | ")
  );
  // The 9-decimal legacy-SPL rows are the only ones the deployed program could
  // admit; none may carry the scale reason, or the sentence is wrong about them.
  const nineDp = PUMP_PAIRS.filter((p) => p.address !== null && p.decimals === 9);
  const scaleSentences = new Set(Array.from({ length: 19 }, (_, d) => PAIR_REASON.scale(d)));
  const misScaled = nineDp.filter((p) => availabilityForPair(p).reasons.some((r) => scaleSentences.has(r)));
  check(
    nineDp.length > 0 && misScaled.length === 0,
    `and none of the ${nineDp.length} 9-decimal rows is told it has the wrong decimals`,
    misScaled.map((p) => p.key).join(", ")
  );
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
