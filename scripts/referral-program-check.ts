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
  REFERRAL_TRADE_LABEL,
  REFERRAL_TRADE_PCT,
  referralSubCutCents,
  referralSubCutAtListUsd,
  verifyReferralRuleSheet,
  badgesGrantReferralAccess,
} from "../src/lib/referralProgram";
import { affiliateCutCents } from "../src/lib/stripe";
import {
  computeTradeFees,
  getTokenTradeFees,
  computeTradeFeeAmounts,
  computeCrossChainFeeMicroUsd,
  referralShare,
  DEX_LARGE_TIER_MARKET_CAP_USD,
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

/* ── 2. TRADING SIDE — a quarter of Sigma's fee, on coins from elsewhere ── */
// Founder, 2027-01-01: "25% of all volumne for tokens not launched with us". Until
// then this section proved 0.10% of volume under a $15M market cap, a rate no
// referrer was paid after the fee split (referralProgram.ts, section 3).
console.log(`\n[trading side · ${REFERRAL_TRADE_LABEL}, on coins that did not launch on Sigma]`);
const cash = (micro: bigint) => `$${(Number(micro) / 1e6).toFixed(4)}`;
const order = (dollars: number) => BigInt(dollars) * 1_000_000n;
const solanaFee = (o: bigint) => (o * BigInt(FEE_TIERS.nonplatform_solana.totalBps)) / 10_000n;
console.log(
  `\n  ${padL("order USD", 12)} ${padL("Solana fee", 14)} ${padL("referrer", 12)} ${padL("other fee", 14)} ${padL("referrer", 12)}`
);
console.log(`  ${"-".repeat(68)}`);
for (const d of [2, 50, 1_000, 250_000]) {
  const here = solanaFee(order(d));
  const away = computeCrossChainFeeMicroUsd(order(d));
  console.log(
    `  ${padL(d.toLocaleString(), 12)} ${padL(cash(here), 14)} ${padL(cash(referralShare(here)), 12)} ${padL(cash(away), 14)} ${padL(cash(referralShare(away)), 12)}`
  );
}
ok("the share is 25% of the fee", REFERRAL_TRADE_PCT === 25);
ok("$1,000 on Solana: a $7.00 fee, $1.75 of it theirs", solanaFee(order(1_000)) === 7_000_000n && referralShare(7_000_000n) === 1_750_000n);
ok("$1,000 anywhere else: a $5.00 fee, $1.25 of it theirs", computeCrossChainFeeMicroUsd(order(1_000)) === 5_000_000n && referralShare(5_000_000n) === 1_250_000n);
const newcomers = computeCrossChainFeeMicroUsd(order(1_000), { referred: true });
ok("the newcomer's own 10% off leaves $4.50, and a quarter of that", newcomers === 4_500_000n && referralShare(newcomers) === 1_125_000n);
ok("a quarter of what was charged, whatever the size", [2, 50, 1_000, 250_000].every((d) => referralShare(solanaFee(order(d))) * 4n === solanaFee(order(d))));
ok("the odd unit stays with Sigma", referralShare(7n) === 1n && referralShare(3n) === 0n);
ok("no fee, no share", referralShare(0n) === 0n && referralShare(-5n) === 0n);

/* ── 3. The team wallet's slice NEVER reaches House — undelegated or above the cap ── */
const CEIL = DEX_LARGE_TIER_MARKET_CAP_USD;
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

/* ── 4. The same slice on the bonding curve ─────────────────────────── */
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
// Checked against its own tier, never against the DEX's: the two are independent
// numbers that happen to be the same today.
const BONDING_REFERRAL_BPS = FEE_TIERS.bonding.split.referral;
ok(
  `bonding referral is ${BONDING_REFERRAL_BPS} bps, read from its own tier`,
  bonding.recipients.referral === BONDING_REFERRAL_BPS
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
