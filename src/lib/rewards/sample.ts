// The Rewards page's sample, for the viewer's Demo switch alone and only for
// an account that has earned nothing yet (api/rewards/route.ts).
//
// It is the same person's money the sample dashboard tells: every amount comes
// from lib/portfolio/demoStory, so the page's last thirty days, its total and
// its claims are the figures the dashboard prints. Only the days are made
// here, by a fixed rule and never at random, so the page is the same twice.

import {
  CREATOR_DEX_FEES_USD,
  CREATOR_EARNINGS_SERIES,
  CREATOR_PREDICTION_FEES_USD,
  CREATOR_SUPER_CHATS_USD,
  REF_LIFETIME_USD,
  REF_MONTHLY_USD,
  REF_SIGNUPS,
  REF_VOLUME_EARNED_USD,
  SUB_LIFETIME_NET_USD,
  SUB_MONTHS_LIVE,
  SUB_NET_MONTHLY_USD,
} from "../portfolio/demoStory";
import type { CreatorRevenueVM } from "../dashboard/types";
import { dayBefore, type ClaimRow, type RewardRow, type RewardsAnswer, type RewardSource } from "./types";

/** Which of the last thirty days each kind of money lands on, today being 0. */
const LANDS: Record<Exclude<RewardSource, "volume">, (ago: number) => boolean> = {
  fees: () => true,
  chats: (ago) => ago % 3 === 1,
  thesis: (ago) => ago % 4 === 2,
  subs: (ago) => ago % 7 === 0,
  plans: (ago) => ago % 6 === 3,
};

/** A day's weight beside the others': up and down, the same every time. */
const weight = (ago: number, salt: number) => 0.5 + (((ago + 3) * (salt * 37 + 41)) % 89) / 74;

/** `usd` over the days it lands on, whole cents, adding up exactly. */
function spread(usd: number, source: Exclude<RewardSource, "volume">, salt: number, today: string): RewardRow[] {
  const days = Array.from({ length: 30 }, (_, i) => i).filter(LANDS[source]);
  const all = days.reduce((a, d) => a + weight(d, salt), 0);
  const cents = Math.round(usd * 100);
  let left = cents;
  return days.map((ago, i) => {
    const part = i === days.length - 1 ? left : Math.round((cents * weight(ago, salt)) / all);
    left -= part;
    return { day: dayBefore(today, ago), source, cents: part, sol: 0, eth: 0 };
  });
}

const once = (usd: number, source: RewardSource, ago: number, today: string): RewardRow => ({
  day: dayBefore(today, ago),
  source,
  cents: Math.round(usd * 100),
  sol: 0,
  eth: 0,
});

/** `usd` in `count` equal months, the last of them `from` days ago and the
 *  others behind it. Whole cents, adding up exactly. */
function monthly(usd: number, source: RewardSource, count: number, from: number, today: string): RewardRow[] {
  const cents = Math.round(usd * 100);
  const each = Math.floor(cents / count);
  return Array.from({ length: count }, (_, i) => ({
    ...once(0, source, from + 30 * i, today),
    cents: i === 0 ? cents - each * (count - 1) : each,
  }));
}

/** How many days ago each of the dashboard's sample payouts was made. */
const PAID_AGO = [0, 7, 12, 19, 26, 33, 37, 43];

export function sampleRewards(real: RewardsAnswer, revenue: CreatorRevenueVM): RewardsAnswer {
  const { today } = real;
  const older = CREATOR_EARNINGS_SERIES.slice(0, -1);
  const months = SUB_MONTHS_LIVE - 1;
  const rows: RewardRow[] = [
    ...spread(CREATOR_DEX_FEES_USD, "fees", 1, today),
    ...spread(CREATOR_SUPER_CHATS_USD, "chats", 2, today),
    ...spread(CREATOR_PREDICTION_FEES_USD, "thesis", 3, today),
    ...spread(SUB_NET_MONTHLY_USD, "subs", 4, today),
    ...spread(REF_MONTHLY_USD, "plans", 5, today),
    // Before that, a month at a time.
    ...older.map((m, i) => once(m.usd, "fees", 31 + 30 * (older.length - 1 - i), today)),
    ...monthly(SUB_LIFETIME_NET_USD - SUB_NET_MONTHLY_USD, "subs", months, 34, today),
    ...monthly(REF_LIFETIME_USD - REF_VOLUME_EARNED_USD - REF_MONTHLY_USD, "plans", months, 38, today),
    ...monthly(REF_VOLUME_EARNED_USD, "volume", months, 41, today),
  ];
  const at = Date.parse(`${today}T17:00:00Z`);
  const claims: ClaimRow[] = revenue.payouts.rows.map((p, i) => ({
    at: new Date(at - (PAID_AGO[i] ?? 43 + 7 * i) * 86_400_000).toISOString(),
    name: p.source,
    paid: { cents: Math.round(p.amountUsd * 100), sol: 0, eth: 0 },
    tx: null,
    done: p.status === "Settled",
  }));
  return {
    ...real,
    rows: rows.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)),
    referred: REF_SIGNUPS,
    waitingCents: Math.round(REF_MONTHLY_USD * 100),
    movingCents: 0,
    claims,
    sample: {
      // What the launches have made since the last sample claim of them.
      creatorWaitingCents: rows.filter((r) => r.source === "fees" && r.day > dayBefore(today, 7)).reduce((a, r) => a + r.cents, 0),
      people: revenue.referrals.users.map((u, i) => ({
        username: u.username,
        avatarUrl: u.avatarUrl,
        joinedAt: new Date(at - (4 + i * 17) * 86_400_000).toISOString(),
      })),
    },
  };
}
