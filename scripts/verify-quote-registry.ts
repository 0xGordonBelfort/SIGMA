#!/usr/bin/env node
// The quote-asset registry, asserted.
//
// ── WHY A GATE AND NOT A REVIEW ──
// Every failure this table can have is SILENT. A wrong `decimals` does not
// throw — it multiplies or divides by a power of ten. A class that resolves to
// two enabled assets returns whichever was declared first. An `enabled: true`
// row with no calibration mints a market whose Big Red trigger is permanently
// wrong, and `autoTriggerMarketCap` has no setter, so nothing can correct it
// afterwards. None of that is visible in a diff.
//
// ── WHAT IT DELIBERATELY DOES NOT CHECK ──
// It does not re-read the chain. Network calls in a build gate make the build
// depend on an RPC endpoint's mood, and this repo already records what that
// costs. The on-chain values are pinned in `verifiedBy` strings instead; the
// gate checks that every row HAS one and that the shape of the row is coherent
// with it. Re-verification against mainnet is a separate, manual step.
//
// Usage: npx tsx scripts/verify-quote-registry.ts

import fs from "node:fs";
import path from "node:path";
import {
  QUOTE_ASSETS,
  QUOTE_DECIMALS_SUPPORTED,
  TRANSPORT_SUPPORT,
  HAZARD_CONSEQUENCE,
  quoteAssetsFor,
  enabledQuoteAssets,
  resolveQuoteClass,
  quoteAdmissionError,
  needsToken2022Support,
  isEnabled,
  disabledReasons,
  type QuoteAsset,
  type QuoteChain,
} from "../src/lib/launchpad/quoteAssets";
import { PUMP_PAIRS } from "../src/lib/launchpad/pumpPairs";
import { calibrationFor, ONE_DOLLAR_MICROS } from "../src/lib/launchpad/quoteAssets";
import { availabilityForPair } from "../src/lib/launchpad/pairAvailability";

/** `--online` re-runs every solana-rpc probe against mainnet. Off by default:
 *  a build gate that needs an RPC endpoint fails for reasons that are not the
 *  code's fault. On demand it is the only thing that catches a decimals drift. */
const ONLINE = process.argv.includes("--online");

let failures = 0;
const check = (ok: boolean, msg: string, detail?: string) => {
  console.log(`  ${ok ? "OK  " : "FAIL"}  ${msg}`);
  if (!ok) {
    failures += 1;
    if (detail) console.log(`        ${detail}`);
  }
};

const CHAINS: QuoteChain[] = ["solana", "robinhood"];

console.log("\n── 1. The table is well-formed ──");
{
  const keys = QUOTE_ASSETS.map((a) => a.key);
  check(new Set(keys).size === keys.length, "every key is unique", keys.join(", "));
  check(
    QUOTE_ASSETS.every((a) => a.key === `${a.chain}:${a.key.split(":")[1]}`),
    "and every key is namespaced by its own chain, so a key cannot claim the wrong one",
    QUOTE_ASSETS.filter((a) => !a.key.startsWith(`${a.chain}:`)).map((a) => a.key).join(", ")
  );
  check(
    QUOTE_ASSETS.every((a) => !!a.verification && !!a.verification.checkedOn),
    "and every row carries a structured, re-runnable verification"
  );
  // Enablement is DERIVED, so "enabled with no reason" is unrepresentable. What
  // is still worth asserting is that a disabled row always produces a sentence.
  const silent = QUOTE_ASSETS.filter((a) => !isEnabled(a) && disabledReasons(a).length === 0);
  check(silent.length === 0, "and every disabled row produces at least one reason");
}

console.log("\n── 2. Decimals and the native sentinel ──");
{
  // The sentinel is the registry's Pubkey::default() / address(0): null means
  // the chain's own coin. Anything else must carry an address, or a lookup
  // would silently fall through to native.
  const nativeRows = QUOTE_ASSETS.filter((a) => a.class === "native");
  check(
    nativeRows.every((a) => a.address === null && a.tokenProgram === "native"),
    "native rows carry a null address and the native token program"
  );
  const nonNative = QUOTE_ASSETS.filter((a) => a.class !== "native");
  check(
    nonNative.every((a) => a.address !== null && a.address.length > 0),
    "and every non-native row carries an address",
    nonNative.filter((a) => !a.address).map((a) => a.key).join(", ")
  );
  check(
    QUOTE_ASSETS.every((a) => Number.isInteger(a.decimals) && a.decimals >= 0 && a.decimals <= 18),
    "and every decimals value is a plausible integer"
  );
  // ⚠️ THE ONE THAT MATTERS. STRCx is 8 — matching neither the stables' 6 nor
  // either native coin. A reader who assumes "stable = 6, native = 9 or 18,
  // therefore equity = 6" is wrong by 100x, and that assumption is exactly what
  // an unchecked table invites.
  const strcx = QUOTE_ASSETS.find((a) => a.key === "solana:strcx");
  check(strcx?.decimals === 8, "and STRCx is 8 decimals — not 6, not 9", `got ${strcx?.decimals}`);
  const sol = QUOTE_ASSETS.find((a) => a.key === "solana:sol");
  const eth = QUOTE_ASSETS.find((a) => a.key === "robinhood:native");
  check(sol?.decimals === 9 && eth?.decimals === 18, "and the two native coins are 9 and 18");
}

