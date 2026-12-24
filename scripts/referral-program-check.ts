// Money proof for the referral program rule sheet. Imports the REAL exported
// functions from src/lib/referralProgram.ts (and, through them, the master
// revenue model in src/lib/launchpad/fees.ts) — nothing is re-derived here.
// No DB, no RPC. Same tsx self-test convention as referral-resolve-check.ts.
//
// Run: npx tsx scripts/referral-program-check.ts
import {
  REFERRAL_MATRIX_PLAN_USD,
  REFERRAL_FOUNDER_PLAN_USD,
  REFERRAL_SUB_PCT_MATRIX,
  REFERRAL_SUB_PCT_FOUNDER,
  REFERRAL_VOLUME_BPS,
  REFERRAL_VOLUME_LABEL,
  REFERRAL_VOLUME_MAX_MARKET_CAP_USD,
  referralSubCutCents,
  referralSubCutAtListUsd,
  referralVolumeBpsAtMarketCap,
  referralVolumeCut,
  isAboveReferralVolumeCeiling,
  verifyReferralRuleSheet,
  badgesGrantReferralAccess,
} from "../src/lib/referralProgram";
import { affiliateCutCents } from "../src/lib/stripe";
import {
  computeTradeFees,
  getTokenTradeFees,
  computeTradeFeeAmounts,
  FEE_TIERS,
} from "../src/lib/launchpad/fees";

let failures = 0;
function ok(label: string, cond: boolean, extra = "") {
  if (cond) console.log(`  ✓ ${label}`);
  else {
    failures++;
    console.error(`  ✗ ${label}${extra ? ` — ${extra}` : ""}`);
  }
}
const usd = (n: number) => `$${n.toFixed(2)}`;
const pad = (s: string, n: number) => s.padEnd(n);
const padL = (s: string, n: number) => s.padStart(n);

/* ── 0. Rule sheet reconciles with the master revenue model ─────────── */
console.log("\n[rule sheet ↔ fees.ts]");
const drift = verifyReferralRuleSheet();
ok("no drift from the founder-specified numbers", drift.length === 0, drift.join("; "));

/* ── 0b. WHO MAY EARN: EVERY ACCOUNT ────────────────────────────────── */
// Founder, 2026-12-23: "Referrals will go to anyone signed up, we had other
// thoughts on this but referrals will be for everyone moving forward."
//
// This section used to prove the GATE: true for a $18 Matrix subscriber or a
// $9 Delta seat, false for everyone else (an ORG owner with no seat, a
// founder badge, a granted platform Delta, nobody at all). It now proves the
// opposite for the same ten holders, deliberately: each of them, including
// the account that holds nothing, may earn. A change that brings any gate
// back makes these fail, which is the point: who is paid is the founder's
// rule, and it is pinned here.
//
// The predicate tested is the one the server asks (badgesGrantReferralAccess;
// the DB-backed wrappers in src/lib/referral.ts are this function and nothing
// else now).
console.log("\n[who may earn · every account]");
const badgeCases: { label: string; badges: { kind?: string | null }[] | null | undefined }[] = [
  { label: "no badges at all", badges: [] },
  { label: "nothing known about the account", badges: undefined },
  { label: "badge layer answered null", badges: null },
  { label: "$18 Matrix subscriber", badges: [{ kind: "GREEN_MATRIX" }] },
  { label: "$9 Delta seat holder", badges: [{ kind: "DELTA" }] },
  { label: "Matrix + Delta", badges: [{ kind: "GREEN_MATRIX" }, { kind: "DELTA" }] },
  { label: "$99 ORG owner ONLY (gold check)", badges: [{ kind: "ORG" }] },
  { label: "FOUNDER badge only", badges: [{ kind: "FOUNDER" }] },
  { label: "PLATFORM_DELTA (granted, unbilled)", badges: [{ kind: "PLATFORM_DELTA" }] },
  { label: "malformed badge (no kind)", badges: [{ kind: null }] },
];
console.log(`\n  ${pad("holder", 38)} ${padL("may earn?", 10)}`);
console.log(`  ${"-".repeat(49)}`);
for (const c of badgeCases) {
  const got = badgesGrantReferralAccess(c.badges);
  console.log(`  ${pad(c.label, 38)} ${padL(String(got), 10)}`);
  ok(`${c.label} → may earn`, got === true);
}
ok("with no argument at all → may earn", badgesGrantReferralAccess() === true);

