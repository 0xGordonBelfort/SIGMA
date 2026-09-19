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
  REFERRAL_VOLUME_MAX_MARKET_CAP_USD,
  REFERRAL_ENTITLEMENT_BADGE_KINDS,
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
ok(
  `entitlement = ${REFERRAL_ENTITLEMENT_BADGE_KINDS.join(" or ")}`,
  REFERRAL_ENTITLEMENT_BADGE_KINDS.length === 2 &&
    REFERRAL_ENTITLEMENT_BADGE_KINDS.includes("GREEN_MATRIX") &&
    REFERRAL_ENTITLEMENT_BADGE_KINDS.includes("DELTA")
);

/* ── 0b. ENTITLEMENT PREDICATE ──────────────────────────────────────── */
// The exact predicate the server gate uses (badgesGrantReferralAccess), fed
// the badge shapes getBadgesForUsers actually emits. Proven here because the
// DB-backed wrappers are just this function plus a fetch.
console.log("\n[entitlement · who may earn]");
const badgeCases: { label: string; badges: { kind?: string | null }[]; want: boolean }[] = [
  { label: "$18 Matrix subscriber", badges: [{ kind: "GREEN_MATRIX" }], want: true },
  { label: "$9 Delta seat holder", badges: [{ kind: "DELTA" }], want: true },
  { label: "Matrix + Delta", badges: [{ kind: "GREEN_MATRIX" }, { kind: "DELTA" }], want: true },
  { label: "$99 ORG owner ONLY (gold check)", badges: [{ kind: "ORG" }], want: false },
  { label: "ORG owner who also holds a seat", badges: [{ kind: "ORG" }, { kind: "DELTA" }], want: true },
  { label: "FOUNDER badge only", badges: [{ kind: "FOUNDER" }], want: false },
  { label: "PLATFORM_DELTA (granted, unbilled)", badges: [{ kind: "PLATFORM_DELTA" }], want: false },
  { label: "no badges at all", badges: [], want: false },
  { label: "lapsed (badge layer returns none)", badges: [], want: false },
  { label: "malformed badge (no kind)", badges: [{ kind: null }], want: false },
];
console.log(`\n  ${pad("holder", 38)} ${padL("may earn?", 10)}`);
console.log(`  ${"-".repeat(49)}`);
for (const c of badgeCases) {
  const got = badgesGrantReferralAccess(c.badges);
  console.log(`  ${pad(c.label, 38)} ${padL(String(got), 10)}`);
  ok(`${c.label} → ${c.want}`, got === c.want);
}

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

/* ── 2. VOLUME SIDE — 0.15% of volume ───────────────────────────────── */
console.log("\n[volume side · 0.15% under the ceiling]");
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
ok("0.10% of $100 = $0.10", referralVolumeCut(100, UNDER) === 0.1);
ok("0.10% of $1,000 = $1.00", referralVolumeCut(1_000, UNDER) === 1);
ok("0.10% of $10,000 = $10.00", referralVolumeCut(10_000, UNDER) === 10);
ok("0.10% of $250,000 = $250.00", referralVolumeCut(250_000, UNDER) === 250);
ok("0.10% of $1,000,000 = $1,000.00", referralVolumeCut(1_000_000, UNDER) === 1000);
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

/* ── 4. Above the ceiling the slice does NOT fold to House ──────────── */
console.log("\n[what happens to the slice above the ceiling]");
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
  `\n  ${pad("case", 34)} ${padL("total", 6)} ${padL("ref", 5)} ${padL(
    "house", 6
  )} ${padL("creator", 8)} ${padL("lp", 4)}`
);
console.log(`  ${"-".repeat(66)}`);
for (const [label, b] of [
  ["under $15M, WITH referrer", belowRef],
  ["under $15M, NO referrer (folds→house)", belowNoRef],
  ["at/above $15M (tier changes)", above],
] as const) {
  const r = b.recipients;
  console.log(
    `  ${pad(label, 34)} ${padL(String(b.totalBps), 6)} ${padL(
      String(r.referral), 5
    )} ${padL(String(r.house), 6)} ${padL(String(r.creator), 8)} ${padL(
      String(r.lp), 4
    )}`
  );
}
ok("under, referred: referral 10 bps", belowRef.recipients.referral === 10);
// ⚠️ BOTH NUMBERS MOVED, AND NOT BY THE SAME AMOUNT. This read "15 bps folds
// into house (50→65)". Under creator-pays the DEX referral is 10 bps and
// dex_standard's house is 60, so an unreferred trade folds 60 → 70. The house
// figure changed because the CREATOR's leg funds the referral now (50 → 40),
// not because the fold itself changed.
ok(
  "under, UNREFERRED: 10 bps folds into house (60→70)",
  belowNoRef.recipients.referral === 0 && belowNoRef.recipients.house === 70
);
ok("above ceiling: referral 0 bps", above.recipients.referral === 0);
ok(
  "above ceiling: slice does NOT fold to house — total drops 125→30",
  above.totalBps === 30 && above.recipients.house === 5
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