console.log("\n── 3. Calibration — the permanently-wrong-trigger guard ──");
{
  // This is the check the file exists for. `autoTriggerMarketCap` is an
  // immutable constructor argument on a vault deployed INLINE by createLaunch,
  // so a market created against an uncalibrated quote is wrong forever.
  // ⚠️ THE PREDICATE THAT USED TO LIVE HERE COULD NOT FAIL.
  // It read `isEnabled(a) && a.initVirtualQuoteRaw === null`. But `isEnabled`
  // is `disabledReasons(a).length === 0`, and `disabledReasons` PUSHES a reason
  // when `initVirtualQuoteRaw` is null — so the left side is false exactly when
  // the right side is true. The conjunction is unsatisfiable: no asset, real or
  // constructed, could ever land in that filter. The check labelled "the check
  // this file exists for" reported OK against every possible registry, which is
  // indistinguishable from a check that works and is worth nothing.
  //
  // Replaced with the question that can actually be answered wrong: of the
  // pairs the PICKER will offer a creator, does each one resolve to a registry
  // row that carries a calibration and a feed? That is derived through
  // `availabilityForPair` — the same function the UI calls — so the gate and
  // the product cannot disagree about what "offered" means.
  const offered = PUMP_PAIRS.filter((p) => availabilityForPair(p).selectable);

  // Non-vacuity FIRST, and as an assertion rather than a printed number. If the
  // catalogue ever offers nothing, every per-offer check below is trivially
  // satisfied and this section goes green while the product is dead.
  check(
    offered.length >= 1,
    `the picker offers ${offered.length} pair(s) — the per-offer checks below are not vacuous`,
    "NO pair is selectable: the checks below assert nothing"
  );

  const offeredUnbacked = offered.filter((p) => !QUOTE_ASSETS.some((a) => a.key === p.key));
  check(
    offeredUnbacked.length === 0,
    "and every offered pair resolves to a registry row",
    `offered but absent from QUOTE_ASSETS: ${offeredUnbacked.map((p) => p.key).join(", ")}`
  );

  const offeredUncalibrated = offered.filter((p) => {
    const reg = QUOTE_ASSETS.find((a) => a.key === p.key);
    return !reg || reg.initVirtualQuoteRaw === null;
  });
  check(
    offeredUncalibrated.length === 0,
    "and every offered pair carries a non-null curve calibration",
    offeredUncalibrated.map((p) => p.key).join(", ")
  );

  const offeredUnpriced = offered.filter((p) => {
    const reg = QUOTE_ASSETS.find((a) => a.key === p.key);
    return !reg || reg.usdFeed === null;
  });
  check(
    offeredUnpriced.length === 0,
    "and every offered pair carries a USD feed",
    offeredUnpriced.map((p) => p.key).join(", ")
  );
  check(
    QUOTE_ASSETS.every((a) => a.initVirtualQuoteRaw === null || a.initVirtualQuoteRaw > 0n),
    "and no calibration is zero or negative"
  );
  // The valuation axis, made visible. Two assets at the same decimals with
  // wildly different unit prices must not share a scale — if they ever do it is
  // a copy-paste, because nothing about decimals implies a value.
  const calibrated = QUOTE_ASSETS.filter((a) => a.initVirtualQuoteRaw !== null);
  const byScale = new Map<string, QuoteAsset[]>();
  for (const a of calibrated) {
    const k = String(a.initVirtualQuoteRaw);
    byScale.set(k, [...(byScale.get(k) ?? []), a]);
  }
  // ⚠️ UNIQUENESS WAS THE WRONG TEST, AND IT REJECTED A CORRECT ANSWER.
  // The rule this check enforces is "decimals never imply a valuation" — it
  // exists to catch a calibration copy-pasted between assets whose unit prices
  // differ. It expressed that as "no two rows may share a scale", which is a
  // SHAPE proxy: it cannot tell a copy-paste from two assets that genuinely
  // belong at the same scale. USDC, Solana USDG and Robinhood USDG are all
  // dollar-pegged at 6 decimals, so 30 SOL of each IS the same number of base
  // units. Sharing is the right answer there, and uniqueness called it a bug.
  //
  // So the test is justification, not distinctness: rows may share a scale only
  // when the two things that determine the scale — DECIMALS and PRICE BASIS —
  // are themselves equal. A copy-paste across different decimals or a different
  // feed still fails, which is the case the original rule was written for.
  const sharedGroups = [...byScale.values()].filter((g) => g.length > 1);
  const unjustified = sharedGroups.filter(
    (g) => !g.every((a) => a.decimals === g[0].decimals && a.usdFeed === g[0].usdFeed)
  );
  check(
    unjustified.length === 0,
    "and no two assets share a calibration unless decimals AND price basis match",
    unjustified
      .map((g) => g.map((a) => `${a.key}(${a.decimals}dp,${a.usdFeed ?? "no-feed"})`).join(" == "))
      .join(" | ")
  );
  // Justified sharing is REPORTED, never silent. A group that grows without
  // anyone noticing is how a wrong row hides inside a right one.
  for (const g of sharedGroups.filter((x) => !unjustified.includes(x))) {
    check(
      true,
      `shared scale is justified: ${g.map((a) => a.key).join(" == ")} ` +
        `(all ${g[0].decimals}dp, basis ${g[0].usdFeed ?? "none"})`
    );
  }
}