/* ── 1. SUBSCRIPTION SIDE — 39% of $18, 20% of $99 ──────────────────── */
console.log("\n[subscription side]");
console.log(
  `\n  ${pad("plan", 10)} ${padL("list", 8)} ${padL("rate", 6)} ${padL(
    "cut ¢", 8
  )} ${padL("cut $", 9)}`
);
console.log(`  ${"-".repeat(44)}`);
const subRows = [
  { plan: "MATRIX" as const, list: REFERRAL_MATRIX_PLAN_USD },
  { plan: "FOUNDER" as const, list: REFERRAL_FOUNDER_PLAN_USD },
];
for (const r of subRows) {
  const cents = referralSubCutCents(r.list * 100, r.plan);
  console.log(
    `  ${pad(r.plan, 10)} ${padL(usd(r.list), 8)} ${padL(
      `${r.plan === "MATRIX" ? REFERRAL_SUB_PCT_MATRIX : REFERRAL_SUB_PCT_FOUNDER}%`,
      6
    )} ${padL(String(cents), 8)} ${padL(usd(cents / 100), 9)}`
  );
}
ok("39% of $18 = 702¢ ($7.02)", referralSubCutCents(1800, "MATRIX") === 702);
ok("20% of $99 = 1980¢ ($19.80)", referralSubCutCents(9900, "FOUNDER") === 1980);
ok("list helper agrees: MATRIX $7.02", referralSubCutAtListUsd("MATRIX") === 7.02);
ok("list helper agrees: FOUNDER $19.80", referralSubCutAtListUsd("FOUNDER") === 19.8);
ok(
  "NOT the superseded flat model ($7.00 / $19.00)",
  referralSubCutCents(1800, "MATRIX") !== 700 &&
    referralSubCutCents(9900, "FOUNDER") !== 1900
);
// The incumbent shim must produce identical cents — no payout moves.
ok(
  "affiliateCutCents('membership') === referralSubCutCents(MATRIX)",
  affiliateCutCents(1800) === referralSubCutCents(1800, "MATRIX")
);
ok(
  "affiliateCutCents('org') === referralSubCutCents(FOUNDER)",
  affiliateCutCents(9900, "org") === referralSubCutCents(9900, "FOUNDER")
);
// The env var that had drifted to 40 must no longer be able to move the rate.
process.env.AFFILIATE_PERCENTAGE = "40";
ok(
  "AFFILIATE_PERCENTAGE env can no longer override 39%",
  referralSubCutCents(1800, "MATRIX") === 702 && REFERRAL_SUB_PCT_MATRIX === 39
);
// Org invoices include seats (pre-existing base, reported not changed).
const orgWith3Seats = (99 + 3 * 9) * 100;
console.log(
  `\n  org invoice w/ 3 seats: ${usd(orgWith3Seats / 100)} → 20% = ${usd(
    referralSubCutCents(orgWith3Seats, "FOUNDER") / 100
  )}  (rate applies to the whole invoice — pre-existing behaviour)`
);

/* ── 2. VOLUME SIDE — the DEX referral leg, as a rate on volume ─────── */
// ⚠️ THE HEADING TYPED 0.15% WHILE EVERY ASSERTION BELOW READ 0.10%. The
// migration that moved the DEX referral leg to 10 bps updated the checks and
// left the two labels, so this gate PRINTED the superseded rate to whoever ran
// it, directly above eight green ticks proving the other number. Interpolated
// from REFERRAL_VOLUME_LABEL now, so the heading cannot disagree with the
// constant it is introducing.
console.log(`\n[volume side · ${REFERRAL_VOLUME_LABEL} under the ceiling]`);
console.log(
  `\n  ${padL("volume USD", 14)} ${padL("bps", 5)} ${padL("referral cut", 14)}`
);
console.log(`  ${"-".repeat(35)}`);
const volumes = [100, 1_000, 10_000, 250_000, 1_000_000];
const UNDER = 5_000_000; // a market cap comfortably under the ceiling
for (const v of volumes) {
  console.log(
    `  ${padL(v.toLocaleString(), 14)} ${padL(
      String(referralVolumeBpsAtMarketCap(UNDER)),
      5
    )} ${padL(usd(referralVolumeCut(v, UNDER)), 14)}`
  );
}
ok(`${REFERRAL_VOLUME_LABEL} of $100 = $0.10`, referralVolumeCut(100, UNDER) === 0.1);
ok(`${REFERRAL_VOLUME_LABEL} of $1,000 = $1.00`, referralVolumeCut(1_000, UNDER) === 1);
ok(`${REFERRAL_VOLUME_LABEL} of $10,000 = $10.00`, referralVolumeCut(10_000, UNDER) === 10);
ok(`${REFERRAL_VOLUME_LABEL} of $250,000 = $250.00`, referralVolumeCut(250_000, UNDER) === 250);
ok(`${REFERRAL_VOLUME_LABEL} of $1,000,000 = $1,000.00`, referralVolumeCut(1_000_000, UNDER) === 1000);
ok("rate is 10 bps", REFERRAL_VOLUME_BPS === 10);

