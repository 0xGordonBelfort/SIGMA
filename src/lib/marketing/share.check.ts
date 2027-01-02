// npx tsx --tsconfig tsconfig.json src/lib/marketing/share.check.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { estimateClaimPayout, type ClaimState } from "@/lib/marketing/client/claim";
import { CURATED_WALLET_CAP_BPS, DEFAULT_WALLET_CAP_BPS } from "@/lib/marketing/constants";
import { coinsOf, entitlementOf, percentOfPool, pointsOf, poolShares, reservedFor } from "./share";

let passed = 0;
let failed = 0;
const check = (what: string, ok: boolean, said?: unknown) => {
  if (ok) passed++;
  else {
    failed++;
    console.log("FAIL", what, said ?? "");
  }
};
const is = (what: string, got: unknown, want: unknown) => check(what, got === want, `got ${String(got)}, wanted ${String(want)}`);

const CAP = DEFAULT_WALLET_CAP_BPS;
const ALL = CURATED_WALLET_CAP_BPS;

// ── the program's own tests, figure for figure ──
is("a 20% pool", reservedFor(2_000), 200_000_000_000_000n);
is("a 1% pool is ten million coins", reservedFor(100), 10_000_000_000_000n);
is("a 10% pool", reservedFor(1_000), 100_000_000_000_000n);
is("half of the points stops at 5% of the pool", entitlementOf(reservedFor(2_000), 500n, 1_000n, CAP), 10_000_000_000_000n);
is("one percent of the points is one percent of the pool", entitlementOf(reservedFor(2_000), 10n, 1_000n, CAP), 2_000_000_000_000n);
is("exactly at the limit", entitlementOf(reservedFor(2_000), 50n, 1_000n, CAP), 10_000_000_000_000n);
is("a limit of the whole pool never binds", entitlementOf(reservedFor(2_000), 1_000n, 1_000n, ALL), reservedFor(2_000));
is("all of the points are fine", entitlementOf(1_000n, 1_000n, 1_000n, ALL), 1_000n);
is("more points than there are: nobody is paid", entitlementOf(1_000n, 1_001n, 1_000n, ALL), null);
is("no points at all: nobody is paid", entitlementOf(1_000n, 0n, 0n, ALL), null);
is("a half rounds down", entitlementOf(7n, 1n, 2n, ALL), 3n);
{
  const reserved = 1_000_003n; // awkward on purpose
  const leaves = [1n, 2n, 3n, 5n, 8n, 13n, 21n, 34n, 55n, 89n].map((points, i) => ({ wallet: `w${i}`, points }));
  const { byWallet, totalPoints } = poolShares(leaves, { reserved, capBps: ALL, held: 0n });
  const sum = [...byWallet.values()].reduce((a, b) => a + b, 0n);
  check("the shares never add up to more than the pool", sum <= reserved, sum);
  check("... and only the rounding is left over", reserved - sum < BigInt(leaves.length), reserved - sum);
  is("the total is everybody's points", totalPoints, 231n);
  is("nobody is left out", byWallet.size, leaves.length);
}

// ── the founder's own example: a 20% pool, somebody with 3% of the points ──
{
  const leaves = [{ wallet: "me", points: 3_000n }, ...Array.from({ length: 97 }, (_, i) => ({ wallet: `p${i}`, points: 1_000n }))];
  const { byWallet } = poolShares(leaves, { reserved: reservedFor(2_000), capBps: CAP, held: 0n });
  is("3% of the points of a 200M pool is 6M coins", coinsOf(byWallet.get("me")!), 6_000_000);
  is("... which is 3% of the pool", percentOfPool(byWallet.get("me")!, reservedFor(2_000)), 3);
}

// ── the chain's total never goes down ──
{
  const leaves = [{ wallet: "a", points: 100n }, { wallet: "b", points: 300n }];
  const pool = { reserved: 1_000_000n, capBps: ALL };
  is("measured by what is there", poolShares(leaves, { ...pool, held: 0n }).byWallet.get("a"), 250_000n);
  const held = poolShares(leaves, { ...pool, held: 1_000n });
  is("... or by the larger total the chain already holds", held.byWallet.get("a"), 100_000n);
  is("... which is the total it says", held.totalPoints, 1_000n);
  is("nobody at all: nothing to share", poolShares([], { ...pool, held: 0n }).byWallet.size, 0);
}

// ── the claim says the same figure ──
{
  const state = (reserved: bigint, totalPoints: bigint, walletCapBps: number): ClaimState =>
    ({
      allocation: {
        reserved,
        totalPoints,
        walletCapBps,
        settled: false,
        snapshotVersion: 1,
        thresholdMet: true,
        claimEnd: 2_000_000_000n,
        snapshotRoot: "00",
      },
      claimed: 0n,
      gateMode: "OPEN",
      memberStatus: "CLEARED",
    }) as unknown as ClaimState;
  let same = 0;
  let tried = 0;
  for (const bps of [100, 300, 700, 2_000]) {
    for (const total of [1n, 7n, 999n, 123_457n, 88_000_001n]) {
      for (const points of [1n, 3n, total / 21n, total / 2n, total, total + 1n]) {
        if (points <= 0n) continue;
        tried++;
        const paid = estimateClaimPayout(state(reservedFor(bps), total, CAP), points, 1_999_999_999);
        const said = entitlementOf(reservedFor(bps), points, total, CAP);
        if (said === null ? paid.gate === "SNAPSHOT_MISMATCH" : paid.entitlement === said && paid.payout === said) same++;
      }
    }
  }
  check(`the claim pays what the boards say (${tried} cases)`, same === tried && tried > 100, { same, tried });
}

// ── what the screens show ──
is("coins", coinsOf(1_612_345_678_901n), 1_612_345.678901);
is("points", pointsOf(5_000_123n), 5_000.123);
is("the limit in percent", percentOfPool(10_000_000_000_000n, reservedFor(2_000)), 5);
is("a small share", percentOfPool(reservedFor(100) / 8_000n, reservedFor(100)), 0.0125);
is("no pool", percentOfPool(1n, 0n), 0);

// ── the program still does this sum ──
{
  const root = join(__dirname, "../../../programs/sigma-launchpad/src");
  const math = readFileSync(join(root, "marketing/math.rs"), "utf8").replace(/\s+/g, " ");
  check(
    "the program's sum is the one copied here",
    math.includes(
      "require!(points <= total_points, LaunchpadError::MarketingInvalidPoints); let share = mul_div(reserved, points, total_points)?; let cap = mul_div(reserved, cap_bps as u64, BPS_DENOMINATOR)?; Ok(share.min(cap))"
    )
  );
  const constants = readFileSync(join(root, "constants.rs"), "utf8");
  check("the program's supply is the one copied here", /pub const TOTAL_SUPPLY: u64 = 1_000_000_000 \* 1_000_000;/.test(constants));
  check("the program's limit is the one shown", new RegExp(`MARKETING_WALLET_CAP_BPS: u16 = ${CAP};`).test(constants), constants.match(/.*WALLET_CAP_BPS.*/g));
}

console.log(`${passed} ok, ${failed} failed`);
if (failed > 0) process.exit(1);
