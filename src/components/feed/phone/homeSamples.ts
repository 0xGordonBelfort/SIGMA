// What the phone's home page has with the viewer's Demo switch on, beside the feed's own
// samples: the trades of the sample people, each the one their own profile lists
// (profile/phone/samples), the round sums they are up by, and the day's recap, whose figures
// are the board's own.
//
// Loaded only when it is needed (FeedTabs).

import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { sampleTokens } from "@/components/feed/home/thesisSamples";
import { timelineSamples, type TimelineSamples } from "@/components/feed/timelineSamples";
import { wearing } from "@/components/liveroom/phone/marks";
import { entryOf, type Held, type Position, type Trade } from "@/components/profile/phone/book";
import { profileSamples } from "@/components/profile/phone/samples";
import { unitOf } from "@/components/token/phone/phoneTokenMath";
import type { SampleToken } from "@/components/token/phone/tabSamples";
import type { UniverseMarket } from "@/features/perps/hl/universe";
import { DEMO_FOLLOWED_HANDLES, PERSONAS, demoPointsLeaderboard } from "@/lib/mock-content";
import { demoProfilePortfolio } from "@/lib/profile-demo";
import { newestFirst, whoOf, type Act, type FeedTrade, type Trader } from "./feedRows";
import { recapOf, type RecapData } from "./recapWords";

export interface HomeSamples extends TimelineSamples {
  /** What the people the sample viewer follows did, newest first, and for For You the larger
   *  things the others did. */
  followed: readonly Act[];
  others: readonly Act[];
  recap: RecapData | null;
  /** What each of them has, by account. */
  worth: ReadonlyMap<string, number>;
}

const HOUR = 3_600_000;
/** The least a trade comes to that For You brings up by itself. */
const LARGE_USD = 400;
/** The round sums a milestone is made of, and one for each account. */
const SUMS = [100_000, 50_000, 25_000, 10_000, 5_000, 2_500, 1_000, 500];

/** The levels a sample trade was made at: a perp's price, or a token's price and its cap. */
function levelOf(trade: Trade, on: SampleToken, held: Position | undefined, perps: readonly UniverseMarket[]): Pick<FeedTrade, "priceUsd" | "capUsd"> {
  const entry = held ? (trade.perp ? entryOf(held, on.priceUsd) : on.priceUsd / (1 + (held.gainPct ?? 0) / 100)) : on.priceUsd;
  // What was added came after the first of it, on the way to today's price. What is closed
  // went at a price of its day.
  const priceUsd = trade.more ? entry + (on.priceUsd - entry) * 0.7 : held ? entry : on.priceUsd * (0.92 + 0.16 * unitOf(trade.key));
  const cap = on.perpMax === undefined ? on.capUsd : (perps.find((m) => m.coin === on.mint)?.marketCap ?? null);
  return { priceUsd, capUsd: cap === null ? null : (cap * priceUsd) / on.priceUsd };
}

let made: HomeSamples | null = null;

export function homeSamples(board: readonly BoardToken[], perps: readonly UniverseMarket[]): HomeSamples {
  if (made) return made;
  const now = Date.now();
  const { spot, pairs } = sampleTokens(board, perps);
  const tokenOf = (on: Held) => [...spot, ...pairs].find((t) => (t.perpMax !== undefined ? `perp:${t.mint}` : t.mint) === on.marketMint);
  const ranked = [...demoPointsLeaderboard(true)].sort((a, b) => b.points - a.points).map((p) => p.username);
  const worth = new Map<string, number>();
  const acts: Act[] = [];
  for (const { id, username, displayName, avatarUrl, badges } of PERSONAS) {
    const portfolio = demoProfilePortfolio(username, true);
    if (!portfolio) continue;
    worth.set(id, portfolio.valueUsd);
    const place = ranked.indexOf(username) + 1;
    // The laurel is for a few: these are eight, and all of them are among the first.
    const who: Trader = { id, username, displayName, avatarUrl, badges: wearing(username, badges), place: place > 0 && place <= 3 ? place : null, worthUsd: portfolio.valueUsd };
    const { book, trades } = profileSamples({ id, username, displayName, avatarUrl, badges, portfolio }, board, perps);
    for (const t of trades) {
      const token = tokenOf(t.on);
      if (!token) continue;
      const row = t.key.replace(/-(buy|sell|more)$/, "");
      const ended = t.side === "sell" ? book.closed.find((p) => p.key === row) : undefined;
      acts.push({
        kind: "trade",
        trade: {
          id: `demo-trade-${username}-${t.key}`,
          who,
          did: t.perp ? (t.side === "sell" ? "closed" : t.more ? "increased" : "opened") : t.side === "sell" ? "sold" : "bought",
          on: t.on,
          perp: t.perp,
          usd: t.usd,
          ...levelOf(t, token, book.open.find((p) => p.key === row), perps),
          gainUsd: ended?.gainUsd ?? null,
          at: t.at,
        },
      });
    }
    const up = portfolio.ranges["30d"].changeUsd;
    const sum = SUMS.find((s) => up >= s);
    if (sum) acts.push({ kind: "milestone", milestone: { id: `demo-milestone-${username}`, who, usd: sum, over: "this month", at: now - (1 + 40 * unitOf(`${username}:up`)) * HOUR } });
  }
  const sorted = newestFirst(acts);
  const byFollowed = (act: Act) => DEMO_FOLLOWED_HANDLES.has(whoOf(act).username);
  made = {
    ...timelineSamples(board, perps),
    followed: sorted.filter(byFollowed),
    others: sorted.filter((act) => !byFollowed(act) && (act.kind === "milestone" || (act.trade.usd ?? 0) >= LARGE_USD)),
    recap: recapOf(spot, pairs, board, perps, now),
    worth,
  };
  return made;
}