console.log("\n── 3b. Every calibration DERIVES from the rule ──");
{
  // initVirtualQuoteRaw = 30 x (SOL_USD / asset_USD) x 10^decimals, one
  // function (calibrationFor) rather than a literal per row. A hand-typed
  // number that happens to look plausible is the failure this catches: it
  // type-checks, it is positive, it is unique, and it is still wrong.
  //
  // ⚠️ NATIVE COINS ARE EXEMPT, ENUMERATED RATHER THAN SKIPPED SILENTLY.
  // A chain's own reserve is FIXED and mirrors that chain's reference venue —
  // 30 SOL for pump.fun, 4.2 ETH x 30/85 for Pons. Running the dollar rule over
  // robinhood:native reproduces its shipped value only by back-solving
  // ETH = $1,821.43, which is precisely the USD basis deploy-launchpad.ts
  // forbids. Exempting them is the rule, not a loophole in it.
  const exempt = QUOTE_ASSETS.filter((a) => a.class === "native").map((a) => a.key);
  check(
    exempt.length === 2,
    `${exempt.length} native row(s) exempt from the dollar rule: ${exempt.join(", ")}`,
    "the exemption list changed — a non-native row must never land in it"
  );

  // Rows whose basis is a dollar peg: the rule is computable for them today.
  const dollarBasis = QUOTE_ASSETS.filter(
    (a) => a.class !== "native" && a.usdFeed === "assumed-dollar" && a.initVirtualQuoteRaw !== null
  );
  const wrong = dollarBasis.filter(
    (a) => a.initVirtualQuoteRaw !== calibrationFor(ONE_DOLLAR_MICROS, a.decimals)
  );
  check(
    wrong.length === 0,
    "every $1-basis row equals calibrationFor(ONE_DOLLAR_MICROS, decimals)",
    wrong
      .map((a) => `${a.key}: ${a.initVirtualQuoteRaw} != ${calibrationFor(ONE_DOLLAR_MICROS, a.decimals)}`)
      .join("; ")
  );
  // Non-vacuity as an assertion: zero dollar-basis rows would satisfy the above.
  check(
    dollarBasis.length >= 2,
    `and it checked ${dollarBasis.length} dollar-basis row(s) — not vacuous`,
    `only ${dollarBasis.length} found`
  );

  // The rule must actually discriminate, or equality above proves nothing.
  check(
    calibrationFor(ONE_DOLLAR_MICROS, 6) !== calibrationFor(ONE_DOLLAR_MICROS, 8),
    "and the rule distinguishes decimals — 6dp and 8dp do not share a scale"
  );
}

console.log("\n── 4. Class resolution is unambiguous ──");
{
  for (const chain of CHAINS) {
    for (const cls of ["native", "stable", "equity"] as const) {
      let threw: string | null = null;
      try {
        resolveQuoteClass(chain, cls);
      } catch (e) {
        threw = e instanceof Error ? e.message : String(e);
      }
      check(threw === null, `${chain}/${cls} resolves without ambiguity`, threw ?? undefined);
    }
  }
  // The asymmetry is the point, so assert it rather than letting it drift.
  check(
    resolveQuoteClass("robinhood", "equity") === null,
    "robinhood has NO equity class in v1 — STRC does not exist on 4663"
  );
  check(
    quoteAssetsFor("solana").some((a) => a.class === "equity"),
    "and solana DOES declare one, which is the v1 asymmetry"
  );
}

