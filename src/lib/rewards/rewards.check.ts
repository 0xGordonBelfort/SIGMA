// Self-check for the Rewards page's arithmetic (types.ts, creatorShare.ts,
// sample.ts). Run:
//   npx tsx src/lib/rewards/rewards.check.ts
// Pure: fetches nothing, stores nothing.
import assert from "node:assert/strict";
import { getCreatorRevenueDemo } from "../dashboard/demo";
import { bondingTierFor, creatorLegBpsFor } from "../launchpad/fees";
import { CREATOR_EARNINGS_30D_USD, PAID_OUT_LIFETIME_USD, REF_MONTHLY_USD, SUB_NET_MONTHLY_USD } from "../portfolio/demoStory";
import { curveShare, feeShare, sharesOf, type ShareLaunch } from "./creatorShare";
import { sampleRewards } from "./sample";
import { barsOf, dayBefore, dayShort, dayWords, lately, localDay, money, newestFirst, ofKind, sumPaid, usdOf, type RewardRow, type RewardsAnswer } from "./types";

let ran = 0;
const it = (name: string, run: () => void) => {
  run();
  ran += 1;
  console.log(`ok  ${name}`);
};
const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 0.006, `${a} is not ${b}`);
const row = (day: string, source: RewardRow["source"], paid: Partial<RewardRow>): RewardRow => ({ day, source, cents: 0, sol: 0, eth: 0, ...paid });
const RATES = { sol: 100, eth: 2_000 };

it("puts each coin in dollars at its own price", () => {
  near(usdOf({ cents: 250, sol: 0.5, eth: 0.01 }, RATES), 72.5);
});
it("never shows a figure with a part missing", () => {
  assert.equal(usdOf({ cents: 250, sol: 0.5, eth: 0 }, { sol: null, eth: 2_000 }), null);
  near(usdOf({ cents: 250, sol: 0, eth: 0 }, { sol: null, eth: null }), 2.5);
});
it("counts days on the reader's own clock", () => {
  // Half past two in the morning in London is still the day before in New York.
  const at = Date.parse("2026-12-25T02:30:00Z");
  assert.equal(localDay(at, 0), "2026-12-25");
  assert.equal(localDay(at, 300), "2026-12-24");
  assert.equal(dayBefore("2026-03-01", 1), "2026-02-28");
});
it("the last seven days are today and the six before it", () => {
  const rows = ["2026-12-18", "2026-12-19", "2026-12-25", "2026-12-26"].map((d) => row(d, "fees", { cents: 100 }));
  assert.deepEqual(lately(rows, "2026-12-25", 7).map((r) => r.day), ["2026-12-19", "2026-12-25"]);
});
it("a bar a day, today last, the two kinds apart", () => {
  const rows = [row("2026-12-25", "fees", { sol: 0.1 }), row("2026-12-25", "plans", { cents: 702 }), row("2026-12-23", "chats", { cents: 300 })];
  const bars = barsOf(rows, "2026-12-25", 7, RATES);
  assert.equal(bars.length, 7);
  assert.equal(bars[0].day, "2026-12-19");
  near(bars[6].creator, 10);
  near(bars[6].referral, 7.02);
  near(bars[4].creator, 3);
  near(bars[5].creator, 0);
});
it("history is newest first", () => {
  const rows = [row("2026-12-01", "fees", {}), row("2026-12-25", "plans", {}), row("2026-12-25", "fees", {})];
  assert.deepEqual(newestFirst(rows).map((r) => `${r.day} ${r.source}`), ["2026-12-25 fees", "2026-12-25 plans", "2026-12-01 fees"]);
});
it("words", () => {
  assert.equal(dayWords("2026-12-05"), "Dec 5, 2026");
  assert.equal(dayShort("2026-12-05"), "Dec 5");
  assert.equal(money(0), "$0");
  assert.equal(money(0.38), "$0.38");
  assert.equal(money(17560.4), "$17,560.40");
});

const LAUNCH: ShareLaunch = { chain: "solana", teamBps: 10, devBps: 25, holdersBps: 15, hasTeamWallet: true, bigRed: false };
it("a split launch pays the creator the dev share and the team wallet its own", () => {
  assert.deepEqual(sharesOf(LAUNCH), { dev: 25, team: 10 });
});
it("with Big Red on, the creator's share goes to the pot", () => {
  assert.deepEqual(sharesOf({ ...LAUNCH, bigRed: true }), { dev: 0, team: 10 });
});
it("a launch from before the split pays its creator the whole leg, less a named partner's slice", () => {
  const old: ShareLaunch = { chain: "solana", teamBps: null, devBps: null, holdersBps: null, hasTeamWallet: false, bigRed: false };
  const leg = creatorLegBpsFor("solana");
  const slice = bondingTierFor("solana").split.referral;
  assert.deepEqual(sharesOf(old), { dev: leg, team: 0 });
  assert.deepEqual(sharesOf({ ...old, hasTeamWallet: true }), { dev: leg - slice, team: slice });
  assert.deepEqual(sharesOf({ ...old, chain: "robinhood" }), { dev: creatorLegBpsFor("robinhood"), team: 0 });
});
it("a buy and a sell of the same size pay the same", () => {
  // Ten SOL traded each way: the buy is saved as the ten, the sell as what the
  // seller was left with after the fee.
  const fee = bondingTierFor("solana").totalBps;
  near(curveShare(25, "BUY", 10e9) / 1e9, 0.025);
  near(curveShare(25, "SELL", 10e9 * (1 - fee / 10_000)) / 1e9, 0.025);
});
it("a Robinhood launch's share is its part of the fee", () => {
  const tier = bondingTierFor("robinhood");
  near(feeShare(35, "robinhood", (10 * tier.totalBps) / 10_000), 0.035);
});

const EMPTY: RewardsAnswer = { today: "2026-12-25", rows: [], referred: 0, waitingCents: 0, movingCents: 0, claims: [], link: null, sample: null };
it("the sample tells the sample dashboard's own story", () => {
  assert.equal(getCreatorRevenueDemo(false), null);
  const s = sampleRewards(EMPTY, getCreatorRevenueDemo(true)!);
  near(usdOf(sumPaid(s.rows), RATES), PAID_OUT_LIFETIME_USD);
  const month = lately(s.rows, s.today, 30);
  near(usdOf(sumPaid(ofKind(month, "creator")), RATES), CREATOR_EARNINGS_30D_USD + SUB_NET_MONTHLY_USD);
  near(usdOf(sumPaid(ofKind(month, "referral")), RATES), REF_MONTHLY_USD);
  assert.ok(s.rows.every((r) => r.cents > 0 && Number.isInteger(r.cents)));
  assert.ok(s.sample!.creatorWaitingCents > 0);
  assert.equal(s.claims.length, 8);
});

console.log(`\n${ran} rules ok`);