/* ── 3. THE $15M CEILING — at / just under / just over ──────────────── */
console.log("\n[$15M market-cap ceiling · evaluated PER-TRADE at trade time]");
const CEIL = REFERRAL_VOLUME_MAX_MARKET_CAP_USD;
const capCases: { label: string; mc: number | null }[] = [
  { label: "$14,999,999.99 (just under)", mc: CEIL - 0.01 },
  { label: "$14,999,999 (just under)", mc: CEIL - 1 },
  { label: "$15,000,000 (exactly AT)", mc: CEIL },
  { label: "$15,000,001 (just over)", mc: CEIL + 1 },
  { label: "$50,000,000 (well over)", mc: 50_000_000 },
  { label: "null market cap (defaults below)", mc: null },
];
const TRADE = 10_000; // $10k notional
console.log(
  `\n  ${pad("market cap", 32)} ${padL("above?", 7)} ${padL("bps", 5)} ${padL(
    `cut on ${usd(TRADE)}`, 16
  )}`
);
console.log(`  ${"-".repeat(63)}`);
for (const c of capCases) {
  console.log(
    `  ${pad(c.label, 32)} ${padL(
      String(isAboveReferralVolumeCeiling(c.mc)),
      7
    )} ${padL(String(referralVolumeBpsAtMarketCap(c.mc)), 5)} ${padL(
      usd(referralVolumeCut(TRADE, c.mc)),
      16
    )}`
  );
}
ok("just UNDER $15M → 10 bps", referralVolumeBpsAtMarketCap(CEIL - 1) === 10);
ok("EXACTLY $15M → 0 bps (boundary is inclusive-above)", referralVolumeBpsAtMarketCap(CEIL) === 0);
ok("just OVER $15M → 0 bps", referralVolumeBpsAtMarketCap(CEIL + 1) === 0);
ok("null market cap → 10 bps (treated as below)", referralVolumeBpsAtMarketCap(null) === 10);

/* ── 4. The slice NEVER reaches House — undelegated or above the cap ── */
// TWO DIFFERENT QUESTIONS, AND NEITHER ANSWER IS "HOUSE":
//   · BELOW the cap with nobody named — the common case — the 10 bps stays in
//     the CREATOR's leg it was carved from. Sigma's leg is byte-identical to
//     the referred one.
//   · AT/ABOVE the cap the whole schedule changes (130 → 30 bps) and the slice
//     is simply never charged; the TRADER keeps it.
//
// ⚠️ THIS SECTION ASSERTED THE RETIRED FOLD AND WAS THE ONE RED CHECK IN
// verify:all. It read `house === 70` on the unreferred DEX trade, carried over
// from the four-leg model where Sigma took 60 under two names. sigma-dex's
// `compute_fees` adds the slice to `creator` on every non-`Payable` referrer
// state and `computeTradeFeesForTier` mirrors it (`referralInsideCreator`), so
// 70 was unreachable — and a gate asserting an unreachable number is not a
// weak gate, it is a FAILING one.
//
// EVERY FIGURE BELOW IS READ FROM THE TIER TABLE. The old block typed 70, 125,
// 30 and 5 as literals, which is how it came to assert a house figure no code
// produces and to print a "125" total that was never dex_standard's 130. A
// literal cannot notice the model moving; these cannot drift from it at all.
const STD = FEE_TIERS.dex_standard.split;
const LARGE = FEE_TIERS.dex_large.split;
console.log("\n[what happens to the slice — undelegated, and above the ceiling]");
const belowRef = getTokenTradeFees(
  { graduated: true, marketCapUsd: CEIL - 1 },
  { hasReferrer: true }
);
const belowNoRef = getTokenTradeFees(
  { graduated: true, marketCapUsd: CEIL - 1 },
  { hasReferrer: false }
);
const above = getTokenTradeFees(
  { graduated: true, marketCapUsd: CEIL },
  { hasReferrer: true }
);
console.log(
  `\n  ${pad("case", 40)} ${padL("total", 6)} ${padL("ref", 5)} ${padL(
    "house", 6
  )} ${padL("creator", 8)} ${padL("lp", 4)}`
);
console.log(`  ${"-".repeat(72)}`);
for (const [label, b] of [
  ["under $15M, WITH team wallet", belowRef],
  ["under $15M, NONE named (creator keeps)", belowNoRef],
  ["at/above $15M (tier changes)", above],
] as const) {
  const r = b.recipients;
  console.log(
    `  ${pad(label, 40)} ${padL(String(b.totalBps), 6)} ${padL(
      String(r.referral), 5
    )} ${padL(String(r.house), 6)} ${padL(String(r.creator), 8)} ${padL(
      String(r.lp), 4
    )}`
  );
}
ok(
  `under, DELEGATED: the team wallet takes ${STD.referral} bps and the creator keeps ${
    STD.creator - STD.referral
  }`,
  belowRef.recipients.referral === STD.referral &&
    belowRef.recipients.creator === STD.creator - STD.referral
);
ok(
  `under, UNDELEGATED: the ${STD.referral} bps stays with the CREATOR — their whole ${STD.creator}, nothing to house`,
  belowNoRef.recipients.referral === 0 && belowNoRef.recipients.creator === STD.creator,
  `creator realised ${belowNoRef.recipients.creator} where their gross leg is ${STD.creator}`
);
// ⚠️ THE LOAD-BEARING ONE, AND IT IS AN EQUALITY ACROSS TWO BREAKDOWNS.
// Sigma's leg is a function of the fee ALONE: it must not move by one bps
// depending on whether a creator happened to delegate. Asserted as
// referred === unreferred === the tier's own constant, because each of the
// three forms on its own is satisfiable by the retired model:
//   · `house === STD.house` alone passes if BOTH paths are wrong together.
//   · `referred === unreferred` alone passes if both drifted to 70.
// The retired fold produces 60 referred / 70 unreferred and fails the pair;
// a uniform drift to 70 fails the constant. Both at once is the property.
ok(
  `and HOUSE IS ${STD.house} IN BOTH STATES — Sigma never notices the delegation`,
  belowNoRef.recipients.house === STD.house && belowRef.recipients.house === STD.house,
  `house was ${belowRef.recipients.house} referred / ${belowNoRef.recipients.house} unreferred against a constant of ${STD.house}`
);
// The three legs ARE the total on a carve-out tier — the slice is inside the
// creator's, not a fourth addend. Checked in the state where it is folded in,
// which is the state the old `house === 70` assertion silently redefined.
ok(
  `and the three legs are the whole ${belowNoRef.totalBps} — the slice is not a fourth term`,
  belowNoRef.recipients.creator + belowNoRef.recipients.house + belowNoRef.recipients.lp ===
    belowNoRef.totalBps
);
ok("above ceiling: referral 0 bps", above.recipients.referral === 0);
ok(
  `above ceiling: the slice is NOT folded to house — the whole schedule drops ${belowNoRef.totalBps}→${above.totalBps}`,
  above.totalBps === FEE_TIERS.dex_large.totalBps && above.recipients.house === LARGE.house
);
ok(
  "above ceiling: house is NOT enriched by the referral slice",
  above.recipients.house < belowNoRef.recipients.house
);