console.log("\n── 5. Admission — allowed passes, disallowed is REFUSED with a reason ──");
{
  for (const chain of CHAINS) {
    for (const a of enabledQuoteAssets(chain)) {
      check(quoteAdmissionError(chain, a.key) === null, `${a.key} is admitted`);
    }
    for (const a of quoteAssetsFor(chain).filter((x) => !isEnabled(x))) {
      const err = quoteAdmissionError(chain, a.key);
      check(!!err && err.length > 10, `${a.key} is REFUSED, with a sentence`, err ?? "(none)");
    }
  }
  check(
    quoteAdmissionError("solana", "does-not-exist") !== null,
    "an unknown key is refused rather than treated as native"
  );
  // Cross-chain confusion is the mistake a flat key space invites.
  check(
    quoteAdmissionError("solana", "robinhood:usdg") !== null,
    "and a robinhood asset is refused on solana"
  );
  check(
    quoteAdmissionError("robinhood", "solana:strcx") !== null,
    "and a solana asset is refused on robinhood"
  );
}

console.log("\n── 6. The Token-2022 prerequisite is recorded, not assumed ──");
{
  // Three of five rows are Token-2022, and no Sigma program can hold ANY of
  // them today: all three bind Program<'info, Token>. The registry must not be
  // able to enable one while that is true.
  const t22 = QUOTE_ASSETS.filter(needsToken2022Support);
  check(t22.length > 0, `${t22.length} asset(s) require Token-2022 support`);
  // A Solana row must name a Solana token program and an EVM row must not.
  const solRows = QUOTE_ASSETS.filter((a) => a.chain === "solana");
  const evmRows = QUOTE_ASSETS.filter((a) => a.chain === "robinhood");
  check(
    solRows.every((a) => a.tokenProgram !== "erc20"),
    "and no Solana row claims an ERC-20 token program"
  );
  check(
    evmRows.every((a) => a.tokenProgram === "erc20" || a.tokenProgram === "native"),
    "and no EVM row claims an SPL token program",
    evmRows.filter((a) => !["erc20", "native"].includes(a.tokenProgram)).map((a) => a.key).join(", ")
  );
  const enabledT22 = t22.filter(isEnabled);
  check(
    enabledT22.length === 0,
    "and NONE of them is enabled — every Sigma program still binds legacy SPL",
    enabledT22.map((a) => a.key).join(", ")
  );
  check(
    t22.every((a) => disabledReasons(a).some((r) => /Token-2022/.test(r))),
    "and each says so in its reason, so the blocker is findable from the row"
  );
  // ⚠️ IMPOSSIBLE, NOT MERELY DISCOURAGED. Enablement is derived, so there is no
  // boolean to flip. Prove it: with the capability flag still false, no edit to
  // a ROW can enable a Token-2022 asset.
  check(
    TRANSPORT_SUPPORT.solana.token2022 === false,
    "the Solana Token-2022 capability flag is still false — the program surgery has not landed"
  );
  check(
    t22.every((a) => disabledReasons({ ...a, initVirtualQuoteRaw: 1n, usdFeed: "x" }).length > 0),
    "and a row with calibration AND a feed is STILL disabled while that flag is false — " +
      "enablement cannot be forced from the row"
  );
}

console.log("\n── 7. Hazards are declared where the chain says they exist ──");
{
  // Presence, not current value: a 0 bps transfer fee with a live authority is
  // the hazard, because the curve credits what it ASKED for, not what arrived.
  const usdgSol = QUOTE_ASSETS.find((a) => a.key === "solana:usdg");
  check(
    !!usdgSol?.hazards.includes("transfer-fee"),
    "Solana USDG declares transfer-fee — 0 bps today, authority live"
  );
  check(
    !!usdgSol?.hazards.includes("permanent-delegate"),
    "and declares permanent-delegate"
  );
  const strcx = QUOTE_ASSETS.find((a) => a.key === "solana:strcx");
  check(
    !!strcx?.hazards.includes("pausable") && !!strcx?.hazards.includes("permanent-delegate"),
    "STRCx declares pausable and permanent-delegate — the carve-out's subject"
  );
  check(
    !!strcx?.hazards.includes("scaled-ui-amount"),
    "and scaled-ui-amount, so no reader assumes raw == displayed"
  );
  // The comparison the signed decision turns on, asserted so it cannot quietly
  // stop being true: Solana's USDC is strictly less hazardous than its USDG.
  const usdcSol = QUOTE_ASSETS.find((a) => a.key === "solana:usdc");
  check(
    !!usdcSol && !!usdgSol && usdcSol.hazards.length < usdgSol.hazards.length,
    "and Solana USDC carries strictly fewer hazards than Solana USDG",
    `usdc=${usdcSol?.hazards.length} usdg=${usdgSol?.hazards.length}`
  );
  // An asset with no USD feed cannot be enabled: under the fail-closed rule it
  // would render an em-dash everywhere, which is correct and unusable.
  const noFeedEnabled = QUOTE_ASSETS.filter((a) => isEnabled(a) && a.usdFeed === null);
  check(
    noFeedEnabled.length === 0,
    "and no enabled asset lacks a USD feed",
    noFeedEnabled.map((a) => a.key).join(", ")
  );
}

