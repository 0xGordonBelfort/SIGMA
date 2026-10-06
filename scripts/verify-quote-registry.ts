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
// §13d reads the parity baseline's own source out of git rather than from
// target/idl-baseline/, which is gitignored and therefore absent in a fresh
// worktree. See that sub-section's docblock.
import { execFileSync } from "node:child_process";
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
  // (Numbered 10: section 9 above is the probe-shape section. Both shipped as
  // "9." for a while, which made the two impossible to cite apart in a review.)
  console.log("\n── 10. The calibration the table declares is the one the PROGRAM applies ──");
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

  console.log("\n── 11. The scale the LAUNCHPAD admits is a scale BAGWORK can FLOOR ──");
  {
    // ⚠️ THIS IS A CROSS-CRATE TIME BOMB, AND THE TWO HALVES SHIP SEPARATELY.
    // sigma-bagwork's `floor_for_quote` now floors NATIVE SOL AND NOTHING ELSE:
    // one arm, guarded by `*quote_mint == NATIVE_QUOTE` and yielding
    // `Some((FLOOR_SOL, FloorUnit::NativeSol, SOL_DECIMALS))`, and `None` for
    // every other quote asset. TWO INDEPENDENT FACTS HAVE TO HOLD for that to
    // be safe, because the arm has a GUARD as well as a payload:
    //   • THE SCALE AXIS — the launchpad must not admit a quote SCALE bagwork
    //     has no arm for. `init_quote_config` demands `quote_mint.decimals ==
    //     QUOTE_DECIMALS_SUPPORTED`, programs/sigma-launchpad/src/constants.rs
    //     sets that to 9, and bagwork's one arm expects 9. Asserted below as
    //     THE SCALE COUPLING.
    //   • THE MINT AXIS — and it must not admit a quote IDENTITY bagwork has no
    //     arm for, because `floor_for_quote(quote_mint: &Pubkey)` keys on the
    //     MINT, not on its decimals. Asserted below as THE IDENTITY COUPLING.
    //
    // ⚠️ AN EARLIER REVISION OF THIS COMMENT CLAIMED THE MINT AXIS WAS ALREADY
    //    CLOSED, THE CLAIM WAS FALSE, AND THE FALSE REASSURANCE IS WHAT LET THE
    //    TRAP SURVIVE DESIGN REVIEW.
    // It read: "USDC is 6 and equity is 8, so no non-native quote can be
    // launched at all." The premise is true of the REGISTERED non-native quotes
    // and says NOTHING about the rest. `InitQuoteConfig` HAS NO ALLOWLIST —
    // section 10's own failure text above records it in terms ("a creator picks
    // any mint … reject_hazardous_quote_mint reads mint EXTENSIONS only") — so
    // ANY nine-decimal SPL mint a creator names passes the scale gate, is not
    // `NATIVE_QUOTE`, and gets `None` out of `floor_for_quote`. Anyone reading
    // that sentence while designing the floor concluded the hole was already
    // shut; it was not, and this section was the only thing that could have
    // caught it, on the one axis it was not looking at. The scale coupling no
    // longer stands in for the identity coupling, and this comment no longer
    // promises a refusal the launchpad does not perform.
    //
    // Nothing inside sigma-bagwork asserts that. The two crates are SEPARATELY
    // UPGRADEABLE, so a future SCALE round that widens QUOTE_DECIMALS_SUPPORTED
    // without revisiting bagwork in the same breath compiles, deploys, and
    // passes every other gate in this suite. The resulting launches are not
    // mispriced — `FloorReading::walled()` is true for every non-`Priced`
    // status, so they are WALLED, which is the strict direction — but that
    // silently shuts off §4.6's sub-floor relief for every holder on them. A
    // safe-but-silent regression is the exact failure mode this file exists for.
    //
    // BOTH SIDES ARE PARSED FROM SOURCE, NEVER HARDCODED. A gate that pinned 9
    // would be a third copy of the constant and would drift from the other two;
    // this one tracks the code, so it keeps being right after the code changes.
    // It also re-reads constants.rs independently of section 10 rather than
    // reusing its locals: section 10's parse sits behind an `if (initVirtual &&
    // gradBar)`, and inheriting that would mean an unrelated parse failure there
    // silently skipped this coupling.
    const lpConstants = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-launchpad/src/constants.rs"),
      "utf8"
    );
    const bwLib = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-bagwork/src/lib.rs"),
      "utf8"
    );
    const bwConstants = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-bagwork/src/constants.rs"),
      "utf8"
    );
    // The launchpad's instruction bodies, for the IDENTITY coupling's side B.
    // Read here, independently of sections 10 and 12, for the same reason
    // constants.rs is: a parse failure in another section must not silently
    // skip this one.
    const lpLib11 = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-launchpad/src/lib.rs"),
      "utf8"
    );

    // SIDE A — the scale the launchpad admits.
    const admitted = (() => {
      const m = /pub const QUOTE_DECIMALS_SUPPORTED: u8 = (\d+);/.exec(lpConstants);
      return m ? Number(m[1]) : null;
    })();

    // SIDE B — the scales bagwork's floor actually covers. `floor_for_quote` is
    // the single arbiter of whether a quote asset has a floor at all, so its
    // `Some((FLOOR, FloorUnit::_, EXPECT_DECIMALS))` arms ARE the coverage set.
    // The body is BRACE-MATCHED rather than regex-sliced: a lazy match would
    // stop at the first `}` and a later arm would fall outside it, shrinking the
    // coverage set silently — which would make this gate fail CLOSED, but for a
    // parsing reason it could not explain.
    //
    // ⚠️ THE LOCATOR IS A REGEX ANCHORED ON THE OPENING PAREN, NOT AN
    //    `indexOf("fn floor_for_quote")`, AND THAT IS NOT COSMETIC. It used to
    // be the `indexOf`, which matches on the PREFIX: renaming the function to
    // `fn floor_for_quote_v2` still located a body, so the non-vacuity checks
    // below passed while the section evaluated something it had not been asked
    // about. Section 12 hit the identical bug on `fn floor_reading` and records
    // the mutation run that found it; this is the same fix, applied here.
    const bodyAfter = (src: string, locator: RegExp): string | null => {
      const m = locator.exec(src);
      if (!m) return null;
      const open = src.indexOf("{", m.index);
      if (open < 0) return null;
      let depth = 0;
      for (let i = open; i < src.length; i++) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}") {
          depth--;
          if (depth === 0) return src.slice(open + 1, i);
        }
      }
      return null;
    };
    const floorBody = bodyAfter(bwLib, /\bfn floor_for_quote\s*\(/);

    const bwU8 = (name: string): number | null => {
      const m = new RegExp(`pub const ${name}: u8 = (\\d+);`).exec(bwConstants);
      return m ? Number(m[1]) : null;
    };

    // Third tuple element of each arm: a literal, or a `u8` const in bagwork's
    // own constants.rs (today `SOL_DECIMALS`).
    const armExprs: string[] = [];
    for (const m of (floorBody ?? "").matchAll(/Some\(\(([^)]*(?:\)[^)]*)*?)\)\)/g)) {
      const parts = m[1].split(",").map((p) => p.trim());
      if (parts.length >= 3) armExprs.push(parts[2]);
    }
    const armValues = new Map<string, number | null>();
    for (const a of armExprs) armValues.set(a, /^\d+$/.test(a) ? Number(a) : bwU8(a));

    // ── THE SAME ARMS, READ FOR THEIR GUARDS INSTEAD OF THEIR PAYLOADS ──
    // ⚠️ COMMENTS ARE STRIPPED FIRST, AND ONLY FOR THIS PASS. The floor path's
    // prose says `*quote_mint == NATIVE_QUOTE`, `if` and `None` in docblocks
    // repeatedly — `floor_for_quote`'s own body carries one — and a gate that
    // reads a docblock as a guard convinces itself of a coupling the code does
    // not have. That is this section's historical failure mode one axis over,
    // so it is not repeated here. The decimals pass above deliberately keeps
    // reading the RAW body: the two parses stay independent, for the same
    // reason this section re-reads constants.rs instead of borrowing section
    // 10's locals, and they are reconciled by a count check below.
    const stripRust = (s: string) =>
      s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
    const floorSrc = stripRust(floorBody ?? "").replace(/\s+/g, " ");
    // Comment-stripped but NEWLINES KEPT: the Pubkey lookup below is anchored
    // on end-of-line, for the reason its own comment gives.
    const bwConstantsSrc = stripRust(bwConstants);

    /** Every `Some((..))` in `floor_for_quote`, PAIRED WITH THE GUARD THAT
     *  REACHES IT. The payload is the scale axis; the guard is the mint axis,
     *  and `floor_for_quote(quote_mint: &Pubkey)` keys on the guard.
     *
     *  Two shapes are read: today's `if *quote_mint == X { Some((..)) }`, and
     *  the `X => Some((..))` a `match` would arrive in — which is the shape a
     *  SECOND arm is most likely to be written as, so it is read NOW rather
     *  than after it has silently matched nothing for a release. Anything else
     *  leaves its `Some((` UNATTRIBUTED, and the attribution check below fails
     *  on it rather than this gate vouching for an arm it cannot see. */
    const arms: { guard: string; at: number }[] = [];
    const ARM_SHAPES = [
      /\bif\s+([^{}]+?)\s*\{\s*Some\(\(([^)]*(?:\)[^)]*)*?)\)\)/g,
      /(?:^|[{,;]|=>)\s*([A-Za-z_][\w:]*(?:\s*\|\s*[A-Za-z_][\w:]*)*)\s*=>\s*\{?\s*Some\(\(([^)]*(?:\)[^)]*)*?)\)\)/g,
    ];
    for (const re of ARM_SHAPES) {
      for (const m of floorSrc.matchAll(re)) {
        // Anchor on the PAYLOAD's position, so one `Some((` cannot be counted
        // twice when both shapes happen to match around it.
        const at = m.index + m[0].lastIndexOf("Some((");
        if (arms.some((a) => a.at === at)) continue;
        arms.push({ guard: m[1].trim(), at });
      }
    }
    arms.sort((a, b) => a.at - b.at);
    /** Every `Some((` in the body, guarded or not — the denominator the
     *  attribution check needs. An arm whose guard this gate cannot parse is
     *  present here and absent from `arms`, which is what makes it loud. */
    const payloadSites = [...floorSrc.matchAll(/Some\(\(/g)].length;
    const rawPayloadSites = [...(floorBody ?? "").matchAll(/Some\(\(/g)].length;

    /** The quote IDENTITY a guard admits, or null when the guard is not of a
     *  shape this gate can reduce to one. */
    const guardIdentity = (guard: string): string | null => {
      const g = guard.trim();
      const eq =
        /^(?:[*&\s]*quote_mint\s*==\s*[*&\s]*([A-Za-z_][\w:]*)|[*&\s]*([A-Za-z_][\w:]*)\s*==\s*[*&\s]*quote_mint)$/.exec(
          g
        );
      if (eq) return eq[1] ?? eq[2] ?? null;
      // A bare `match` pattern naming one constant.
      if (/^[A-Za-z_][\w:]*$/.test(g)) return g;
      return null;
    };
    const unreadableGuards = arms.map((a) => a.guard).filter((g) => guardIdentity(g) === null);

    /** A guard's constant, resolved in BAGWORK'S OWN constants.rs and
     *  classified BY VALUE, not by name. A consistent rename of `NATIVE_QUOTE`
     *  is not a defect — this coupling is about the thirty-two zero bytes, not
     *  the spelling — so the sentinel test reads the definition. A ONE-SIDED
     *  rename, which is the drift that actually happens, leaves the guard
     *  unresolvable and fails below.
     *
     *  ⚠️ ANCHORED ON END-OF-LINE, NOT ON THE FIRST `;`. The value it has to
     *  read IS `Pubkey::new_from_array([0u8; 32])` — there is a semicolon
     *  INSIDE the array literal, so a `[^;]+` capture stops at
     *  `Pubkey::new_from_array([0u8` and the sentinel test then fails on the one
     *  definition it exists to recognise. That was this helper's first revision
     *  and the mutation run caught it; the terminator is the `;` ENDING THE
     *  LINE, in a comment-stripped copy so a trailing `//` cannot move it. */
    const bwPubkeyExpr = (name: string): string | null => {
      const m = new RegExp(`pub const ${name}: Pubkey = ([^\\n]+?);[ \\t]*(?:\\n|$)`).exec(
        bwConstantsSrc
      );
      return m ? m[1].replace(/\s+/g, "") : null;
    };
    // `Pubkey::default()` and 32 zero bytes are the same value, and this repo's
    // registry calls that spelling native SOL (src/lib/launchpad/quoteAssets.ts:
    // "Null is the registry's `Pubkey::default()` / `address(0)`"). Either is
    // the sentinel; a named mainnet address is not.
    const NATIVE_SENTINEL = /^Pubkey::(?:new_from_array\(\[0u8;32\]\)|default\(\))$/;
    const flooredIdentities = new Map<string, string | null>();
    for (const a of arms) {
      const id = guardIdentity(a.guard);
      if (id !== null) flooredIdentities.set(id, bwPubkeyExpr(id));
    }
    const unresolvedIdentities = [...flooredIdentities.entries()]
      .filter(([, v]) => v === null)
      .map(([k]) => k);
    const flooredNative = [...flooredIdentities.entries()]
      .filter(([, v]) => v !== null && NATIVE_SENTINEL.test(v))
      .map(([k]) => k);
    const flooredNonNative = [...flooredIdentities.entries()]
      .filter(([, v]) => v !== null && !NATIVE_SENTINEL.test(v))
      .map(([k, v]) => `${k} = ${v}`);

    // ⚠️ NON-VACUITY BEFORE THE COUPLING, THREE WAYS. Every one of these is a
    // way the parse could yield an empty coverage set for a reason that has
    // nothing to do with the code, and an unexplained red is nearly as bad as a
    // false green.
    check(
      floorBody !== null,
      "bagwork's floor_for_quote body was located and brace-matched",
      "no `fn floor_for_quote` in programs/sigma-bagwork/src/lib.rs. The coverage set " +
        "below is empty for a PARSING reason, not a code reason — fix this gate's " +
        "parser before trusting its verdict."
    );
    check(
      armExprs.length > 0,
      `and it declares ${armExprs.length} floor arm(s): ${armExprs.join(", ")}`,
      "floor_for_quote yielded no `Some((_, _, decimals))` arm. Either its shape changed " +
        "(fix this parser) or bagwork now floors NOTHING — in which case every launch is " +
        "permanently walled, which is a product decision and must be a deliberate one."
    );
    const unresolvedArms = [...armValues.entries()].filter(([, v]) => v === null).map(([k]) => k);
    check(
      unresolvedArms.length === 0,
      "and every arm's expected-decimals resolves to a number",
      `unresolved: ${unresolvedArms.join(", ")} — neither a numeric literal nor a ` +
        "`pub const <NAME>: u8` in programs/sigma-bagwork/src/constants.rs. An arm this " +
        "gate cannot read is an arm it cannot vouch for."
    );

    const covered = new Set([...armValues.values()].filter((v): v is number => v !== null));

    check(
      admitted !== null,
      `and the launchpad declares the scale it admits — QUOTE_DECIMALS_SUPPORTED=${admitted}`,
      "no QUOTE_DECIMALS_SUPPORTED in programs/sigma-launchpad/src/constants.rs; the " +
        "coupling below cannot be evaluated at all."
    );

    // ⚠️ AND THE GATE MUST DISCRIMINATE. If the coverage set ever held every
    // plausible scale, the coupling below would be satisfied by ANY launchpad
    // edit and this section would be decoration — the precise shape of the dead
    // checks sections 3 and 8 above were rewritten to remove.
    const PLAUSIBLE = [0, 2, 6, 8, 9, 18];
    const notCovered = PLAUSIBLE.filter((d) => !covered.has(d));
    check(
      notCovered.length > 0,
      `and the coverage set is NARROWER than the plausible scales — ` +
        `{${[...covered].join(", ")}} floored, {${notCovered.join(", ")}} not`,
      "bagwork claims a floor for every plausible decimals value, so the coupling below " +
        "cannot fail and therefore asserts nothing."
    );

    // ⚠️ MINT-AXIS NON-VACUITY, THE EXACT MIRROR OF THE FOUR CHECKS ABOVE.
    // Every one of these is a way the GUARD parse could yield an empty identity
    // set for a reason that has nothing to do with the code — and an empty
    // identity set would make the identity coupling below pass by having
    // nothing to disagree with, which is precisely how the old section passed
    // on an axis it never read.
    check(
      payloadSites > 0 && arms.length === payloadSites,
      `and every one of floor_for_quote's ${payloadSites} Some(( payload(s) is attributed to a GUARD — ` +
        `${arms.map((a) => a.guard).join("  |  ") || "<none>"}`,
      `${arms.length} of ${payloadSites} payload(s) carry a guard this gate could locate. An ` +
        "arm whose guard it cannot see is an arm whose quote IDENTITY it cannot vouch for, and " +
        "the identity coupling below would then be asserted over a short set. Two shapes are " +
        "recognised — `if *quote_mint == X { Some((..)) }` and `X => Some((..))`. If " +
        "floor_for_quote now binds its arm some other way (a `let` before the `Some`, a helper " +
        "predicate, a nested match), TEACH THIS PARSER THE NEW SHAPE. Do not relax the count."
    );
    check(
      payloadSites === rawPayloadSites,
      `and the guard pass and the decimals pass see the same ${payloadSites} arm(s) — neither is reading prose`,
      `comment-stripped source has ${payloadSites} Some(( site(s), the raw body has ` +
        `${rawPayloadSites}. The decimals pass above reads the RAW body, so the larger count is ` +
        "the one counting a COMMENTED-OUT or merely DOCUMENTED arm as real coverage. Whichever " +
        "way the two disagree, one of this section's two axes is now measuring a docblock."
    );
    // ⚠️ BOTH OF THE NEXT TWO ARE WRITTEN `size > 0 && …`, NOT JUST `… === 0`.
    // "Every guard is readable" and "every identity resolves" are both TRUE OF
    // THE EMPTY SET, so on a failed parse they printed OK for a fact nobody
    // verified — a green line underneath a red one, which is the dead-check
    // shape sections 3 and 8 were rewritten to remove. The mutation run that
    // renamed `fn floor_for_quote` produced exactly that pair of lines.
    check(
      arms.length > 0 && unreadableGuards.length === 0,
      `and every one of the ${arms.length} guard(s) reduces to ONE quote identity this gate can name`,
      `unreadable: ${unreadableGuards.join("  |  ") || "<no guard parsed at all>"} — not of the form ` +
        "`*quote_mint == <CONST>` nor a bare `match` pattern naming one constant. A compound " +
        "guard (`||`, a range, a helper call) means the floor admits a SET this gate cannot " +
        "enumerate, and it must not pretend otherwise: widen this parser deliberately, or " +
        "keep the guard reducible."
    );
    check(
      flooredIdentities.size > 0 && unresolvedIdentities.length === 0,
      "and every floored identity resolves to a `pub const … : Pubkey` in bagwork's own constants.rs",
      `unresolved: ${unresolvedIdentities.join(", ") || "<no identity parsed at all>"} — no matching ` +
        "`pub const <NAME>: Pubkey = …;` in programs/sigma-bagwork/src/constants.rs. This is " +
        "what a ONE-SIDED RENAME looks like: the guard in lib.rs and the constant in " +
        "constants.rs no longer agree, or one of them moved out of this crate. The identity " +
        "below is classified by its VALUE, so a rename applied to BOTH files is legitimate and " +
        "stays green; a rename applied to one is this failure."
    );
    // ⚠️ AND THE GATE MUST DISCRIMINATE ON THIS AXIS TOO. The decimals mirror is
    // the PLAUSIBLE list above: if the coverage set held every plausible scale
    // the coupling could not fail. The identity mirror is reachability of
    // `None` — if `floor_for_quote` floored EVERY mint (an `else { Some(..) }`,
    // a `_ =>` arm with a payload, no unfloored result at all) then "bagwork
    // floors native SOL and nothing else" would be unfalsifiable and the
    // identity coupling would be decoration.
    const unflooredReachable =
      /\belse\s*\{\s*None\b/.test(floorSrc) || /(?:^|[{,;])\s*_\s*=>\s*None\b/.test(floorSrc);
    check(
      unflooredReachable,
      `and the floored identity set is NARROWER than every mint — ` +
        `{${[...flooredIdentities.keys()].join(", ")}} floored, every other mint reaches an unfloored \`None\``,
      "floor_for_quote has no reachable `else { None }` / `_ => None`, so this gate cannot " +
        "show that ANY mint is unfloored. Either every quote asset now has a floor — a product " +
        "change far larger than this section, and one that makes §4.6's wall universal rather " +
        "than SOL-only — or the fall-through moved and this parser must be taught where. While " +
        "this check is red the identity coupling below asserts nothing."
    );

    // ── THE SCALE COUPLING ──
    if (admitted !== null) {
      check(
        covered.has(admitted),
        `and BAGWORK HAS A FLOOR FOR THE SCALE THE LAUNCHPAD ADMITS — ` +
          `launchpad admits ${admitted}dp, bagwork floors {${[...covered].join(", ")}}dp`,
        `THE CROSS-CRATE SCALE TIME BOMB JUST WENT OFF.\n` +
          `        programs/sigma-launchpad/src/constants.rs admits QUOTE_DECIMALS_SUPPORTED=${admitted}, ` +
          `but programs/sigma-bagwork/src/lib.rs's floor_for_quote has an arm for ` +
          `{${[...covered].join(", ")}} only (each arm's expected-decimals resolved against ` +
          `programs/sigma-bagwork/src/constants.rs).\n` +
          `        NOTHING ELSE WILL FAIL. The two crates upgrade separately, so the launch is ` +
          `admitted on chain, bagwork returns None from floor_for_quote, the reading lands on ` +
          `FloorStatus::QuoteHasNoFloor, and FloorReading::walled() is true for every ` +
          `non-Priced status. The result is SAFE BUT SILENT: those launches are walled at ` +
          `every bag size, which permanently shuts off §4.6's sub-floor relief for every ` +
          `holder on them. No test fails and no runtime error is raised.\n` +
          `        DO ONE OF TWO THINGS, AND DO IT EXPLICITLY:\n` +
          `          (1) GIVE BAGWORK A FLOOR FOR ${admitted}-DECIMAL QUOTES — a new arm in ` +
          `floor_for_quote with its own FLOOR_* constant and FloorUnit. Be aware a DOLLAR floor ` +
          `is unavailable on this path, not merely declined: the floor is read inside a ` +
          `Token-2022 transfer hook whose accounts come from an ExtraAccountMetaList written ` +
          `once at initialize, so no caller can be made to deliver an oracle update, and the ` +
          `platform's only USD feed is a CoinGecko HTTP call no BPF program can reach. A ` +
          `${admitted}dp floor must therefore be a POLICY number in that asset's own base ` +
          `units — the mistake FLOOR_QUOTE made was being a frozen price reading instead.\n` +
          `          (2) OR DECIDE ON PURPOSE that ${admitted}dp launches stay PERMANENTLY ` +
          `WALLED, and record that decision next to the widened set here so the next reader ` +
          `sees a choice rather than an oversight.\n` +
          `        DO NOT delete this check to go green. The silent outcome it describes is the ` +
          `one it exists to make loud.`
      );
    }

    // ── THE IDENTITY COUPLING ──
    // ⚠️ THE AXIS `floor_for_quote` ACTUALLY KEYS ON, AND THE ONE THE SCALE
    //    COUPLING ABOVE CANNOT STAND IN FOR.
    // The scale coupling asks "is 9 in {9}?" and the answer is yes forever. It
    // cannot see that `*quote_mint == NATIVE_QUOTE` admits ONE mint out of all
    // of them, because decimals are not identity: a nine-decimal SPL mint a
    // creator names is admitted by the launchpad's scale gate, is not
    // `NATIVE_QUOTE`, and falls straight through to `None`.
    //
    // SIDE A is bagwork's floored identity set, parsed from the GUARDS above.
    // SIDE B is what the launchpad's BAGWORK creation path admits — and that is
    // read out of the launchpad, not assumed, for the same reason the scale is.
    const clbBody = bodyAfter(lpLib11, /\bpub fn create_launch_bagwork\s*\(/);
    const iqcBody = bodyAfter(lpLib11, /\bpub fn init_quote_config\s*\(/);
    const clbSrc = stripRust(clbBody ?? "").replace(/\s+/g, " ");
    const iqcSrc = stripRust(iqcBody ?? "").replace(/\s+/g, " ");
    check(
      clbBody !== null && iqcBody !== null,
      "the launchpad's two quote doors were located — create_launch_bagwork and init_quote_config",
      `unlocated: ${[
        clbBody === null && "create_launch_bagwork",
        iqcBody === null && "init_quote_config",
      ]
        .filter(Boolean)
        .join(", ")} in programs/sigma-launchpad/src/lib.rs. Side B of the identity coupling ` +
        "cannot be evaluated at all — fix this gate's parser before trusting its verdict."
    );
    /** The refusals a door can actually RETURN, by error-variant name, read
     *  from comment-stripped bodies — a docblock promising a refusal is the
     *  thing that got us here. Matched by NAME rather than by mechanism so
     *  programs/ picks its own shape without this gate dictating one.
     *
     *  ⚠️ IT FOLLOWS ONE HOP THROUGH A `refuse_*` HELPER, AND THE FIRST
     *  REVISION DID NOT. This instruction's own precedent,
     *  `refuse_gold_mint_if_passed`, keeps the error at the CALL SITE (it takes
     *  `err: LaunchpadError`), while a helper written the other way keeps it in
     *  its own body — so a parse reading only the instruction body sees nothing.
     *  It saw nothing on this check's first run, against a refusal that had
     *  already landed in the very same file: `refuse_unfloored_bagwork_quote`
     *  returns `LaunchpadError::BagworkQuoteHasNoFloor` from inside itself. A
     *  gate that reports an open hole over a shut door is as misleading as one
     *  that reports a shut hole over an open door, so BOTH spellings are read. */
    /** Helpers that read the launch mint out of REMAINING accounts, so a caller
     *  that omits it is not refused at all. Reported, not asserted: the slot
     *  cannot be made mandatory without breaking every deployed caller at
     *  runtime, and §B parity could not see that break. Surfaced so this
     *  section does not become the next piece of false reassurance. */
    const omittableRefusals = new Set<string>();
    const refusalsIn = (body: string, want: RegExp): string[] => {
      const found = new Set<string>();
      for (const m of body.matchAll(/LaunchpadError::(\w+)/g)) if (want.test(m[1])) found.add(m[1]);
      for (const call of body.matchAll(/\b(refuse_\w+)\s*\(/g)) {
        const helper = stripRust(
          bodyAfter(lpLib11, new RegExp(`\\bfn ${call[1]}\\s*\\(`)) ?? ""
        ).replace(/\s+/g, " ");
        for (const m of helper.matchAll(/LaunchpadError::(\w+)/g))
          if (want.test(m[1])) found.add(`${call[1]} → ${m[1]}`);
        // A helper that takes its error as an argument carries the fact at the
        // call site instead, which the first loop above already covered.
        if (/\bremaining\b/.test(helper)) omittableRefusals.add(call[1]);
      }
      return [...found];
    };
    const createRefusals = refusalsIn(clbSrc, /Quote/);
    const initQuoteRefusals = refusalsIn(iqcSrc, /Bagwork/);
    const createDoorShut = createRefusals.length > 0;
    const initQuoteDoorShut = initQuoteRefusals.length > 0;
    // ⚠️ AND THE ORDER OF THE TWO DOORS DECIDES WHICH ONE BINDS — PARSED, NOT
    // ASSUMED. init_quote_config require!s only `status == Active && !finalized`
    // plus an untouched curve (`QuoteConfigTooLate`), and create_launch_bagwork
    // is what PRODUCES an Active, untouched market. So init_quote_config can
    // run AFTER a Bagwork launch already exists, and a refusal living only on
    // the create door cannot see a QuoteConfig that does not exist yet.
    const iqcRunsAfterCreate =
      /MarketStatus::Active/.test(iqcSrc) && /QuoteConfigTooLate/.test(iqcSrc);
    // ⚠️ `console.log`, NOT `check` — this line REPORTS the doors; the
    // assertions are the ones below it. A `check(true, ...)` here would print
    // OK for a fact nobody verified.
    console.log(
      `        ·  bagwork floors {${[...flooredIdentities.keys()].join(", ")}}; launchpad quote doors — ` +
        `create_launch_bagwork ${createDoorShut ? `REFUSES (${createRefusals.join(", ")})` : "open"}, ` +
        `init_quote_config ${
          initQuoteDoorShut ? `REFUSES (${initQuoteRefusals.join(", ")})` : "open"
        }` +
        (iqcRunsAfterCreate
          ? " — init_quote_config can run AFTER a launch exists, so it is the door that binds"
          : " — init_quote_config no longer runs on a live market, so the create door is enough")
    );
    // ⚠️ AND THE LIMIT OF THE REFUSAL, REPORTED RATHER THAN IMPLIED. A refusal
    // that reads the launch mint out of REMAINING accounts does not fire for a
    // caller who omits it, so "the door is shut" is narrower than it sounds.
    // The slot cannot be made mandatory — a remaining account is not in the
    // IDL, so §B parity would stay green while every deployed caller broke at
    // runtime — which makes this a limit to state, not a defect to fail on.
    // This section's whole history is a true-sounding sentence that was not
    // true, so the qualifier is printed next to the OK rather than left to the
    // instruction's docblock.
    if (omittableRefusals.size > 0) {
      console.log(
        `        ·  OMITTABLE: ${[...omittableRefusals].join(", ")} read(s) the launch mint from ` +
          `REMAINING accounts, so a caller that omits it is NOT refused. The hook-on-the-mint ` +
          `fact is not nameable in InitQuoteConfig (appending a slot breaks §B parity), so this ` +
          `is the limit of a creation-time guard, not a gap in it. buy_v2/sell_v2 name the mint ` +
          `and could close it completely — at the cost of a configuration tests/bagwork.ts ` +
          `drives on chain. A product decision, recorded here so it stays visible.`
      );
    }
    check(
      flooredNative.length === 1 && flooredNonNative.length === 0 && flooredIdentities.size === 1,
      `and BAGWORK FLOORS NATIVE SOL AND NOTHING ELSE — the one floored identity is ` +
        `${flooredNative.join(", ") || "<none>"}, defined as the 32-zero-byte sentinel`,
      `BAGWORK'S FLOORED IDENTITY SET IS NO LONGER "NATIVE SOL ONLY".\n` +
        `        floored: {${[...flooredIdentities.entries()]
          .map(([k, v]) => `${k} = ${v ?? "<unresolved>"}`)
          .join(", ")}}\n` +
        `        native sentinel arms: ${flooredNative.length}; non-native arms: ` +
        `${flooredNonNative.join(", ") || "none"}\n` +
        `        "No floor" is SAFE — FloorReading::walled() is true for every non-Priced ` +
        `status — so a second arm is the direction that can LOSE money: it grants §4.6 relief ` +
        `to a quote asset whose reserves are counted in units FLOOR_SOL was never written in.\n` +
        `        IF BAGWORK GAINED A SECOND ARM ON PURPOSE, THREE THINGS MOVE TOGETHER:\n` +
        `          (1) the arm's floor must be a POLICY number in that asset's OWN base units, ` +
        `never a frozen price reading — that was FLOOR_QUOTE's mistake, and a dollar floor is ` +
        `UNAVAILABLE on this path, not merely declined (the hook's accounts come from an ` +
        `ExtraAccountMetaList written once at initialize, so no caller can deliver an oracle ` +
        `update);\n` +
        `          (2) the launchpad's creation path must ADMIT exactly that identity and no ` +
        `other — the two checks below move in the SAME change, not a release later;\n` +
        `          (3) and bagwork's SOL_DECIMALS cross-check in floor_decide must gain the new ` +
        `arm's scale, because that check is what keeps one leg from degrading into an assumed 9 ` +
        `(programs/sigma-bagwork/src/constants.rs says so in terms).\n` +
        `        THEN widen this check to the new set. Do not widen it first.`
    );
    check(
      createDoorShut || initQuoteDoorShut,
      `and the LAUNCHPAD NAMES A REFUSAL for pairing a BAGWORK launch with a quote asset ` +
        `bagwork cannot floor — ${[...createRefusals, ...initQuoteRefusals].join(", ") || "<none>"}`,
      `THE MINT-AXIS HOLE IS OPEN, AND IT IS THE ONE THE SCALE COUPLING ABOVE CANNOT SEE.\n` +
        `        Neither programs/sigma-launchpad/src/lib.rs's create_launch_bagwork nor its ` +
        `init_quote_config names a refusal for this pairing, so a creator can take a BAGWORK ` +
        `launch and give it ANY NINE-DECIMAL SPL MINT as its quote asset. That mint passes ` +
        `QUOTE_DECIMALS_SUPPORTED=${admitted} (InitQuoteConfig HAS NO ALLOWLIST — ` +
        `reject_hazardous_quote_mint reads mint EXTENSIONS only), it is not NATIVE_QUOTE, and ` +
        `floor_for_quote returns None for it.\n` +
        `        THE OUTCOME IS THE SAME SAFE-BUT-SILENT REGRESSION THE SCALE HALF DESCRIBES: ` +
        `FloorStatus::QuoteHasNoFloor, walled() true, §4.6 sub-floor relief permanently off for ` +
        `every holder on that launch. No test fails and no runtime error is raised. THE SCALE ` +
        `COUPLING ABOVE STAYS GREEN THROUGHOUT — 9 is in {9} — which is exactly how this ` +
        `survived review.\n` +
        `        DO NOT close it with a blanket quote-mint allowlist on init_quote_config. One ` +
        `was specified and PROVEN TO ADMIT THE EMPTY SET: native SOL is Pubkey::default(), the ` +
        `ABSENCE of a descriptor rather than a mint, and every registered stable is 6 or 8 dp, ` +
        `so the existing 9-dp gate already refuses them. A blanket refusal deletes the ` +
        `quote-market feature for plain launches, which have no §4.6 wall and never needed a ` +
        `floor.\n` +
        `        REFUSE THE BAGWORK PAIRING INSTEAD, and leave plain quote markets working: ` +
        `a LaunchpadError::…Quote… in create_launch_bagwork, or a refuse_bagwork_mint_if_passed ` +
        `at init_quote_config in the shape refuse_gold_mint_if_passed already uses for Gold ` +
        `(which is SOL-only for this same reason). Then this check reads it back by error name.`
    );
    // ⚠️ CONDITIONAL ON SOMETHING HAVING BEEN DONE, SO ONE HOLE REPORTS AS ONE
    // RED. While both doors stand open the check above says so once; this
    // second, narrower check fires only once a refusal EXISTS, and then says
    // whether it landed on the door that binds. A gate that prints two failures
    // for one defect gets read as noise, and this suite's recorded failure mode
    // is checks nobody reads.
    if (createDoorShut || initQuoteDoorShut) {
      check(
        initQuoteDoorShut || !iqcRunsAfterCreate,
        "and on the door that BINDS — init_quote_config, which can still run after a Bagwork launch exists",
        `THE REFUSAL LANDED ON THE DOOR THAT CANNOT SEE THE PAIRING.\n` +
          `        create_launch_bagwork ${createDoorShut ? "refuses" : "does not refuse"} a quote ` +
          `pairing, but init_quote_config still require!s only ` +
          `\`status == MarketStatus::Active && !finalized\` plus an untouched curve ` +
          `(QuoteConfigTooLate) — and create_launch_bagwork is what PRODUCES an Active, ` +
          `untouched market. So the order is: create the Bagwork launch, THEN name its quote ` +
          `asset. At create time there is no QuoteConfig to refuse; it is created afterwards, by ` +
          `a separate instruction, on a market that is already a Bagwork market.\n` +
          `        FIX IT AT init_quote_config, where the mint is knowable: refuse a mint hooked ` +
          `by sigma_bagwork, exactly as refuse_gold_mint_if_passed refuses a Gold mint there and ` +
          `for the same reason (Gold is SOL-only in this release). Keeping the create-door check ` +
          `as well is fine — belt and braces — but it is not the half that binds.\n` +
          `        THE ALTERNATIVE IS TO MAKE THIS GATE'S PREMISE FALSE: if init_quote_config is ` +
          `changed so it can no longer run on a live market, this check goes green on its own ` +
          `and the create door really is enough. Either is a decision; neither is a deletion.`
      );
    }
  }

  console.log(
    "\n── 12. AN ABSENT QUOTE DESCRIPTOR MEANS SOL — AND ONLY THE VENUE'S ORDERING MAKES THAT TRUE ──"
  );
  {
    // ⚠️ THIS IS THE INVARIANT DOING THE REAL SAFETY WORK ON THE FLOOR, AND
    //    BEFORE THIS SECTION IT WAS PINNED BY NOTHING AT ALL.
    //
    // sigma-bagwork's `floor_reading` maps a MISSING quote descriptor to
    // `(NATIVE_QUOTE, SOL_DECIMALS)` — on both venue legs — and `read_prefix`
    // returns `None` for any account that `data_is_empty()` or has the wrong
    // owner. So an absent descriptor does not refuse: it FABRICATES the one
    // quote asset that has a floor, at the one scale that floor accepts, and
    // `FLOOR_SOL` is then applied to reserves that may be any asset's base
    // units. On a six-decimal launch that is a power-of-ten misvaluation in the
    // PERMISSIVE direction — the wall LIFTS for bags it must never lift for.
    //
    // ⚠️ AND BAGWORK'S OWN DECIMALS CROSS-CHECK CANNOT CATCH IT. `floor_decide`
    // compares the descriptor's decimals against the expected 9; with the
    // descriptor absent the fabricated default IS 9, so it compares 9 against 9
    // and passes by construction. An earlier revision of bagwork's docblock
    // credited that check with preventing this misvaluation. It does not and
    // structurally cannot — it guards a descriptor that EXISTS and lies.
    //
    // WHAT ACTUALLY PREVENTS IT IS AN ORDERING INVARIANT IN TWO OTHER CRATES:
    //   (a) CREATED BEFORE THE VENUE CAN HOLD ANYTHING — the launchpad's
    //       `init_quote_config` require!s `real_sol_reserves == 0 &&
    //       total_contributed == 0 && ...` (`QuoteConfigTooLate`), and the DEX's
    //       `init_pool_quote` require!s `!graduated` plus an empty pool.
    //   (b) NEVER REMOVED — both descriptors are `init` (not `init_if_needed`)
    //       and neither carries a `close =` constraint, so their existence is
    //       MONOTONE for the life of the mint.
    // (a) + (b) mean "descriptor absent" can only coincide with "no quote funds
    // have ever existed", and such a launch really is SOL-denominated.
    //
    // ⚠️ NOTE WHAT DOES *NOT* PROTECT IT: bagwork's empty-reserves branch.
    // `INIT_VIRTUAL_SOL` seeds `m.virtual_sol` at market creation, so a curve
    // has non-zero reserves from birth and `NoVenueReserves` never fires on a
    // live market. The protection is entirely (a) + (b).
    //
    // THREE CRATES, SEPARATELY UPGRADEABLE, AND THE HAZARD IS PERMISSIVE — so
    // no test anywhere fails the day one of them drops its half. The halves are
    // parsed out of source here, never hardcoded, and the coupling is
    // CONDITIONAL on bagwork still defaulting: a future bagwork that REFUSES an
    // absent descriptor makes (a) and (b) unnecessary, and this section says so
    // rather than demanding them forever.
    const bwFloorLib = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-bagwork/src/lib.rs"),
      "utf8"
    );
    const lpLib = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-launchpad/src/lib.rs"),
      "utf8"
    );
    const dexLib = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-dex/src/lib.rs"),
      "utf8"
    );

    /** Brace-matched body after the first match of `locator`. Same reason as
     *  section 11: a lazy regex stops at the first `}` and silently shrinks what
     *  is searched.
     *
     *  ⚠️ `locator` IS A REGEX ANCHORED ON WHAT FOLLOWS THE NAME — `\(` for a
     *  function, `\s*<` for a generic — AND THAT IS NOT COSMETIC. The first
     *  version of this helper took a plain string and used `indexOf`, so
     *  renaming `fn floor_reading` to `fn floor_reading_v2` still matched on the
     *  PREFIX: the mutation run came back green and the vacuity proof passed for
     *  a reason that had nothing to do with the code. A renamed symbol must be
     *  UNFOUND, so that the non-vacuity checks below fire instead of the gate
     *  quietly evaluating something it was not asked about. */
    const bodyAfter = (src: string, locator: RegExp): string | null => {
      const m = locator.exec(src);
      if (!m) return null;
      const open = src.indexOf("{", m.index);
      if (open < 0) return null;
      let depth = 0;
      for (let i = open; i < src.length; i++) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}") {
          depth--;
          if (depth === 0) return src.slice(open + 1, i);
        }
      }
      return null;
    };
    /** The `#[account(...)]` attribute block immediately preceding a field
     *  declaration — paren-matched, so nested `token::mint = x` and the like do
     *  not truncate it. `null` when the field or its attribute is not found. */
    const attrBefore = (structBody: string, fieldDecl: string): string | null => {
      const at = structBody.indexOf(fieldDecl);
      if (at < 0) return null;
      const head = structBody.slice(0, at);
      const start = head.lastIndexOf("#[account(");
      if (start < 0) return null;
      let depth = 0;
      for (let i = head.indexOf("(", start); i < head.length; i++) {
        if (head[i] === "(") depth++;
        else if (head[i] === ")") {
          depth--;
          if (depth === 0) return head.slice(start, i + 1);
        }
      }
      return null;
    };

    // ── SIDE A — does bagwork still default an absent descriptor to SOL? ──
    const floorReading = bodyAfter(bwFloorLib, /\bfn floor_reading\s*\(/);
    const readPrefix = bodyAfter(bwFloorLib, /\bfn read_prefix\s*</);
    // ⚠️ NON-VACUITY FIRST, AND EVERY ONE OF THESE IS A WAY A RENAME COULD MAKE
    //    THE COUPLING BELOW SKIP FOR A REASON THAT IS NOT ABOUT THE CODE.
    check(
      floorReading !== null,
      "bagwork's floor_reading body was located and brace-matched",
      "no `fn floor_reading` in programs/sigma-bagwork/src/lib.rs. Everything in this " +
        "section would be vacuous — fix this gate's parser before trusting its verdict."
    );
    check(
      readPrefix !== null,
      "and read_prefix's body too — the function that turns an absent account into None",
      "no `fn read_prefix` in programs/sigma-bagwork/src/lib.rs; this gate cannot see " +
        "how an absent descriptor is represented."
    );
    const bothLegsRead =
      /read_prefix::<QuoteConfigPrefix>/.test(floorReading ?? "") &&
      /read_prefix::<PoolQuotePrefix>/.test(floorReading ?? "");
    check(
      bothLegsRead,
      "and it reads BOTH venue descriptors — QuoteConfigPrefix (curve) and PoolQuotePrefix (AMM)",
      "floor_reading no longer reads one of the two descriptor prefixes by name. Either " +
        "the shape changed (fix this parser) or a venue leg stopped consulting its " +
        "descriptor at all, which is a bigger change than this gate can vouch for."
    );
    const absentIsNone =
      /data_is_empty\(\)/.test(readPrefix ?? "") && /Ok\(None\)/.test(readPrefix ?? "");
    check(
      absentIsNone,
      "and read_prefix answers None for an account with no data (so 'absent' is reachable)",
      "read_prefix no longer maps `data_is_empty()` to `Ok(None)`. The premise of this " +
        "whole section — that a missing descriptor is indistinguishable from None — no " +
        "longer holds, and the section must be rewritten rather than deleted."
    );
    const solDefaults = [
      ...(floorReading ?? "").matchAll(/None\s*=>\s*\(\s*NATIVE_QUOTE\s*,\s*SOL_DECIMALS\s*\)/g),
    ].length;
    const defaultsToSol = solDefaults > 0;
    // ⚠️ `console.log`, NOT `check`. This line REPORTS which branch the section
    // takes; it asserts nothing, and a `check(true, ...)` here would print OK
    // for a fact nobody verified — the dead-check shape sections 3 and 8 of this
    // file were rewritten to remove. The assertions are below.
    console.log(
      `        ·  absent-descriptor default present on ${solDefaults} of floor_reading's 2 venue legs` +
        (defaultsToSol
          ? " — THE VENUE ORDERING BELOW IS LOAD-BEARING"
          : " — no default left, so (a) and (b) below are no longer required")
    );
    if (defaultsToSol && solDefaults !== 2) {
      check(
        false,
        "and the default is consistent across both legs",
        `only ${solDefaults} of the two legs defaults to SOL. One venue leg refusing an ` +
          "absent descriptor while the other fabricates SOL is a split rule, and whichever " +
          "leg still fabricates is the one carrying the hazard. Make both the same."
      );
    }

    // ── SIDE B(a) — the descriptor is created BEFORE the venue holds funds ──
    const iqc = bodyAfter(lpLib, /\bpub fn init_quote_config\s*\(/);
    const ipq = bodyAfter(dexLib, /\bpub fn init_pool_quote\s*\(/);
    check(
      iqc !== null,
      "the launchpad's init_quote_config body was located",
      "no `pub fn init_quote_config` in programs/sigma-launchpad/src/lib.rs; half (a) of " +
        "the invariant cannot be evaluated."
    );
    check(
      ipq !== null,
      "and the DEX's init_pool_quote body too",
      "no `pub fn init_pool_quote` in programs/sigma-dex/src/lib.rs; half (a) of the " +
        "invariant cannot be evaluated for the graduated venue."
    );
    const lpPreFunds =
      /QuoteConfigTooLate/.test(iqc ?? "") &&
      /real_sol_reserves\s*==\s*0/.test(iqc ?? "") &&
      /total_contributed\s*==\s*0/.test(iqc ?? "");
    const dexPreFunds =
      /!\s*p\.graduated/.test(ipq ?? "") &&
      /sol_reserves\s*==\s*0/.test(ipq ?? "") &&
      /token_reserves\s*==\s*0/.test(ipq ?? "");

    // ── SIDE B(b) — and it is never removed once created ──
    const iqcStruct = bodyAfter(lpLib, /\bpub struct InitQuoteConfig\s*</);
    const ipqStruct = bodyAfter(dexLib, /\bpub struct InitPoolQuote\s*</);
    check(
      iqcStruct !== null && ipqStruct !== null,
      "both descriptor account contexts were located — InitQuoteConfig and InitPoolQuote",
      "one of `pub struct InitQuoteConfig` / `pub struct InitPoolQuote` is missing; half " +
        "(b) of the invariant cannot be evaluated."
    );
    const qcAttr = attrBefore(iqcStruct ?? "", "pub quote_config:");
    const pqAttr = attrBefore(ipqStruct ?? "", "pub pool_quote:");
    check(
      qcAttr !== null && pqAttr !== null,
      "and each descriptor field's own #[account(...)] constraint was paren-matched",
      `unresolved: ${[qcAttr === null && "quote_config", pqAttr === null && "pool_quote"]
        .filter(Boolean)
        .join(", ")} — the field was renamed or lost its attribute. An account this gate ` +
        "cannot read is an account it cannot vouch for."
    );
    const createOnce = (attr: string | null) =>
      attr !== null &&
      /(^|[(,\s])init\s*,/.test(attr) &&
      !/init_if_needed/.test(attr) &&
      !/\bclose\b/.test(attr);
    const monotone = createOnce(qcAttr) && createOnce(pqAttr);
    // And no `close =` constraint anywhere in either program names a descriptor.
    const closeBlocksNamingDescriptor = (src: string, needles: string[]) =>
      [...src.matchAll(/#\[account\(([\s\S]*?)\)\]/g)]
        .map((m) => m[1])
        .filter((b) => /\bclose\s*=/.test(b) && needles.some((n) => b.includes(n)));
    const lpCloses = closeBlocksNamingDescriptor(lpLib, ["QuoteConfig", "QUOTE_SEED", "quote_config"]);
    const dexCloses = closeBlocksNamingDescriptor(dexLib, ["PoolQuote", "POOL_QUOTE_SEED", "pool_quote"]);

    // ── THE COUPLING ──
    if (defaultsToSol) {
      check(
        lpPreFunds,
        "(a) the launchpad REFUSES to name a quote asset once the curve has taken anything " +
          "— QuoteConfigTooLate over real_sol_reserves == 0 && total_contributed == 0",
        "THE FLOOR'S ABSENT-DESCRIPTOR DEFAULT JUST LOST ITS LAUNCHPAD HALF.\n" +
          "        programs/sigma-bagwork/src/lib.rs's floor_reading still maps a missing\n" +
          "        QuoteConfig to (NATIVE_QUOTE, SOL_DECIMALS), which GRANTS the 10 SOL floor.\n" +
          "        That is only correct while a QuoteConfig cannot come into existence AFTER the\n" +
          "        curve holds value — programs/sigma-launchpad/src/lib.rs's init_quote_config\n" +
          "        require!(real_sol_reserves == 0 && total_contributed == 0 && ..., \n" +
          "        QuoteConfigTooLate). Relax that and a market can hold quote funds during a\n" +
          "        window in which bagwork reads NO descriptor and therefore prices those funds\n" +
          "        as lamports against FLOOR_SOL.\n" +
          "        BAGWORK'S DECIMALS CROSS-CHECK WILL NOT SAVE YOU: with the descriptor absent\n" +
          "        the fabricated default is 9, so the check compares 9 against 9 and passes.\n" +
          "        The misvaluation is PERMISSIVE — the wall LIFTS for bags whose real quote\n" +
          "        value is far above the floor — so nothing reverts and no other test fails.\n" +
          "        EITHER keep this require!, OR make bagwork refuse an absent descriptor\n" +
          "        instead of defaulting to SOL. Do not delete this check to go green."
      );
      check(
        dexPreFunds,
        "(a) and the DEX refuses the same thing after graduation — !graduated plus " +
          "lp_supply/sol_reserves/token_reserves all zero",
        "THE FLOOR'S ABSENT-DESCRIPTOR DEFAULT JUST LOST ITS DEX HALF.\n" +
          "        programs/sigma-dex/src/lib.rs's init_pool_quote must keep require!(!p.graduated)\n" +
          "        and the empty-pool require!. Without them a graduated pool can hold quote\n" +
          "        reserves while its PoolQuote does not yet exist, and bagwork's floor_reading\n" +
          "        reads those reserves as lamports against FLOOR_SOL — the same permissive\n" +
          "        misvaluation as the launchpad half above, on the post-graduation leg."
      );
      check(
        monotone,
        "(b) and neither descriptor can be removed once created — both `init`, neither " +
          "`init_if_needed`, neither carrying a close constraint",
        "THE FLOOR'S ABSENT-DESCRIPTOR DEFAULT NOW HAS A WAY TO BECOME TRUE MID-LIFE.\n" +
          `        quote_config: ${qcAttr ?? "<unreadable>"}\n` +
          `        pool_quote:   ${pqAttr ?? "<unreadable>"}\n` +
          "        `init` is what makes descriptor existence MONOTONE: created once, before any\n" +
          "        funds, and never torn down. An `init_if_needed` or a `close` turns 'absent'\n" +
          "        from 'this launch is SOL-denominated' into 'somebody closed the account', and\n" +
          "        bagwork reads the second as the first — granting the 10 SOL floor to a launch\n" +
          "        denominated in something else. If a close path is genuinely needed, bagwork\n" +
          "        must stop defaulting FIRST."
      );
      check(
        lpCloses.length === 0 && dexCloses.length === 0,
        "(b) and no close constraint anywhere in either program names a quote descriptor",
        `found ${lpCloses.length + dexCloses.length} #[account(close = ...)] block(s) naming a ` +
          "quote descriptor:\n        " +
          [...lpCloses, ...dexCloses].map((b) => b.replace(/\s+/g, " ").trim()).join("\n        ") +
          "\n        See the (b) failure text above: a closable descriptor makes bagwork's " +
          "'absent means SOL' default reachable on a funded launch."
      );
    } else {
      // ⚠️ THE ONLY WAY THIS SECTION STOPS ASSERTING THE COUPLING IS THE RIGHT
      // FIX LANDING: bagwork refusing an absent descriptor instead of
      // fabricating SOL. Say so loudly rather than going quiet, and keep
      // reporting the venue halves so a reader can see whether they were kept
      // for their own reasons or dropped at the same time.
      console.log(
        "        ·  bagwork no longer fabricates SOL for an absent descriptor, so halves (a)\n" +
          "           and (b) are no longer load-bearing FOR THE FLOOR. They remain correct for\n" +
          "           their own reasons (a mid-curve redenomination is a 100,000x revaluation of\n" +
          "           live reserves) — section 12 simply no longer couples them to bagwork.\n" +
          `           Currently in place: launchpad=${lpPreFunds}, dex=${dexPreFunds}, ` +
          `descriptors monotone=${monotone}.`
      );
      check(
        absentIsNone === false || solDefaults === 0,
        "and the premise and the conclusion agree — no SOL default left to need the ordering",
        "this branch was taken while bagwork still fabricates SOL somewhere; the parse and " +
          "the branch disagree, which means this gate is reading something it does not " +
          "understand. Fix the parser."
      );
    }
  }

  console.log(
    "\n── 13. THE UNFLOORED-BAGWORK-QUOTE TRAP IS STRUCTURALLY CLOSED, IN EVERY LAYER ──"
  );
  {
    // ⚠️ WHY THIS SECTION EXISTS WHEN SECTION 11 IS RIGHT ABOVE IT.
    // Section 11 found the trap and asserted the two couplings that make it
    // VISIBLE: the launchpad must not admit a quote SCALE bagwork cannot floor,
    // and it must NAME A REFUSAL for a quote IDENTITY bagwork cannot floor.
    // "Names a refusal" was the right assertion for the state of the code at
    // the time and it is not enough now, because the refusal that existed when
    // §11 was written READ THE LAUNCH MINT OUT OF THE REMAINING ACCOUNTS and
    // every caller omitted it. §11 printed OK for a door that refused nobody,
    // and printed the qualifier underneath. THE SPEC THAT PASSED BY ASSERTING
    // THE TRAP STAYED OPEN IS THIS SUITE'S OWN RECORDED FAILURE, so this
    // section asserts the MECHANISM rather than the intention:
    //
    //   LAYER 1  creation is refused by the RUNTIME ACCOUNT MODEL — a
    //            `NativeQuoteLock` squatting the address `init_quote_config`
    //            must `init` on, so that instruction cannot land on a Bagwork
    //            market at all.
    //   LAYER 2  trading is refused in `buy_v2` and `sell_v2`, off a REQUIRED
    //            mint slot, so the fact cannot be omitted.
    //   LAYER 3  the admitted set is a COMPILED CONSTANT with a compile-time
    //            assert on it, which is the founder's requirement in terms: "a
    //            compile-time or build-time assertion, not a runtime branch
    //            that can be skipped".
    //
    // ⚠️ AND WHY THE RUST COMPILER CANNOT DO THIS SECTION'S JOB. The
    // compile-time assert in programs/sigma-launchpad/src/constants.rs pins the
    // allowlist's own length and nothing more. The other half of the coupling —
    // `floor_for_quote` — is a PRIVATE `fn` in a different crate: it is not
    // exported, not `const`, and not reachable from a `const _: () = assert!`
    // in the launchpad. No assert in either crate can compare the two sets. A
    // build-time script is the only place the comparison can live, which is why
    // this is layer 3's other half rather than a convenience.
    //
    // EVERY FACT BELOW IS PARSED FROM SOURCE, AND EVERY FILE IS RE-READ HERE
    // rather than inherited from §10/§11/§12 — a parse failure in another
    // section must not silently skip this one. That is this file's standing
    // rule and it has already paid for itself twice.
    const lpConstants13 = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-launchpad/src/constants.rs"),
      "utf8"
    );
    const lpLib13 = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-launchpad/src/lib.rs"),
      "utf8"
    );
    const bwLib13 = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-bagwork/src/lib.rs"),
      "utf8"
    );
    const bwConstants13 = fs.readFileSync(
      path.join(__dirname, "..", "programs/sigma-bagwork/src/constants.rs"),
      "utf8"
    );

    /** Comments out. NON-NEGOTIABLE for every parse in this section: the three
     *  docblocks this change added say `init`, `QUOTE_ALLOWLIST_9DP`,
     *  `refuse_unfloored_bagwork_trade` and `["quote_vault", mint]` repeatedly,
     *  in prose, while EXPLAINING the mechanism. A gate that reads those as the
     *  mechanism would stay green after the mechanism was deleted and only the
     *  prose left — which is §11's historical failure mode exactly, one axis
     *  over. Newlines are kept; whitespace is collapsed per use. */
    const strip13 = (s: string) =>
      s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
    /** Brace-matched body after a REGEX-anchored locator. Anchored on what
     *  FOLLOWS the name (`\(` for a fn, `\s*<` for a lifetime-generic struct)
     *  so a rename is UNFOUND rather than prefix-matched: `fn floor_reading_v2`
     *  satisfying an `indexOf("fn floor_reading")` is a bug this file has
     *  already shipped and reverted twice. */
    const bodyAfter13 = (src: string, locator: RegExp): string | null => {
      const m = locator.exec(src);
      if (!m) return null;
      const open = src.indexOf("{", m.index);
      if (open < 0) return null;
      let depth = 0;
      for (let i = open; i < src.length; i++) {
        if (src[i] === "{") depth++;
        else if (src[i] === "}") {
          depth--;
          if (depth === 0) return src.slice(open + 1, i);
        }
      }
      return null;
    };
    /** Paren-matched argument text after a regex-anchored locator — for
     *  `assert!( … )`, whose message may contain anything including a `;`. A
     *  `[^;]+` capture here would truncate on the first semicolon in a future
     *  message and the check would then fail for a parsing reason. */
    const parenAfter13 = (src: string, locator: RegExp): string | null => {
      const m = locator.exec(src);
      if (!m) return null;
      const open = src.indexOf("(", m.index);
      if (open < 0) return null;
      let depth = 0;
      for (let i = open; i < src.length; i++) {
        if (src[i] === "(") depth++;
        else if (src[i] === ")") {
          depth--;
          if (depth === 0) return src.slice(open + 1, i);
        }
      }
      return null;
    };

    /** An Anchor account context's slots, IN ORDER, each with its own
     *  `#[account(..)]` attribute and its declared type.
     *
     *  ⚠️ THE ATTRIBUTE IS ATTRIBUTED BY SEGMENT, NOT BY `lastIndexOf`. §12's
     *  `attrBefore` walks backwards from a field to the nearest `#[account(`,
     *  which is correct for the field it was written for and WRONG in general:
     *  a slot with NO attribute of its own inherits the PREVIOUS slot's, so an
     *  unannotated field reads as `mut` because its neighbour was. Several
     *  slots on these three structs carry no attribute at all
     *  (`quote_mint`, `system_program`, …), and reading a stale `init` onto one
     *  of them is exactly the kind of false fact this section is here to stop.
     *  So the body is cut into one segment per `pub <name>:` declaration and
     *  each slot gets only the attribute text that precedes IT. */
    type Slot13 = { name: string; attr: string; ty: string };
    const slotsOf13 = (structBody: string | null): Slot13[] | null => {
      if (structBody === null) return null;
      const src = strip13(structBody);
      const heads: { name: string; start: number; declEnd: number }[] = [];
      for (const m of src.matchAll(/\bpub\s+([A-Za-z_]\w*)\s*:/g))
        heads.push({ name: m[1], start: m.index, declEnd: m.index + m[0].length });
      return heads.map((h, i) => {
        const between = src.slice(i === 0 ? 0 : heads[i - 1].declEnd, h.start);
        const attrAt = between.indexOf("#[");
        const tyRegion = src.slice(h.declEnd, i + 1 < heads.length ? heads[i + 1].start : src.length);
        return {
          name: h.name,
          attr: attrAt < 0 ? "" : between.slice(attrAt).replace(/\s+/g, " ").trim(),
          ty: tyRegion
            .replace(/#\[[\s\S]*$/, "")
            .replace(/\s+/g, " ")
            .replace(/,\s*$/, "")
            .trim(),
        };
      });
    };
    /** `seeds = [FIRST_SEED, …]` → `FIRST_SEED`. The seed PREFIX is what makes
     *  two slots collide at one address, so it is the thing layer 1 depends on
     *  and the thing a one-sided rename breaks. */
    const seedHead13 = (attr: string): string | null => {
      const m = /seeds\s*=\s*\[\s*([A-Za-z_]\w*)\s*,/.exec(attr);
      return m ? m[1] : null;
    };
    /** Anchor `init` — the real constraint, not the word. `\binit\b` alone also
     *  matches `init_if_needed` (which does NOT fail on an occupied address and
     *  would therefore silently void layer 1) and the `init_` prefix of any
     *  future constraint. */
    const isInit13 = (attr: string) =>
      /(^|[(,\s])init\s*(,|\))/.test(attr) && !/init_if_needed/.test(attr);

    // ════════════════════════════════════════════════════════════════════════
    // 13a · LAYER 3 — THE ADMITTED SET IS A COMPILED CONSTANT, AND IT EQUALS
    //        THE SET BAGWORK HAS A FLOOR FOR
    // ════════════════════════════════════════════════════════════════════════
    // ⚠️ THIS IS THE COUPLING NOTHING ELSE IN THE REPO MAKES. §11 asserts
    // bagwork floors native SOL AND NOTHING ELSE, off bagwork's source alone;
    // it never opens the launchpad's allowlist, because when §11 was written
    // there was no allowlist to open. §13a is the other direction: whatever the
    // launchpad ADMITS at creation must be a set bagwork can FLOOR, with
    // set EQUALITY rather than containment, so the two can never drift apart in
    // either direction.
    //
    // THE SETS ARE COMPARED BY COUNT ON THE NON-NATIVE AXIS, AND THAT IS THE
    // WHOLE OF THE COMPARISON, FOR THE REASON THE CONSTANT'S OWN DOCBLOCK
    // GIVES: native SOL is `Pubkey::default()` — the ABSENCE of a quote
    // descriptor, not a mint — so it is not an address the allowlist could
    // list. Admission of native SOL is admission BY ABSENCE. Every OTHER
    // floored identity would have to be a real mint and would have to be
    // listed. So:
    //        |QUOTE_ALLOWLIST_9DP|  ===  (bagwork's NON-NATIVE floor arms)
    // Today that is 0 === 0, and the empty list is the DECISION — native SOL
    // only. Widen either side alone and this fails.
    //
    // ⚠️ THE INITIALIZER IS BRACKET-MATCHED, NOT CAPTURED UP TO THE FIRST `;`,
    //    AND THIS FILE ALREADY HAD THE SCAR BEFORE I RE-OPENED IT.
    // §11's `bwPubkeyExpr` carries the same warning for the same reason: the
    // value these constants hold IS `Pubkey::new_from_array([0u8; 32])`, and
    // there is a SEMICOLON INSIDE the array literal. A lazy `([\s\S]*?);`
    // capture stops at `…new_from_array([0u8` — so the entry count still came
    // out as 1 and looked right, while the identity reducer below was handed a
    // truncated expression it could not reduce. The mutation run caught it on
    // the case where BOTH sides named the same mint and the gate still went
    // red. Terminate on the matching `]` instead.
    const allowlistHead =
      /pub const QUOTE_ALLOWLIST_9DP\s*:\s*\[\s*([\w:]*\bPubkey)\s*;\s*(\d+)\s*\]\s*=\s*/.exec(
        strip13(lpConstants13)
      );
    const allowlistDecl = allowlistHead
      ? (() => {
          const src = strip13(lpConstants13);
          const open = src.indexOf("[", allowlistHead.index + allowlistHead[0].length - 1);
          if (open < 0) return null;
          let depth = 0;
          for (let i = open; i < src.length; i++) {
            if (src[i] === "[") depth++;
            else if (src[i] === "]") {
              depth--;
              if (depth === 0)
                return [allowlistHead[0], allowlistHead[1], allowlistHead[2], src.slice(open, i + 1)];
            }
          }
          return null;
        })()
      : null;
    const allowlistLen = allowlistDecl ? Number(allowlistDecl[2]) : null;
    /** The initializer's entries, split at DEPTH ZERO. A plain `split(",")`
     *  would shred `Pubkey::new_from_array([1, 2, 3, …])` into thirty-two
     *  "entries" and the count check below would then fail on a correct list —
     *  a gate that cannot be gone green against honestly is one somebody
     *  deletes. */
    const allowlistItems = allowlistDecl
      ? (() => {
          const body = allowlistDecl[3].trim().replace(/^\[/, "").replace(/\]$/, "");
          const out: string[] = [];
          let depth = 0;
          let cur = "";
          for (const ch of body) {
            if (ch === "(" || ch === "[") depth++;
            else if (ch === ")" || ch === "]") depth--;
            if (ch === "," && depth === 0) {
              out.push(cur);
              cur = "";
            } else cur += ch;
          }
          out.push(cur);
          return out.map((s) => s.replace(/\s+/g, "")).filter((s) => s.length > 0);
        })()
      : null;
    /** The initializer's own entry count, independent of the declared length.
     *  Rust would refuse a mismatch, so agreement is expected — which is
     *  exactly why it is worth asserting: a DISAGREEMENT means this gate's
     *  parser is wrong about one of the two, and every count below it is then
     *  untrustworthy. */
    const allowlistEntries = allowlistItems ? allowlistItems.length : null;
    check(
      allowlistDecl !== null && allowlistLen !== null && allowlistEntries !== null,
      allowlistLen !== null
        ? `the launchpad's admitted non-native quote set is a COMPILED CONSTANT — ` +
          `QUOTE_ALLOWLIST_9DP: [Pubkey; ${allowlistLen}]`
        : "the launchpad's admitted non-native quote set is a compiled constant — " +
          "QUOTE_ALLOWLIST_9DP NOT FOUND",
      "no `pub const QUOTE_ALLOWLIST_9DP: [Pubkey; N] = …;` in " +
        "programs/sigma-launchpad/src/constants.rs. THE FOUNDER'S REQUIREMENT NAMES THIS " +
        "SHAPE: \"the allowlist check must be a compile-time or build-time assertion, not a " +
        "runtime branch that can be skipped\". A set that exists only as a runtime `if` is " +
        "not machine-visible and this gate cannot read it. Either the constant was renamed " +
        "— teach this parser the new name in the same change — or it was DELETED, in which " +
        "case the admitted set is once again whatever the code happens to do."
    );
    check(
      allowlistLen !== null && allowlistEntries !== null && allowlistLen === allowlistEntries,
      `and its declared length and its initializer agree — ${allowlistLen} === ${allowlistEntries}`,
      `the type says [Pubkey; ${allowlistLen}] and the initializer holds ${allowlistEntries} ` +
        "entr(ies). Rust would not compile that, so the disagreement is THIS GATE'S PARSE " +
        "being wrong about one of the two — and the coupling below is counted off those " +
        "numbers. Fix the parser before trusting anything under this line."
    );

    // ── SIDE B — bagwork's floor arms, classified NATIVE vs NON-NATIVE ──
    // Re-parsed here, not borrowed from §11, per this file's standing rule.
    // §13 needs only the NON-NATIVE COUNT; §11 keeps ownership of the richer
    // "native SOL and nothing else" assertion and is not repeated.
    const floorBody13 = bodyAfter13(bwLib13, /\bfn floor_for_quote\s*\(/);
    const floorSrc13 = strip13(floorBody13 ?? "").replace(/\s+/g, " ");
    const guards13: string[] = [];
    for (const re of [
      /\bif\s+([^{}]+?)\s*\{\s*Some\(\(/g,
      /(?:^|[{,;]|=>)\s*([A-Za-z_][\w:]*(?:\s*\|\s*[A-Za-z_][\w:]*)*)\s*=>\s*\{?\s*Some\(\(/g,
    ]) {
      for (const m of floorSrc13.matchAll(re)) {
        const id =
          /^(?:[*&\s]*quote_mint\s*==\s*[*&\s]*([A-Za-z_][\w:]*)|[*&\s]*([A-Za-z_][\w:]*)\s*==\s*[*&\s]*quote_mint)$/.exec(
            m[1].trim()
          );
        const name = id ? (id[1] ?? id[2]) : /^[A-Za-z_][\w:]*$/.test(m[1].trim()) ? m[1].trim() : null;
        if (name && !guards13.includes(name)) guards13.push(name);
      }
    }
    const payloads13 = [...floorSrc13.matchAll(/Some\(\(/g)].length;
    // Resolved in bagwork's own constants.rs and classified BY VALUE. Anchored
    // on end-of-line, not on the first `;`: the value IS
    // `Pubkey::new_from_array([0u8; 32])` and there is a semicolon INSIDE the
    // array literal. §11 shipped that bug and the mutation run caught it.
    const bwPubkey13 = (name: string): string | null => {
      const m = new RegExp(`pub const ${name}\\s*:\\s*Pubkey\\s*=\\s*([^\\n]+?);[ \\t]*(?:\\n|$)`).exec(
        strip13(bwConstants13)
      );
      return m ? m[1].replace(/\s+/g, "") : null;
    };
    const NATIVE13 = /^Pubkey::(?:new_from_array\(\[0u8;32\]\)|default\(\))$/;
    const resolved13 = guards13.map((g) => ({ name: g, value: bwPubkey13(g) }));
    const nativeArms13 = resolved13.filter((r) => r.value !== null && NATIVE13.test(r.value));
    const nonNativeArms13 = resolved13.filter((r) => r.value !== null && !NATIVE13.test(r.value));
    const unresolved13 = resolved13.filter((r) => r.value === null);

    // ⚠️ NON-VACUITY BEFORE THE COUPLING. An empty arm set would make
    // `0 === allowlistLen` true by having nothing to disagree with — which is
    // the precise shape of the dead check this whole file keeps deleting.
    check(
      floorBody13 !== null && payloads13 > 0 && guards13.length === payloads13,
      `and bagwork's floor_for_quote was re-read independently — ${payloads13} payload(s), ` +
        `all attributed to a guard: {${guards13.join(", ")}}`,
      floorBody13 === null
        ? "no `fn floor_for_quote` in programs/sigma-bagwork/src/lib.rs. The arm count below " +
          "would be 0 for a PARSING reason, and `0 === 0` would then pass against an " +
          "allowlist nobody checked. Fix this parser before trusting the coupling."
        : `${guards13.length} of ${payloads13} payload(s) carry a guard this gate can reduce to ` +
          "ONE named constant. An arm it cannot see is an arm it counts as absent, and the " +
          "coupling below would then be asserted over a short set — understating the floored " +
          "side is the direction that goes GREEN while the trap reopens. Two shapes are read: " +
          "`if *quote_mint == X { Some((..)) }` and `X => Some((..))`. TEACH THIS PARSER any " +
          "new shape; do not relax the count."
    );
    check(
      resolved13.length > 0 && unresolved13.length === 0,
      `and every floor guard MUST resolve to a \`pub const … : Pubkey\` in bagwork's own constants.rs`,
      `unresolved: ${unresolved13.map((r) => r.name).join(", ") || "<nothing parsed at all>"} — ` +
        "no matching `pub const <NAME>: Pubkey = …;` in " +
        "programs/sigma-bagwork/src/constants.rs. An unresolved guard is classified NEITHER " +
        "native NOR non-native, so it drops out of the count and the coupling below silently " +
        "stops seeing it. Classification is BY VALUE, so a rename applied to both files is " +
        "legitimate; this failure is the ONE-SIDED rename."
    );
    // ⚠️ AND THE EMPTY ALLOWLIST IS ONLY CORRECT BECAUSE ADMISSION-BY-ABSENCE
    // EXISTS. If bagwork lost its native arm, "admitted = {native SOL}" would
    // couple to "floored = {}" and every Bagwork launch on this venue would be
    // permanently walled — the exact safe-but-silent regression §11 describes,
    // arrived at from the other end. An empty list would still equal zero
    // non-native arms, so the count coupling alone cannot see it.
    check(
      nativeArms13.length >= 1,
      `and bagwork still floors the identity the launchpad admits BY ABSENCE — ` +
        `${nativeArms13.map((r) => `${r.name} = ${r.value}`).join(", ") || "<none>"}`,
      "bagwork has no native-sentinel floor arm left, so NOTHING the launchpad admits has a " +
        "§4.6 floor.\n" +
        "        An empty QUOTE_ALLOWLIST_9DP means 'no non-native mint is admitted', not 'no " +
        "quote asset is admitted': a launch with no QuoteConfig is admitted by ABSENCE and is " +
        "the common case — every Bagwork launch is one. With no native arm, every one of them " +
        "reads FloorStatus::QuoteHasNoFloor, walled() is true, and §4.6's sub-floor relief is " +
        "off for every holder on the venue. Nothing reverts and no other test fails.\n" +
        "        The COUNT COUPLING BELOW CANNOT SEE THIS — an empty allowlist still equals " +
        "zero non-native arms — which is why it is asserted separately."
    );

    // ── THE COUPLING, BY IDENTITY AND NOT MERELY BY COUNT ──
    // ⚠️ COUNT EQUALITY IS NOT SET EQUALITY, AND THIS SECTION'S WHOLE REASON
    //    FOR EXISTING IS THAT A PROOF ON THE WRONG AXIS ALREADY COST THIS
    //    SUITE ITS CREDIBILITY ONCE. "One allowlisted mint and one non-native
    // floor arm" is satisfied by an allowlist naming mint A while bagwork
    // floors mint B — admitted-but-unfloored and floored-but-inadmissible at
    // the same time, which is the original trap wearing a matching pair of
    // numbers. So the two sides are reduced to a comparable IDENTITY and the
    // SETS are compared.
    //
    // Both sides are normalised to a canonical token. Where a spelling cannot
    // be reduced the gate says so and FAILS, rather than comparing two strings
    // it does not understand and reporting whatever falls out.
    /** A Pubkey expression reduced to a comparable token, or null when this
     *  gate cannot reduce it. The two crates may legitimately spell the same
     *  mint differently — a byte array here, a base58 literal there — so the
     *  comparison cannot be textual. */
    const pubkeyToken13 = (expr: string): string | null => {
      const e = expr.replace(/\s+/g, "");
      if (/^(?:[\w:]*Pubkey::)?default\(\)$/.test(e)) return "bytes:" + "0,".repeat(32);
      const fill = /^(?:[\w:]*Pubkey::)?new_from_array\(\[(\d+)u8;32\]\)$/.exec(e);
      if (fill) return "bytes:" + `${fill[1]},`.repeat(32);
      const arr = /^(?:[\w:]*Pubkey::)?new_from_array\(\[([\d,]+)\]\)$/.exec(e);
      if (arr) {
        const bytes = arr[1].split(",").filter((s) => s.length > 0);
        return bytes.length === 32 ? "bytes:" + bytes.map((b) => `${b},`).join("") : null;
      }
      const b58 = /^(?:pubkey!|[\w:]*Pubkey::from_str_const)\("([1-9A-HJ-NP-Za-km-z]+)"\)$/.exec(e);
      if (b58) return `b58:${b58[1]}`;
      return null;
    };
    const admittedTokens13 = (allowlistItems ?? []).map((e) => ({ expr: e, token: pubkeyToken13(e) }));
    const flooredTokens13 = nonNativeArms13.map((r) => ({
      expr: `${r.name} = ${r.value}`,
      token: pubkeyToken13(r.value!),
    }));
    const unreducible13 = [...admittedTokens13, ...flooredTokens13].filter((x) => x.token === null);
    // ⚠️ GUARDED SO AN EMPTY-SET PASS CANNOT BE MISREAD. "Every entry reduces"
    // is TRUE OF THE EMPTY SET, which is today's state — so on the empty set
    // this line reports the fact rather than asserting one, exactly as §11 and
    // §12 print their branch choices instead of calling check(true, …).
    if (admittedTokens13.length + flooredTokens13.length === 0) {
      console.log(
        "        ·  both sides are EMPTY, so the identity comparison below is the empty-set " +
          "identity — native SOL only, admitted by ABSENCE. The count check is what carries " +
          "the weight today; the identity reduction below starts asserting the moment either " +
          "side names a mint."
      );
    } else {
      check(
        unreducible13.length === 0,
        `and every named quote identity reduces to a comparable value — ` +
          `${admittedTokens13.length} admitted, ${flooredTokens13.length} floored`,
        `unreducible: ${unreducible13.map((x) => x.expr).join("  |  ")}\n` +
          "        This gate reduces `Pubkey::default()`, `Pubkey::new_from_array([Nu8; 32])`, " +
          "a literal 32-byte array, `pubkey!(\"…\")` and `Pubkey::from_str_const(\"…\")`. An " +
          "expression outside that set cannot be compared against the other crate's spelling " +
          "of the same mint, and this gate will NOT compare two strings it does not " +
          "understand and report whatever falls out — that is how a proof lands on the wrong " +
          "axis. TEACH THIS REDUCER the new spelling in the same change that introduces it."
      );
      const admittedSet13 = new Set(admittedTokens13.map((x) => x.token));
      const flooredSet13 = new Set(flooredTokens13.map((x) => x.token));
      const admittedUnfloored13 = admittedTokens13.filter((x) => !flooredSet13.has(x.token));
      const flooredInadmissible13 = flooredTokens13.filter((x) => !admittedSet13.has(x.token));
      check(
        unreducible13.length === 0 &&
          admittedUnfloored13.length === 0 &&
          flooredInadmissible13.length === 0,
        // Phrased as the REQUIREMENT, not as the happy-path fact: prefixed
        // with this gate's FAIL marker a bare "the two sets hold …" asserts
        // the very thing that just went red, and a red line that reads like a
        // green one is how a drift gets skimmed past. Same reason the branch
        // headlines below print their negative arm.
        "and the two sets MUST HOLD THE SAME IDENTITIES, not merely the same count",
        `admitted but UNFLOORED: ${admittedUnfloored13.map((x) => x.expr).join(", ") || "none"}\n` +
          `        floored but INADMISSIBLE: ${
            flooredInadmissible13.map((x) => x.expr).join(", ") || "none"
          }\n` +
          "        THE COUNTS CAN MATCH WHILE THE SETS DO NOT, AND THAT IS THE ORIGINAL TRAP " +
          "WITH ITS BOOKS BALANCED: an allowlist naming mint A beside a floor arm for mint B " +
          "means launches are created in an asset with no §4.6 floor while the floor that " +
          "exists is for an asset nobody can launch. Every 'admitted but unfloored' entry is " +
          "a live trap; every 'floored but inadmissible' arm is dead code that reads as a " +
          "capability. See the count check's failure text for which way to fix it."
      );
    }
    if (allowlistLen !== null) {
      check(
        allowlistLen === nonNativeArms13.length,
        `and THE SET THE LAUNCHPAD ADMITS EQUALS THE SET BAGWORK CAN FLOOR — ` +
          `${allowlistLen} allowlisted mint(s), ${nonNativeArms13.length} non-native floor arm(s)` +
          // The parenthetical is the PASSING reading, so it is gated on the
          // check's own predicate rather than on `allowlistLen === 0` alone:
          // the mutation run printed "native SOL only, the recorded decision"
          // on a FAIL line where the allowlist was empty and bagwork had grown
          // a second arm, which is the one state where that sentence is false.
          (allowlistLen === 0 && nonNativeArms13.length === 0
            ? " (native SOL only, by absence — the recorded decision)"
            : ""),
        `THE ADMITTED SET AND THE FLOORED SET HAVE DRIFTED APART.\n` +
          `        programs/sigma-launchpad/src/constants.rs — QUOTE_ALLOWLIST_9DP admits ` +
          `${allowlistLen} non-native mint(s).\n` +
          `        programs/sigma-bagwork/src/lib.rs — floor_for_quote has ` +
          `${nonNativeArms13.length} non-native arm(s): ` +
          `{${nonNativeArms13.map((r) => `${r.name} = ${r.value}`).join(", ") || "none"}}.\n` +
          `        WHICHEVER SIDE MOVED, THE DECISION TO MAKE IS THE SAME ONE AND IT IS NOT A ` +
          `DECISION THIS GATE CAN MAKE FOR YOU:\n` +
          `          · ALLOWLIST WIDER THAN THE FLOOR — the launchpad now admits a quote asset ` +
          `bagwork answers None for. That is the ORIGINAL TRAP, re-opened: the launch is ` +
          `created, it trades, and FloorStatus::QuoteHasNoFloor walls every holder at every bag ` +
          `size for life. Either give floor_for_quote an arm for that mint — a POLICY number in ` +
          `that asset's OWN base units, never a frozen price reading, and a dollar floor is ` +
          `UNAVAILABLE on this path (the hook's accounts come from an ExtraAccountMetaList ` +
          `written once at initialize, so no caller can deliver an oracle update) — or take the ` +
          `entry back out.\n` +
          `          · FLOOR WIDER THAN THE ALLOWLIST — bagwork can floor an asset creation ` +
          `will not admit. Harmless today and a LIE in the code: the arm is unreachable, and the ` +
          `next reader will budget for a capability that does not exist. Add the mint here, or ` +
          `delete the arm.\n` +
          `        THREE THINGS MOVE TOGETHER IF A SCALE ROUND REALLY DOES ADMIT A FLOORED ` +
          `NON-NATIVE ASSET — §11's own failure text has the full list, and this gate's share of ` +
          `it is: the allowlist entry, the floor arm, and the compile-time assert below, IN ONE ` +
          `CHANGE. Do not widen one and leave the gate red "until the rest lands": a red gate ` +
          `nobody can go green against is a gate somebody deletes.`
      );
    }

    // ── AND THE MACHINE-VISIBLE HALF, WHICH IS THE FOUNDER'S REQUIREMENT ──
    // ⚠️ MATCHED ON THE CONSTANT BEING *NAMED BY AN ASSERT*, NOT ON THE
    // ASSERT'S TEXT. Today it reads `QUOTE_ALLOWLIST_9DP.is_empty()`. If a
    // SCALE round legitimately admits one mint, that assert must become
    // `len() == 1` — and a gate pinned to `is_empty` would then be a red line
    // somebody has to delete to land a correct change, which is how checks
    // stop being trusted. What must never happen is the constant losing its
    // compile-time assert ALTOGETHER, because that is the line that forces
    // whoever widens the set to read the three layers. So: an assert must name
    // it, in any form.
    const constAsserts13 = (() => {
      const found: string[] = [];
      const src = strip13(lpConstants13);
      const re = /const\s+_\s*:\s*\(\s*\)\s*=\s*assert!/g;
      for (const m of src.matchAll(re)) {
        const args = parenAfter13(src.slice(m.index), /assert!/);
        if (args !== null) found.push(args.replace(/\s+/g, " "));
      }
      return found;
    })();
    const allowlistAsserted = constAsserts13.some((a) => /\bQUOTE_ALLOWLIST_9DP\b/.test(a));
    const decimalsAsserted = constAsserts13.some((a) => /\bQUOTE_DECIMALS_SUPPORTED\b/.test(a));
    check(
      constAsserts13.length > 0 && allowlistAsserted && decimalsAsserted,
      `and BOTH halves of the admitted set carry a COMPILE-TIME assert — ` +
        `${constAsserts13.length} \`const _: () = assert!\` in constants.rs, naming ` +
        `QUOTE_ALLOWLIST_9DP${allowlistAsserted ? "" : " (MISSING)"} and ` +
        `QUOTE_DECIMALS_SUPPORTED${decimalsAsserted ? "" : " (MISSING)"}`,
      `THE MACHINE-VISIBLE GATE IS GONE, AND IT IS A NAMED REQUIREMENT: "the allowlist ` +
        `check must be a compile-time or build-time assertion, not a runtime branch that can ` +
        `be skipped".\n` +
        `        parsed ${constAsserts13.length} \`const _: () = assert!(…)\` in ` +
        `programs/sigma-launchpad/src/constants.rs; QUOTE_ALLOWLIST_9DP named: ` +
        `${allowlistAsserted}; QUOTE_DECIMALS_SUPPORTED named: ${decimalsAsserted}.\n` +
        `        THE TWO ARE ONE FACT. The allowlist can be EMPTY only because the decimals ` +
        `gate already refuses every asset that would otherwise need naming — every registered ` +
        `dollar stable is 6 dp and every tokenised equity 8 dp, and the gate admits 9 alone. ` +
        `Widen the decimals gate and the empty list stops being the complete answer, silently. ` +
        `So both constants are pinned, and the asserts are what make a widening STOP THE CRATE ` +
        `COMPILING instead of quietly re-opening the trap.\n` +
        `        This check does NOT require the assert's text, only that an assert NAMES each ` +
        `constant — a SCALE round that legitimately admits one mint rewrites \`is_empty()\` as ` +
        `\`len() == 1\` and stays green. Deleting the assert is the failure.`
    );

    // ════════════════════════════════════════════════════════════════════════
    // 13b · LAYER 1 — CREATION IS REFUSED BY THE RUNTIME ACCOUNT MODEL
    // ════════════════════════════════════════════════════════════════════════
    // ⚠️ THE MECHANISM IS AN ADDRESS COLLISION, SO BOTH ENDS OF IT ARE PARSED.
    // `create_launch_bagwork` creates a typed, program-owned account at
    // ["quote_vault", mint]. `InitQuoteConfig.quote_vault` is Anchor `init` on
    // THAT SAME ADDRESS. An `init` onto an address already holding DATA under a
    // NON-SYSTEM OWNER fails inside the system program's `allocate`, during
    // `try_accounts`, before any handler in the launchpad runs. That is a
    // refusal no caller can skip and no omitted account can soften — which is
    // the whole reason it is the layer that closes the trap, and the reason §11
    // only ever managed to assert the intention.
    //
    // FOUR INDEPENDENT PROPERTIES HOLD IT UP, and dropping ANY ONE of them
    // re-opens creation silently:
    //   1. the lock slot EXISTS on CreateLaunchBagwork and is `init`;
    //   2. it has DATA and a non-system OWNER — a typed Anchor `Account<_, T>`
    //      with a `space`. A lamport-funded dataless PDA does NOT work:
    //      Anchor 0.31's generated `init` tops an existing lamport balance up
    //      to rent exemption and then calls `allocate` + `assign`, converting
    //      the squat into the very account it was meant to block;
    //   3. its seed PREFIX is the SAME CONSTANT as the InitQuoteConfig slot it
    //      blocks — a one-sided rename moves the squat off the address and
    //      nothing else notices;
    //   4. and the slot it blocks is still `init`. An `init_if_needed` there
    //      would stop failing on an occupied address.
    const clbStruct13 = bodyAfter13(lpLib13, /\bpub struct CreateLaunchBagwork\s*</);
    const iqcStruct13 = bodyAfter13(lpLib13, /\bpub struct InitQuoteConfig\s*</);
    const clbSlots13 = slotsOf13(clbStruct13);
    const iqcSlots13 = slotsOf13(iqcStruct13);
    check(
      clbSlots13 !== null && clbSlots13.length > 0 && iqcSlots13 !== null && iqcSlots13.length > 0,
      `this gate MUST be able to LOCATE the two account contexts behind layer 1 — ` +
        `CreateLaunchBagwork (${clbSlots13?.length ?? 0} slots) and ` +
        `InitQuoteConfig (${iqcSlots13?.length ?? 0} slots)`,
      `unlocated or empty: ${[
        (clbSlots13?.length ?? 0) === 0 && "CreateLaunchBagwork",
        (iqcSlots13?.length ?? 0) === 0 && "InitQuoteConfig",
      ]
        .filter(Boolean)
        .join(", ")} in programs/sigma-launchpad/src/lib.rs. Layer 1 cannot be evaluated at ` +
        "all, and §13b below would pass or fail for a PARSING reason. Fix this gate's parser " +
        "before trusting its verdict."
    );
    /** The lock slot, found BY ITS TYPE rather than by its field name. The
     *  field could reasonably be renamed; what cannot change without a
     *  decision is that a `NativeQuoteLock` is created here. */
    const lockSlot13 = (clbSlots13 ?? []).find((s) => /\bNativeQuoteLock\b/.test(s.ty)) ?? null;
    const lockSeed13 = lockSlot13 ? seedHead13(lockSlot13.attr) : null;
    /** The InitQuoteConfig slot the lock BLOCKS: the one whose seed prefix is
     *  the same constant. Found by collision, not by name — which is what
     *  makes a one-sided seed rename fail here instead of passing. */
    const blockedSlot13 =
      lockSeed13 === null
        ? null
        : (iqcSlots13 ?? []).find((s) => seedHead13(s.attr) === lockSeed13) ?? null;
    check(
      lockSlot13 !== null,
      // The headline must not ASSERT the fact when the check is red — the
      // mutation run printed "CreateLaunchBagwork.? creates a NativeQuoteLock"
      // next to a FAIL, and a gate whose failing line still reads like the
      // happy path is how a red gets skimmed past.
      lockSlot13 !== null
        ? `and CREATION IS CLOSED BY AN ACCOUNT, NOT BY A BRANCH — ` +
          `CreateLaunchBagwork.${lockSlot13.name} creates a NativeQuoteLock`
        : "and creation is closed by an account, not by a branch — NO NativeQuoteLock SLOT " +
          "ON CreateLaunchBagwork",
      "NO SLOT ON CreateLaunchBagwork DECLARES A `NativeQuoteLock`, SO NOTHING OCCUPIES THE " +
        "ADDRESS `init_quote_config` MUST CREATE.\n" +
        "        THE TRAP IS RE-OPENED AT CREATION TIME. A creator ships a Bagwork launch, " +
        "then calls init_quote_config naming any 9-decimal mint: the scale gate passes, the " +
        "mint is not NATIVE_QUOTE, floor_for_quote answers None, and every holder is walled at " +
        "20% at every bag size for the life of the launch. Nothing reverts; no other test " +
        "fails. §11's 'the launchpad NAMES A REFUSAL' check STAYS GREEN throughout, because " +
        "the belt-and-braces clause it reads still names its error — and that clause reads the " +
        "launch mint from the REMAINING ACCOUNTS, so a caller who omits it is not read at all. " +
        "THAT IS NOT A HYPOTHETICAL: it is what this suite shipped, and this check is the one " +
        "that was missing.\n" +
        "        DO NOT 'fix' it by appending an account to InitQuoteConfig. That instruction " +
        "is LIVE at the deployed commit and §13d below freezes its account list; an appended " +
        "slot breaks every deployed caller at runtime. The lock lives on " +
        "create_launch_bagwork, which post-dates the parity baseline and is free to change.\n" +
        "        AND NOT BY SQUATTING [\"quote\", mint] either — see the slot's own docblock: " +
        "six call sites read a QuoteConfig's mere EXISTENCE as 'this market is " +
        "quote-denominated', so occupying that address bricks every Bagwork launch instead of " +
        "protecting it."
    );
    if (lockSlot13) {
      check(
        isInit13(lockSlot13.attr),
        `and that slot MUST be Anchor \`init\` — created once, at creation, or not at all`,
        `CreateLaunchBagwork.${lockSlot13.name} is no longer a plain \`init\`:\n` +
          `        ${lockSlot13.attr || "<no #[account(..)] attribute at all>"}\n` +
          "        `init_if_needed` is the dangerous one and the easy mistake: it SUCCEEDS on " +
          "an address that already holds the account, so the lock stops being the thing that " +
          "makes a second creation fail. Without `init` at all, the account is never created " +
          "and layer 1 does not exist. Note the attribute text is read COMMENT-STRIPPED: the " +
          "docblocks around this slot discuss `init` at length, and prose is not a constraint."
      );
      check(
        /\bspace\s*=/.test(lockSlot13.attr) && /\bAccount\s*<'/.test(lockSlot13.ty),
        `and it is a TYPED, PROGRAM-OWNED account with DATA — ${lockSlot13.ty}`,
        `CreateLaunchBagwork.${lockSlot13.name} is ${lockSlot13.ty}, attribute ` +
          `${lockSlot13.attr || "<none>"}.\n` +
          "        A LAMPORT-FUNDED, SYSTEM-OWNED, DATALESS PDA DOES NOT BLOCK AN `init` — THIS " +
          "IS THE TRAP INSIDE THE FIX, AND IT WAS CAUGHT ONCE ALREADY.\n" +
          "        Anchor 0.31's generated `init` does not blindly call `create_account`: on a " +
          "target that already holds lamports it tops the balance up to rent exemption and then " +
          "calls `allocate` + `assign` (anchor-syn codegen/accounts/constraints.rs). `allocate` " +
          "refuses ONLY on non-empty data or a non-system owner. So a squat in the BIG_RED_SEED " +
          "/ GOLD_VAULT_SEED shape — SystemAccount, no data — is CONVERTED into the very " +
          "account it was meant to block, and layer 1 silently stops existing while still " +
          "looking exactly like itself in a diff.\n" +
          "        The lock must therefore keep BOTH properties: non-empty data (`space =`) and " +
          "a non-system owner (a typed `Account<'info, _>`, which Anchor assigns to this " +
          "program). The same mechanism that makes set_launch_referral one-shot."
      );
      check(
        !/\bclose\s*=/.test(lockSlot13.attr),
        "and NOTHING MAY CLOSE IT — the lock must be MONOTONE, like the descriptors §12 rests on",
        `CreateLaunchBagwork.${lockSlot13.name} carries a close constraint:\n` +
          `        ${lockSlot13.attr}\n` +
          "        A closable lock makes the refusal TEMPORARY: close it and init_quote_config " +
          "lands. §12 asserts the same monotonicity for the quote descriptors themselves and " +
          "for the same reason — 'absent' must mean 'never existed', not 'somebody closed it'."
      );
      check(
        lockSeed13 !== null && blockedSlot13 !== null,
        blockedSlot13 !== null
          ? `and IT SQUATS THE RIGHT ADDRESS — [${lockSeed13}, mint], which is also ` +
            `InitQuoteConfig.${blockedSlot13.name}'s address`
          : `and it squats the right address — NO InitQuoteConfig SLOT DERIVES FROM ` +
            `[${lockSeed13 ?? "<unparsed seed>"}, …]`,
        `the lock's seed prefix is ${lockSeed13 ?? "<unparsed>"} and NO slot on ` +
          "InitQuoteConfig derives from that constant.\n" +
          "        THE COLLISION IS THE ENTIRE MECHANISM. The lock blocks init_quote_config " +
          "only while the two PDAs are the SAME ADDRESS; a seed renamed or repointed on ONE " +
          "side moves the squat somewhere harmless and creation re-opens, with both files " +
          "still reading exactly as intended in isolation. That is why both ends are parsed " +
          "here and matched to each other rather than compared against a constant written " +
          "into this gate.\n" +
          "        If the seed was deliberately renamed on BOTH sides, note that " +
          "InitQuoteConfig's PDA is in the deployed IDL: §13d below and " +
          "verify-deployed-idl-parity §B will both fail, and they are right to."
      );
      if (blockedSlot13) {
        check(
          isInit13(blockedSlot13.attr),
          `and the slot it blocks MUST still be \`init\` — InitQuoteConfig.${blockedSlot13.name}`,
          `InitQuoteConfig.${blockedSlot13.name} is no longer a plain \`init\`:\n` +
            `        ${blockedSlot13.attr || "<no #[account(..)] attribute>"}\n` +
            "        Layer 1 works because an `init` onto an occupied address FAILS. An " +
            "`init_if_needed` there would find the lock already present and carry on, so the " +
            "squat would stop refusing anything — and because the refusal happens in " +
            "`try_accounts` rather than in a handler, NO LaunchpadError would change and no " +
            "test asserting an error code would notice."
        );
      }
    }

    // ════════════════════════════════════════════════════════════════════════
    // 13c · LAYER 2 — TRADING IS REFUSED, OFF A SLOT THAT CANNOT BE OMITTED
    // ════════════════════════════════════════════════════════════════════════
    // ⚠️ THE PROPERTY THAT MATTERS IS *NON-OMITTABILITY*, NOT THE CALL. §11's
    // creation-time refusal is real code that returns a real error and refuses
    // nobody, because the fact it needs arrives in `ctx.remaining_accounts` and
    // every caller leaves it out. `buy_v2` / `sell_v2` are different in exactly
    // the way that matters: they NAME the launch mint in a required slot, so
    // "is this a Bagwork launch" is readable with no new account and no change
    // to either frozen account list. So this sub-section asserts the call AND
    // the requiredness of the slot it reads.
    const buyV2Body13 = bodyAfter13(lpLib13, /\bpub fn buy_v2\s*</);
    const sellV2Body13 = bodyAfter13(lpLib13, /\bpub fn sell_v2\s*</);
    const tradeGuard13 = bodyAfter13(lpLib13, /\bfn refuse_unfloored_bagwork_trade\s*\(/);
    check(
      buyV2Body13 !== null && sellV2Body13 !== null && tradeGuard13 !== null,
      "this gate MUST be able to LOCATE the trade surface and its guard — buy_v2, sell_v2 " +
        "and refuse_unfloored_bagwork_trade",
      `unlocated: ${[
        buyV2Body13 === null && "pub fn buy_v2",
        sellV2Body13 === null && "pub fn sell_v2",
        tradeGuard13 === null && "fn refuse_unfloored_bagwork_trade",
      ]
        .filter(Boolean)
        .join(", ")} in programs/sigma-launchpad/src/lib.rs. Layer 2 cannot be evaluated — ` +
        "fix this parser, in the same change as the rename."
    );
    const guardErrors13 = [
      ...new Set([...(strip13(tradeGuard13 ?? "")).matchAll(/LaunchpadError::(\w+)/g)].map((m) => m[1])),
    ];
    check(
      tradeGuard13 !== null && guardErrors13.length > 0,
      `and the guard REFUSES by naming an error of its own — ${guardErrors13.join(", ") || "<none>"}`,
      "refuse_unfloored_bagwork_trade names no `LaunchpadError::` in its own body " +
        "(comment-stripped). A guard that returns Ok on every path is a no-op with a " +
        "reassuring name, which is worse than no guard at all: §11's creation-time clause is " +
        "already one qualified OK line and this suite does not need a second."
    );
    const callsGuard13 = (body: string | null) =>
      /\brefuse_unfloored_bagwork_trade\s*\(/.test(strip13(body ?? ""));
    const buyCalls13 = callsGuard13(buyV2Body13);
    const sellCalls13 = callsGuard13(sellV2Body13);
    check(
      buyCalls13 && sellCalls13,
      // The two booleans are IN the headline, not only in the detail: the
      // requirement reads true next to a FAIL, and the line names which leg
      // lost its call without the reader having to drop into the body.
      `and BOTH DIRECTIONS MUST CALL IT — buy_v2 ${buyCalls13 ? "does" : "DOES NOT"}, ` +
        `sell_v2 ${sellCalls13 ? "does" : "DOES NOT"}`,
      `buy_v2 calls it: ${buyCalls13}; sell_v2 calls it: ${sellCalls13}.\n` +
        "        BOTH, NOT EITHER. A gate on the buy alone still lets an existing bag be SOLD " +
        "into a market whose floor cannot be read — and the exit is what the §4.6 wall is " +
        "about, so the sell leg is the one that matters MORE. A gate on the sell alone lets new " +
        "money into the trap.\n" +
        "        buy_v2 and sell_v2 are the COMPLETE trade surface for an unfloored launch: " +
        "their quote_config is a REQUIRED Account<QuoteConfig>, so they are reachable only on a " +
        "market that has one, and the lamport path (buy/sell) refuses such a market outright " +
        "with QuoteMarketUseV2. Both legs here therefore means every leg.\n" +
        "        The call is matched COMMENT-STRIPPED. The docblocks on " +
        "refuse_unfloored_bagwork_quote name this function and these two instructions " +
        "repeatedly while explaining the layering; prose is not a call."
    );
    // ⚠️ AND THE FACT IT READS IS NOT OMITTABLE. This is the difference between
    // layer 2 and the creation-time clause §11 reads, stated as an assertion
    // rather than as a sentence in a docblock — because a sentence in a
    // docblock is precisely what the last round got wrong.
    const v2MintSlots13 = (["BuyV2", "SellV2"] as const).map((n) => {
      const slots = slotsOf13(bodyAfter13(lpLib13, new RegExp(`\\bpub struct ${n}\\s*<`)));
      return { struct: n, slot: (slots ?? []).find((s) => s.name === "mint") ?? null };
    });
    const omittableV2 = v2MintSlots13.filter(
      (x) => x.slot === null || /\bOption\s*</.test(x.slot.ty)
    );
    check(
      omittableV2.length === 0,
      "and the mint it reads MUST BE a REQUIRED slot on both — or the Bagwork fact becomes " +
        "omittable, the way the creation-time clause's already is",
      `omittable or absent: ${omittableV2
        .map((x) => `${x.struct}.mint ${x.slot ? `= ${x.slot.ty}` : "— NO SUCH SLOT"}`)
        .join("; ")}\n` +
        "        THIS IS THE WHOLE REASON LAYER 2 IS WORTH HAVING. The creation-time clause " +
        "reads the launch mint out of ctx.remaining_accounts, so a caller who omits it is not " +
        "read and is not refused — measured, not assumed: nothing under src/ builds an " +
        "init_quote_config transaction at all. An `Option<>` mint here would make layer 2 " +
        "exactly as skippable, and this crate DROPPED allow-missing-optionals, so a trailing " +
        "Option<> account is not even optional on the wire — the slot would be required and " +
        "the GUARD would still be skippable, which is the worst of both.\n" +
        "        Keep the mint a plain, required InterfaceAccount<Mint>. It is the same slot " +
        "GoldQuoteMarketUnsupported already reads, two lines earlier, in both instructions."
    );

    // ════════════════════════════════════════════════════════════════════════
    // 13d · THE WIRE BOUNDARY — THE FROZEN INSTRUCTIONS ARE STILL FROZEN
    // ════════════════════════════════════════════════════════════════════════
    // ⚠️ READ THIS BEFORE ADDING TO IT: verify-deployed-idl-parity §B IS THE
    //    AUTHORITY ON THIS QUESTION AND IS STRICTLY MORE COMPLETE THAN WHAT
    //    FOLLOWS. It rebuilds the baseline IDL from the deployed commit's own
    //    source with cargo and compares EVERY baseline instruction, account,
    //    type, event and error — args, discriminators, PDA seeds, layouts,
    //    error codes — dropping only `docs` and `msg`. Nothing here improves on
    //    that and nothing here should try.
    //
    // THIS SUB-SECTION EXISTS FOR TWO REASONS THAT ARE ABOUT *WHEN* §B RUNS,
    // NOT ABOUT WHAT IT CHECKS:
    //   · verify-deployed-idl-parity IS NOT IN `npm run verify:all`. Read
    //     package.json: verify:all runs forty-odd gates and that is not one of
    //     them, because it needs a Solana toolchain and a cargo rebuild of the
    //     baseline. verify:quote-registry IS in verify:all. So for anyone whose
    //     loop is `verify:all`, §B is not running at all.
    //   · §B compares the BUILT IDL in target/idl. An account appended to a
    //     frozen instruction in SOURCE, without a rebuild, is invisible to it;
    //     this reads source, needs no build, and runs in 0.3s.
    // The axes are therefore different (source-to-source here, artifact-to-
    // artifact there) and the overlap is deliberate. If §B is ever added to
    // verify:all, DELETE THIS SUB-SECTION rather than keeping two.
    //
    // ⚠️ AND THE BASELINE IS READ FROM GIT, NOT FROM target/idl-baseline/.
    // That directory is gitignored — §A of the parity gate regenerates it — so
    // it is ABSENT in a fresh worktree, and a check that silently skipped on a
    // missing file would be a dead check in exactly the environment where a new
    // agent is most likely to be editing these structs. `git show <sha>:<path>`
    // always works: the commit is in history and the comparison is source to
    // source.
    //
    // WHAT IT IS FOR. The founder's fix is layered, and the obvious wrong way
    // to build layer 1 is to append an account to InitQuoteConfig — it reads
    // better than squatting a vault seed and it BRICKS EVERY DEPLOYED CALLER,
    // because this crate dropped allow-missing-optionals so even a trailing
    // Option<> account is required on the wire. The five instructions added
    // since the baseline (claim_reflections, create_launch_bagwork,
    // create_launch_gold, create_launch_marketing, set_launch_referral) are NOT
    // compared by §B and their account lists are free to change — which is
    // precisely why layer 1 was built on create_launch_bagwork.
    const BASELINE_SHA_13 = "8d86e23b65d9ae2907c00286da8bf4612a827a20";
    const FROZEN_13 = ["InitQuoteConfig", "BuyV2", "SellV2"] as const;
    const baseLib13 = (() => {
      try {
        return execFileSync("git", ["show", `${BASELINE_SHA_13}:programs/sigma-launchpad/src/lib.rs`], {
          cwd: path.join(__dirname, ".."),
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
        });
      } catch {
        return null;
      }
    })();
    check(
      baseLib13 !== null,
      `the parity baseline's own source was read from git — ${BASELINE_SHA_13.slice(0, 8)}:` +
        `programs/sigma-launchpad/src/lib.rs`,
      `\`git show ${BASELINE_SHA_13.slice(0, 8)}:programs/sigma-launchpad/src/lib.rs\` failed.\n` +
        "        THIS IS NOT SKIPPED, DELIBERATELY. The frozen account lists are the one thing " +
        "in this change that can break software already running on devnet, and a check that " +
        "went quiet when it could not find its baseline would be absent exactly when a shallow " +
        "clone or a detached tree made it most needed.\n" +
        "        If the commit is genuinely unreachable (a shallow clone), fetch it: " +
        `\`git fetch origin ${BASELINE_SHA_13}\`. Do not replace the baseline with a nearer ` +
        "commit to go green — the point of the comparison is the DEPLOYED wire, and " +
        "verify-deployed-idl-parity pins the same sha."
    );
    if (baseLib13 !== null) {
      /** The wire-visible facts of one slot, in one string, matching the
       *  fields Anchor actually emits per account into the IDL: NAME and ORDER
       *  are the account list itself, `writable`/`signer`/`optional` are its
       *  flags, and the seed PREFIX stands in for the `pda`. Formatting and
       *  docs are excluded — a reflow must not read as a wire break, and §B
       *  already reports docs-only drift for the record.
       *
       *  ⚠️ `optional` IS IN HERE FOR A SPECIFIC REASON. Turning an account
       *  into `Option<..>` looks like the safe, additive way to name a new fact
       *  on a frozen instruction. IT IS NOT: this crate dropped
       *  allow-missing-optionals, so an `Option<>` account is still REQUIRED on
       *  the wire — and the flag change alone is a §B diff.
       *
       *  ⚠️ AND WHAT THIS DELIBERATELY DOES NOT COVER, SAID RATHER THAN
       *  IMPLIED: only the FIRST seed is read, so repointing a later seed
       *  (`market.mint` → `creator.key()`) changes the PDA and passes here.
       *  Instruction ARGS, discriminators and account TYPES are not read at
       *  all. verify-deployed-idl-parity §B compares every one of those off the
       *  built IDL and is the authority; this is the source-axis subset that
       *  runs inside verify:all. Do not read a green §13d as "the wire is
       *  safe" — read it as "the account LISTS did not move". */
      const wireOf13 = (s: Slot13) =>
        [
          s.name,
          /(^|[(,\s])mut\s*(,|\))/.test(s.attr) ? "mut" : "-",
          /\bSigner\s*</.test(s.ty) ? "signer" : "-",
          /\bOption\s*</.test(s.ty) ? "optional" : "-",
          seedHead13(s.attr) ?? "-",
        ].join(":");
      const broken13: string[] = [];
      const soft13: string[] = [];
      let compared13 = 0;
      for (const name of FROZEN_13) {
        const re = new RegExp(`\\bpub struct ${name}\\s*<`);
        const was = slotsOf13(bodyAfter13(baseLib13, re));
        const now = slotsOf13(bodyAfter13(lpLib13, re));
        if (!was || !now || was.length === 0 || now.length === 0) {
          broken13.push(
            `${name}: UNPARSEABLE — baseline ${was?.length ?? "null"} slot(s), current ` +
              `${now?.length ?? "null"}. A struct this gate cannot read on BOTH sides is a ` +
              `struct it cannot vouch for; it is reported as a FAILURE, never skipped.`
          );
          continue;
        }
        compared13 += 1;
        const a = was.map(wireOf13);
        const b = now.map(wireOf13);
        if (a.join(" | ") !== b.join(" | ")) {
          broken13.push(
            `${name} (${was.length} → ${now.length} accounts)\n` +
              `          baseline: ${a.join(" | ")}\n` +
              `          current:  ${b.join(" | ")}\n` +
              `          added:   ${b.filter((x) => !a.includes(x)).join(", ") || "none"}\n` +
              `          removed: ${a.filter((x) => !b.includes(x)).join(", ") || "none"}`
          );
        } else if (was.map((s) => s.attr).join("|") !== now.map((s) => s.attr).join("|")) {
          soft13.push(name);
        }
      }
      // ⚠️ NON-VACUITY, AND IT IS THE WHOLE RISK OF A PARSE-BASED COMPARISON.
      // Both sides are parsed by the SAME parser, so a parser that returns an
      // empty list for both compares `[] === []` and prints OK. The count is
      // asserted, not printed.
      check(
        compared13 === FROZEN_13.length,
        `and all ${FROZEN_13.length} frozen instructions were parsed on BOTH sides — ` +
          FROZEN_13.join(", "),
        `${compared13} of ${FROZEN_13.length} compared. The unparsed ones are listed in the ` +
          "next failure. Both sides go through the SAME parser, so `[] === []` would print OK " +
          "for a struct neither side could read — which is why this count is an assertion."
      );
      check(
        broken13.length === 0,
        `and THE FROZEN ACCOUNT LISTS ARE UNCHANGED since ${BASELINE_SHA_13.slice(0, 8)} — ` +
          FROZEN_13.map((n) => {
            const s = slotsOf13(bodyAfter13(lpLib13, new RegExp(`\\bpub struct ${n}\\s*<`)));
            return `${n} ${s?.length ?? "?"}`;
          }).join(", ") +
          " accounts, same names, order, writable/signer/optional flags and PDA seed prefixes",
        `A DEPLOYED INSTRUCTION'S ACCOUNT LIST MOVED. THIS BRICKS EVERY CALLER ALREADY ` +
          `RUNNING.\n        ` +
          broken13.join("\n        ") +
          `\n        init_quote_config, buy_v2 and sell_v2 are LIVE at ` +
          `${BASELINE_SHA_13.slice(0, 8)}. An account added, removed or reordered changes the ` +
          `instruction's wire format: every existing client builds a transaction the program no ` +
          `longer accepts, and it fails in try_accounts at RUNTIME. A trailing \`Option<>\` is ` +
          `NOT an escape — this crate dropped allow-missing-optionals, so an optional account ` +
          `is still required on the wire.\n` +
          `        IF YOU GOT HERE TRYING TO CLOSE THE UNFLOORED-QUOTE TRAP, THIS IS THE WRONG ` +
          `DOOR, AND IT IS THE PREDICTABLE WRONG DOOR. Naming the launch mint in ` +
          `InitQuoteConfig is the version that reads best and it is unshippable. The working ` +
          `answer is §13b's: squat the PDA that instruction must create, from ` +
          `create_launch_bagwork — which POST-DATES this baseline, is not compared by ` +
          `verify-deployed-idl-parity §B, and whose account list is therefore free to change. ` +
          `The other four post-baseline instructions (claim_reflections, create_launch_gold, ` +
          `create_launch_marketing, set_launch_referral) are equally free.\n` +
          `        THIS CHECK READS SOURCE AND NEEDS NO BUILD. verify-deployed-idl-parity §B is ` +
          `the authority and compares args, discriminators and layouts too — run it before you ` +
          `trust any judgement about the wire — but it is NOT in verify:all and it compares the ` +
          `BUILT IDL, so it cannot see an un-rebuilt source edit. Do not relax either.`
      );
      if (soft13.length > 0) {
        console.log(
          `        ·  constraint text (not the account list) differs from ` +
            `${BASELINE_SHA_13.slice(0, 8)} on ${soft13.join(", ")} — names, order, mut/signer ` +
            `and PDA seeds all match, so this is NOT a wire break. Reported for the record; ` +
            `verify-deployed-idl-parity §B is the check that compares the built IDL in full.`
        );
      }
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