/* ── 5. Bonding curve pays a referral too — but NOT the same rate ────── */
console.log("\n[bonding curve · pre-graduation]");
const bonding = computeTradeFees("bonding", { hasReferrer: true });
const bondingAmts = computeTradeFeeAmounts(10_000, bonding);
console.log(
  `  $10,000 bonding trade → referral ${usd(bondingAmts.recipients.referral)} (${
    bonding.recipients.referral
  } bps), house ${usd(bondingAmts.recipients.house)}, creator ${usd(
    bondingAmts.recipients.creator
  )}`
);
// ⚠️ THE TWO RATES HAVE CONVERGED, AND THIS SECTION NO LONGER ASSERTS THEY
// DIFFER. It used to, and the reasoning was sound at the time: the bonding
// referral leg (10 bps, part of a 130 bps bonding schedule) and the DEX volume
// rate (then 15 bps) were independent numbers, and an earlier version of this
// file asserted they were EQUAL — which failed on correct code, because the
// fee tables had never had that relationship.
//
// The creator-pays migration moved the DEX referral leg to 10 bps, so both now
// read 10. That does NOT restore the equality this section once wrongly
// asserted: they are still independent constants that happen to coincide, and
// re-adding `BONDING_REFERRAL_BPS === REFERRAL_VOLUME_BPS` would re-encode the
// same false relationship — it would simply pass today by accident.
//
// So this checks each against its OWN source and says nothing about the pair.
const BONDING_REFERRAL_BPS = FEE_TIERS.bonding.split.referral;
ok(
  `bonding referral is ${BONDING_REFERRAL_BPS} bps, read from its own tier`,
  bonding.recipients.referral === BONDING_REFERRAL_BPS
);
ok(
  `DEX volume rate is ${REFERRAL_VOLUME_BPS} bps, read from dex_standard — independently of the above`,
  REFERRAL_VOLUME_BPS === FEE_TIERS.dex_standard.split.referral
);
ok(
  `bonding referral on $10k = ${usd((10_000 * BONDING_REFERRAL_BPS) / 10_000)}`,
  bondingAmts.recipients.referral === (10_000 * BONDING_REFERRAL_BPS) / 10_000
);

/* ── done ───────────────────────────────────────────────────────────── */
console.log(
  failures === 0
    ? "\nAll referral-program money rules hold.\n"
    : `\n${failures} FAILURE(S).\n`
);
process.exit(failures === 0 ? 0 : 1);