console.log("\n── 8. Registry keys reconcile with the catalogue by ASSET IDENTITY ──");
{
  // ⚠️ THIS IS A LOOKUP CORRECTNESS CHECK, NOT A NAMING NIT.
  // `availabilityForPair` resolves the registry BY KEY:
  //     QUOTE_ASSETS.find((a) => a.key === p.key)
  // so a registry row whose key disagrees with the catalogue's key for the SAME
  // asset does not fail loudly — it returns `undefined`, and the calibration and
  // USD-feed checks for that asset never run at all. SOL shipped exactly that
  // way: the registry called it `solana:native`, the catalogue calls it
  // `solana:sol`, and SOL still passed the picker's gate — but only because
  // `address === null` skips the `else if` branch that would have flagged it.
  // Right answer, wrong reason. It would have kept passing with the calibration
  // nulled out, which is the whole failure mode this file exists to prevent.
  //
  // MATCHED ON ADDRESS, NOT ON KEY. Matching on key is circular: it can only
  // find the rows that already agree, so it would go green on precisely the
  // defect it is meant to catch. `address` is the asset's identity — the mint,
  // or `null` for the chain's native coin — so this compares two INDEPENDENT
  // namings of one thing, which is the only arrangement in which the check can
  // disagree with itself.
  //
  // SOLANA ROWS ONLY, and only where the catalogue actually lists the asset.
  // PUMP_PAIRS is pump.fun's Solana list: every key is `solana:*`, `address` is
  // a Solana mint, and it holds no EVM row. `robinhood:native` and
  // `robinhood:usdg` are a different chain and can never appear in it;
  // `solana:usdg` is a Solana asset pump.fun simply does not list. None of the
  // three is reachable by this by-key lookup, so none is a defect — and
  // demanding they exist in the catalogue would mean padding a file whose
  // header states it holds only what was read from the chain.
  const solRegistry = QUOTE_ASSETS.filter((a) => a.chain === "solana");
  const catalogueFor = (addr: string | null) => PUMP_PAIRS.filter((p) => p.address === addr);

  // Identity must be unambiguous on both sides, or the comparison below is
  // silently comparing nothing. A second null-address row would make the native
  // coin unmatchable and this whole section vacuous.
  const catNative = PUMP_PAIRS.filter((p) => p.address === null);
  check(
    catNative.length === 1,
    "the catalogue names exactly one native (null-address) coin",
    `got ${catNative.length}: ${catNative.map((p) => p.key).join(", ")}`
  );
  const regNative = solRegistry.filter((a) => a.address === null);
  check(
    regNative.length === 1,
    "and the solana registry names exactly one",
    `got ${regNative.length}: ${regNative.map((a) => a.key).join(", ")}`
  );

  const mismatched = solRegistry.flatMap((a) => {
    const hits = catalogueFor(a.address);
    if (hits.length !== 1 || hits[0].key === a.key) return [];
    return [`registry "${a.key}" vs catalogue "${hits[0].key}" (${hits[0].symbol}, address=${a.address ?? "null/native"})`];
  });
  check(
    mismatched.length === 0,
    "every solana registry row the catalogue also lists uses the CATALOGUE's key",
    mismatched.join("; ")
  );

  // Non-vacuity, stated as a floor and not as "whatever we matched". A check
  // that compares zero rows reports OK and is indistinguishable from one that
  // works, so the count is asserted rather than merely printed.
  const compared = solRegistry.filter((a) => catalogueFor(a.address).length === 1);
  check(
    compared.length >= 3,
    `and it compared ${compared.length} row(s) against the catalogue — not vacuous`,
    `only ${compared.length} registry row(s) resolved to a catalogue asset: ${compared.map((a) => a.key).join(", ")}`
  );

  // The three rows the catalogue cannot hold, named explicitly so a future
  // reader does not "fix" them into it. This asserts they stay UNMATCHED.
  const offCatalogue = QUOTE_ASSETS.filter((a) => catalogueFor(a.address).length === 0 || a.chain !== "solana");
  check(
    offCatalogue.every((a) => a.chain === "robinhood" || a.key === "solana:usdg"),
    "and the only registry rows with no catalogue counterpart are the EVM pair plus solana:usdg",
    offCatalogue.map((a) => a.key).join(", ")
  );
}

