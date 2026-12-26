// What a person has earned on Sigma, as the phone's Rewards page shows it
// (components/rewards/phone). Pure: no React, no fetch, no clock.
// rewards.check.ts runs every rule here.
//
// Everything on the page is one list: what was earned, by day and by what
// earned it. The total, "this week", the bars and the History are all counted
// off that one list, so none of them can say something the others do not.

export type RewardKind = "creator" | "referral";

/** What earned it:
 *    fees     the creator's share of the trades on their launches
 *    chats    super chats on their lives
 *    subs     people subscribed to them
 *    thesis   thesis markets (play money today, so nothing is recorded yet)
 *    plans    a referred person's subscription or badge
 *    volume   a referred person's trades */
export type RewardSource = "fees" | "chats" | "subs" | "thesis" | "plans" | "volume";

export const KIND_OF: Record<RewardSource, RewardKind> = {
  fees: "creator",
  chats: "creator",
  subs: "creator",
  thesis: "creator",
  plans: "referral",
  volume: "referral",
};

export const SOURCE_NAME: Record<RewardSource, string> = {
  fees: "Launch fees",
  chats: "Super chats",
  subs: "Subscriptions",
  thesis: "Thesis markets",
  plans: "Referral rewards",
  volume: "Referred trades",
};

/** An amount in the money it was paid in. A day's launch fees are SOL or ETH;
 *  the page puts them in dollars at today's price, as the rest of the app
 *  does with what a trade earned. */
export interface Paid {
  cents: number;
  sol: number;
  eth: number;
}

export interface RewardRow extends Paid {
  /** The reader's own calendar day, "2026-12-25". */
  day: string;
  source: RewardSource;
}

export interface ClaimRow {
  /** ISO time. */
  at: string;
  name: string;
  paid: Paid;
  tx: string | null;
  /** False while the transfer is still on its way. */
  done: boolean;
}

export interface ReferredPerson {
  username: string;
  avatarUrl: string | null;
  /** ISO time they joined. */
  joinedAt: string;
}

export interface RewardsAnswer {
  /** The reader's own today: the last bar. */
  today: string;
  /** Oldest first. */
  rows: RewardRow[];
  /** How many people joined with their link. */
  referred: number;
  /** Referral money that can be claimed, and what a claim has under way. */
  waitingCents: number;
  movingCents: number;
  claims: ClaimRow[];
  link: { url: string; code: string } | null;
  /** The Demo switch's sample, for an account that has earned nothing yet.
   *  Nothing in it can be claimed for real. */
  sample: { creatorWaitingCents: number; people: ReferredPerson[] } | null;
}

/** Dollars for one SOL and one ETH. Null: no price yet. */
export interface Rates {
  sol: number | null;
  eth: number | null;
}

/** Somebody who pays the reader every month. */
export interface Subscriber {
  username: string;
  avatarUrl: string | null;
  since: string;
  /** What reaches the reader each month, and what has so far, in cents. */
  monthlyCents: number;
  paidCents: number;
}

/** GET /api/rewards/audience: the reader's own subscribers. */
export interface AudienceAnswer {
  count: number;
  monthlyCents: number;
  /** The first hundred, the longest first. */
  subscribers: Subscriber[];
  followers: number;
  /** Of them, those of the last seven days. */
  newFollowers: number;
  /** Under the Demo switch alone: what the sample's subscribers pay a month… */
  samplePriceUsd?: number;
  /** …and a team with Delta badges, which no account can have yet
   *  (lib/maxx-plan, MAXX_DELTA). */
  sampleTeam?: { username: string; avatarUrl: string | null }[];
}

export const NOTHING: Paid = { cents: 0, sol: 0, eth: 0 };

/** Its dollars. Null when it holds a coin with no price yet: a figure with a
 *  part missing is never shown as if it were whole. */
export function usdOf(p: Paid, rates: Rates): number | null {
  if (p.sol > 0 && rates.sol === null) return null;
  if (p.eth > 0 && rates.eth === null) return null;
  return p.cents / 100 + p.sol * (rates.sol ?? 0) + p.eth * (rates.eth ?? 0);
}

export function sumPaid(rows: readonly Paid[]): Paid {
  return rows.reduce<Paid>((a, r) => ({ cents: a.cents + r.cents, sol: a.sol + r.sol, eth: a.eth + r.eth }), NOTHING);
}

const DAY_MS = 86_400_000;
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** `n` days before `day` (or after it, for a negative `n`). */
export function dayBefore(day: string, n: number): string {
  return new Date(dayMs(day) - n * DAY_MS).toISOString().slice(0, 10);
}

/** The calendar day at `at`, for a reader whose clock is `offset` minutes
 *  behind UTC (Date.getTimezoneOffset). */
export function localDay(at: number, offset: number): string {
  return new Date(at - offset * 60_000).toISOString().slice(0, 10);
}

/** The rows of the last `days` days, today's included. */
export function lately(rows: readonly RewardRow[], today: string, days: number): RewardRow[] {
  const from = dayBefore(today, days - 1);
  return rows.filter((r) => r.day >= from && r.day <= today);
}

export const ofKind = (rows: readonly RewardRow[], kind: RewardKind): RewardRow[] => rows.filter((r) => KIND_OF[r.source] === kind);

export interface Bar {
  day: string;
  /** Null: no price yet. */
  creator: number | null;
  referral: number | null;
}

/** One bar a day, oldest first, today last. A day with nothing is a bar of
 *  nothing: the page draws it as a dash. */
export function barsOf(rows: readonly RewardRow[], today: string, days: number, rates: Rates): Bar[] {
  const by = new Map<string, RewardRow[]>();
  for (const r of lately(rows, today, days)) by.set(r.day, [...(by.get(r.day) ?? []), r]);
  return Array.from({ length: days }, (_, i) => {
    const day = dayBefore(today, days - 1 - i);
    const mine = by.get(day) ?? [];
    return {
      day,
      creator: usdOf(sumPaid(ofKind(mine, "creator")), rates),
      referral: usdOf(sumPaid(ofKind(mine, "referral")), rates),
    };
  });
}

/** Newest first; on one day, the launch fees lead. */
const ORDER: Record<RewardSource, number> = { fees: 0, chats: 1, subs: 2, thesis: 3, plans: 4, volume: 5 };
export function newestFirst(rows: readonly RewardRow[]): RewardRow[] {
  return [...rows].sort((a, b) => (a.day === b.day ? ORDER[a.source] - ORDER[b.source] : a.day < b.day ? 1 : -1));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 24, 2026". */
export function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** "Dec 24". */
export const dayShort = (day: string): string => dayWords(day).replace(/, \d+$/, "");

/** "$17,560.40"; nothing at all is "$0", as the page's figures have it. */
export function money(usd: number): string {
  if (Math.abs(usd) < 0.005) return "$0";
  return `${usd < 0 ? "-" : ""}$${Math.abs(usd).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