(async () => {
  console.log("\n── 9. Verification probes are runnable, not prose ──");
  {
    // The reproducing command must be DATA, or it rots into a comment nobody can
    // execute — and `initVirtualQuoteRaw`'s only defence is that its inputs stay
    // checkable. Offline this asserts the probes are well-formed; `--online`
    // actually runs them.
    const rpcRows = QUOTE_ASSETS.filter((a) => a.verification.method === "solana-rpc");
    check(rpcRows.length > 0, `${rpcRows.length} row(s) carry an executable solana-rpc probe`);
    check(
      rpcRows.every((a) => a.verification.method === "solana-rpc" && a.verification.mint === a.address),
      "and each probes the mint the row actually names",
      rpcRows
        .filter((a) => a.verification.method === "solana-rpc" && a.verification.mint !== a.address)
        .map((a) => a.key)
        .join(", ")
    );
    check(
      rpcRows.every(
        (a) =>
          a.verification.method === "solana-rpc" &&
          a.verification.expect.decimals === a.decimals
      ),
      "and each probe's expected decimals MATCHES the row's decimals",
      rpcRows
        .filter(
          (a) =>
            a.verification.method === "solana-rpc" && a.verification.expect.decimals !== a.decimals
        )
        .map((a) => a.key)
        .join(", ")
    );

    if (!ONLINE) {
      console.log("  ····  --online not set; probes not executed against mainnet");
    } else {
      for (const a of rpcRows) {
        if (a.verification.method !== "solana-rpc") continue;
        const body = {
          jsonrpc: "2.0",
          id: 1,
          method: "getAccountInfo",
          params: [a.verification.mint, { encoding: "jsonParsed" }],
        };
        const res = await fetch("https://api.mainnet-beta.solana.com", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const json: any = await res.json();
        const info = json?.result?.value?.data?.parsed?.info;
        const owner: string = json?.result?.value?.owner ?? "";
        if (!info) {
          check(false, `${a.key}: mint is readable on mainnet`, "no parsed info returned");
          continue;
        }
        const prog =
          owner === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" ? "token-2022" : "spl-token";
        const ext: any[] = info.extensions ?? [];
        const fee = ext.find((e) => e.extension === "transferFeeConfig");
        const md = ext.find((e) => e.extension === "tokenMetadata");
        const actual: Record<string, string | number> = {
          decimals: info.decimals,
          tokenProgram: prog,
          ...(md ? { metadataSymbol: md.state?.symbol } : {}),
          ...(fee ? { transferFeeBasisPoints: fee.state?.newerTransferFee?.transferFeeBasisPoints } : {}),
        };
        for (const [k, want] of Object.entries(a.verification.expect)) {
          check(
            actual[k] === want,
            `${a.key}: on-chain ${k} is ${JSON.stringify(want)}`,
            `got ${JSON.stringify(actual[k])}`
          );
        }
      }
    }
  }

  // ── THE SUMMARY, AND IT IS NOT DECORATION ──
  // Four of these facts are load-bearing and each is ONE green line among forty
  // in a suite of twenty-two gates. A check nobody reads is the failure mode this
  // repo keeps finding, so the consequences get printed rather than implied.
  // ── THE REGISTRY MUST BIND TO THE PROGRAM, NOT ONLY TO ITSELF ────────────
  console.log("\n── 9. The calibration the table declares is the one the PROGRAM applies ──");
  {
    // ⚠️ EVERY CHECK ABOVE THIS ONE READS ONLY THIS REPO'S TYPESCRIPT, AND THAT IS
    //    HOW A DECLARED CALIBRATION SURVIVED THREE ADVERSARIAL REVIEW ROUNDS.
    // Before this section the file opened no file at all — `readFileSync` appeared
    // zero times — so every "the calibration rule holds" assertion was the table
    // agreeing with itself.
    //
    // `initVirtualQuoteRaw` is the per-asset curve scale. On the EVM side it is a
    // real deploy parameter, and contracts/evm/SigmaBondingCurve.sol:57 says why in
    // terms: "The quote scale is a DEPLOY PARAMETER (`initVirtualQuote`), not a
    // constant, because the GRADUATION POINT IS PER-CHAIN while the curve's shape
    // is not." That contract keeps only the RATIO as a constant (GRADUATION_NUM /
    // GRADUATION_DEN = 85/30).
    //
    // The Solana program keeps BOTH as constants. INIT_VIRTUAL_SOL seeds
    // m.virtual_sol (lib.rs:242) and GRADUATION_SOL_THRESHOLD is what `graduate`
    // compares real_sol_reserves against (lib.rs:744) — for every market, whatever
    // asset denominates it. On a quote market those same raw u64s are reinterpreted
    // as the pair asset's base units, so the curve's SHAPE survives (85/30 either
    // way) and its ABSOLUTE SCALE does not.
    //
    // Asserted as an OUTCOME, not a mechanism, so any fix that makes the effective
    // bar right satisfies this without the gate dictating the design.
    const rustConstants = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-launchpad/src/constants.rs"),
      "utf8"
    );
    const rustOf = (name: string): bigint | null => {
      // `30 * 1_000_000_000` — evaluate the product rather than assume the literal.
      const m = new RegExp(`pub const ${name}: u64 = ([^;]+);`).exec(rustConstants);
      if (!m) return null;
      const parts = m[1]!.split("*").map((p) => p.replace(/_/g, "").replace(/\/\/.*$/, "").trim());
      if (!parts.every((p) => /^\d+$/.test(p))) return null;
      return parts.reduce((acc, p) => acc * BigInt(p), 1n);
    };
    const initVirtual = rustOf("INIT_VIRTUAL_SOL");
    const gradBar = rustOf("GRADUATION_SOL_THRESHOLD");
    // ⚠️ NON-VACUITY FIRST. A parse that silently returned null would make every
    // comparison below skip, which is the exact failure mode this section exists
    // to end.
    check(
      initVirtual !== null && gradBar !== null && initVirtual > 0n && gradBar > 0n,
      `the program's constants were parsed — INIT_VIRTUAL_SOL=${initVirtual}, GRADUATION_SOL_THRESHOLD=${gradBar}`,
      "constants.rs did not yield both values; everything below would be vacuous"
    );
    if (initVirtual && gradBar) {
      check(
        gradBar * 30n === initVirtual * 85n,
        "and the program's graduation ratio is still 85/30 — the shape the EVM contract mirrors",
        `got ${gradBar}/${initVirtual}; SigmaBondingCurve.sol pins GRADUATION_NUM/DEN = 85/30`
      );
      // ⚠️ THE INVARIANT IS A DISJUNCTION, BECAUSE THE PROGRAM IS ALLOWED TO
      //    REFUSE AN ASSET INSTEAD OF SCALING IT. For every calibrated asset:
      // either its scale reaches the program, OR the program refuses that asset.
      // Anything else is a market that can take money it cannot price.
      //
      // The refusal half is read from the program, not assumed: constants.rs
      // declares QUOTE_DECIMALS_SUPPORTED and init_quote_config must actually
      // require! against it. The RUNTIME proof that the require! fires is the
      // localnet spec "init_quote_config REFUSES a pair asset whose decimals are
      // not 9" — this gate proves the boundary still EXISTS, that spec proves it
      // works. Delete either and the other is not enough.
      const lp = fs.readFileSync(
        path.join(__dirname, "..", "programs/sigma-launchpad/src/lib.rs"),
        "utf8"
      );
      const supported = (() => {
        const m = /pub const QUOTE_DECIMALS_SUPPORTED: u8 = (\d+);/.exec(rustConstants);
        return m ? Number(m[1]) : null;
      })();
      // The require! must name the CONSTANT, not a bare literal: a literal here is
      // a second source of truth that drifts from the one this gate reads.
      const refusalPresent =
        /require!\(\s*ctx\.accounts\.quote_mint\.decimals == QUOTE_DECIMALS_SUPPORTED,\s*LaunchpadError::QuoteScaleUnsupported\s*,?\s*\)/.test(
          lp.replace(/\s+/g, " ").replace(/ ,/g, ",")
        ) ||
        /quote_mint\.decimals == QUOTE_DECIMALS_SUPPORTED/.test(lp);
      // ⚠️ AND THE TS MIRROR AGREES WITH RUST. src/lib/launchpad/quoteAssets.ts
      //    exports QUOTE_DECIMALS_SUPPORTED so the pair picker refuses the same
      // assets the chain refuses. Two constants with the same name in two languages
      // is exactly the drift this repo keeps finding, so it is asserted rather than
      // trusted — and Rust is the source of truth, not the mirror.
      check(
        supported !== null && QUOTE_DECIMALS_SUPPORTED === supported,
        `and the TypeScript mirror matches Rust — both ${supported}`,
        `quoteAssets.ts says ${QUOTE_DECIMALS_SUPPORTED}, constants.rs says ${supported}. ` +
          "The picker would then offer an asset the chain refuses, or refuse one it accepts. " +
          "Rust is authoritative; change the mirror."
      );
      check(
        supported !== null,
        `and the program declares which scale it admits — QUOTE_DECIMALS_SUPPORTED=${supported}`,
        "constants.rs has no QUOTE_DECIMALS_SUPPORTED; the disjunction below cannot be evaluated"
      );
      check(
        refusalPresent,
        "and init_quote_config REFUSES any other scale, against that constant by name",
        "no `quote_mint.decimals == QUOTE_DECIMALS_SUPPORTED` guard in " +
          "programs/sigma-launchpad/src/lib.rs. Without it a creator picks any mint " +
          "(InitQuoteConfig has no allowlist; reject_hazardous_quote_mint reads mint " +
          "EXTENSIONS only), and the lamport curve constants are then applied to an " +
          "asset they do not fit: at 6dp the graduation bar is 11.11x the registry's " +
          "own calibration, at 18dp it is ~0 and the market graduates on dust."
      );
      const calibrated = QUOTE_ASSETS.filter(
        (a) => a.key.startsWith("solana:") && a.initVirtualQuoteRaw !== null
      );
      check(
        calibrated.length >= 2,
        `and ${calibrated.length} calibrated Solana quote asset(s) exist to bind — floor 2, so SOL is not the only case`,
        "with fewer than two, passing could not distinguish a real binding from the SOL identity case"
      );
      // Per asset: scaled, or refused. Track BOTH tallies so neither branch can go
      // silently empty — an all-refused result and an all-scaled result are both
      // legitimate, but "neither, because the loop matched nothing" is not.
      const unscaled: string[] = [];
      let scaledCount = 0;
      let refusedCount = 0;
      for (const a of calibrated) {
        const want = a.initVirtualQuoteRaw!;
        const wantBar = (want * 85n) / 30n;
        const scaleReaches = initVirtual === want && gradBar === wantBar;
        const isRefused = refusalPresent && supported !== null && a.decimals !== supported;
        if (scaleReaches) scaledCount += 1;
        else if (isRefused) refusedCount += 1;
        else {
          const dec = 10 ** a.decimals;
          unscaled.push(
            `${a.key} (${a.decimals}dp): registry says virtual ${want} (${Number(want) / dec}) and bar ` +
              `${wantBar} (${Number(wantBar) / dec}); the program applies ${initVirtual} ` +
              `(${Number(initVirtual) / dec}) and ${gradBar} (${Number(gradBar) / dec}) — ` +
              `${(Number(gradBar) / Number(wantBar)).toFixed(2)}x — and nothing refuses it`
          );
        }
      }
      check(
        unscaled.length === 0,
        `and every calibrated asset is either scaled or refused (${scaledCount} scaled, ${refusedCount} refused, of ${calibrated.length})`,
        unscaled.join("\n        ") +
          "\n        The registry already holds the correct per-asset scale; the program never reads " +
          "it — initVirtualQuoteRaw is consumed only by pairAvailability.ts, pythFeeds.ts and this " +
          "gate. Either ship the scale (QuoteConfig gains the field, graduate reads it) or refuse " +
          "the asset. Do not widen QUOTE_DECIMALS_SUPPORTED to make this pass: that admits an asset " +
          "whose bar is still wrong."
      );
      // ⚠️ AND THE SCALED BRANCH IS NON-EMPTY. If every asset were "refused", this
      // section would pass while proving nothing about the scale binding at all —
      // the vacuity that would hide the day somebody refuses everything to go green.
      check(
        scaledCount >= 1,
        `and at least one asset's scale genuinely matches the program (${scaledCount}) — not all-refused`,
        "every calibrated asset is refused, so the scale comparison above tested nothing"
      );
    }
  }

  console.log("\n════ QUOTE REGISTRY — THE FACTS THAT DECIDE LISTINGS ════");
  for (const chain of CHAINS) {
    const rows = quoteAssetsFor(chain);
    console.log(`\n  ${chain}:`);
    for (const a of rows) {
      const live = isEnabled(a);
      console.log(
        `    ${live ? "LIVE    " : "disabled"} ${a.symbol.padEnd(6)} ${String(a.decimals).padStart(2)}dp  ` +
          `${a.tokenProgram.padEnd(11)} ${a.hazards.length} hazard(s)`
      );
      for (const h of a.hazards) console.log(`               ⚠ ${h}: ${HAZARD_CONSEQUENCE[h]}`);
    }
  }
  const usdc = QUOTE_ASSETS.find((a) => a.key === "solana:usdc");
  const usdg = QUOTE_ASSETS.find((a) => a.key === "solana:usdg");
  console.log(
    "\n  ⚠ SOLANA STABLE COMPARISON — the signed choice, and why:\n" +
      `      USDC  ${usdc?.hazards.length} hazard(s)  (plain legacy SPL)\n` +
      `      USDG  ${usdg?.hazards.length} hazard(s)  (Token-2022; transfer fee 0 bps TODAY,\n` +
      "                          authority 2apBGMsS… can switch it on at any time)\n" +
      "      A fee switched on later makes every pool holding USDG lose value on\n" +
      "      transfer while its STORED reserve says otherwise. USDC is the signed\n" +
      "      Solana stable (docs/custom-pairs.md §5.6).\n"
  );
  console.log(
    `  ⚠ Token-2022 capability: solana=${TRANSPORT_SUPPORT.solana.token2022}  ` +
      `non-native transport: solana=${TRANSPORT_SUPPORT.solana.nonNative} ` +
      `robinhood=${TRANSPORT_SUPPORT.robinhood.nonNative}\n` +
      "      While those are false the equity class CANNOT be enabled from a row.\n"
  );
  console.log("════════════════════════════════════════════════════════\n");

  console.log(
    failures === 0
      ? "The quote-asset registry holds.\n"
      : `${failures} check(s) FAILED.\n`
  );
  process.exit(failures === 0 ? 0 : 1);

})();
