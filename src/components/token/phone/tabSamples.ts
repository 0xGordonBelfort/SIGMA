// What the phone token page's tabs show on a sample token, or on any token
// with the viewer's Demo switch on and nothing real to read: a thesis list, a
// tape, a closed book. All of it is made up, by the founder's word (2026-12-23:
// "The user below will be a @ handle like @max or @brettguy and then the
// number held should be realistic"; 2026-12-24: "Make me up another thesis
// market to display yes and no") and carries no badge, by his word too.
//
// The people are the sample holders the Holders tab lists
// (phoneTokenMath.sampleHolding), so a thesis's position is what that person
// holds there. Every id starts "demo-": nothing about one is ever sent.
//
// Pure: the same token gives the same book. A stock's figures are prices, as
// its page's are; every other token's are market caps.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { ClosedHolder } from "@/lib/holders/types";
import { thesisShares } from "@/lib/thesis/fee";
import type { LiveThesisMarket } from "@/lib/thesis/market";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import { floorNamed } from "./marketQuestion";
import { SAMPLE_HANDLES, sampleHolding, sampleThesis, unitOf, usdCompact, usdPrice } from "./phoneTokenMath";
import { closesWords } from "./phoneTradeMath";
import { sideAt, yesAt, type MarketBook, type MarketHold, type MarketSide, type MarketTrade, type OddsPoint } from "./tabMath";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "kyber_blue" → "Kyber Blue". */
export const sampleName = (handle: string): string =>
  handle
    .split("_")
    .map((w) => w.slice(0, 1).toUpperCase() + w.slice(1))
    .join(" ");

export interface SampleToken {
  mint: string;
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
  /** As the page opened. */
  priceUsd: number;
  capUsd: number;
  /** On the stock registry. */
  stock?: boolean;
  /** A perps market, by its highest leverage: its samples are trades on it,
   *  long and short, and its figures are prices. */
  perpMax?: number;
  /** An NFT collection: what is held is whole pieces, and its figures are its
   *  floor's. */
  nft?: boolean;
}

/** How many pieces of a collection sample holder `i` has: most, one or two. */
export const samplePieces = (mint: string, i: number): number => 1 + Math.floor(14 * Math.pow(unitOf(`${mint}:pieces${i}`), 3));

/** What sample holder `i` came in at, against the floor the page opened with. */
export const sampleFloorEntry = (mint: string, i: number): number => 0.54 + 0.6 * unitOf(`${mint}:in${i}`);

/** Sample holder `i`'s trade on a perps market: most are long, none at more
 *  than the market allows, and none past what would have closed it. Their
 *  value and gain are worked out from the price on the page as it moves. */
export function samplePerp(coin: string, i: number, priceUsd: number, max: number): { side: "long" | "short"; leverage: number; coins: number; entryUsd: number } {
  const u = (k: string) => unitOf(`${coin}:perp:${k}${i}`);
  const long = i === 0 || u("s") < 0.68;
  const leverage = Math.min(max, [10, 5, 20, 3, 10, 2][Math.floor(u("l") * 6)]);
  const gain = -44 + 176 * u("g");
  const entryUsd = priceUsd / (1 + ((long ? 1 : -1) * gain) / (100 * leverage));
  return { side: long ? "long" : "short", leverage, coins: sampleHolding(coin, i, priceUsd).valueUsd / priceUsd, entryUsd };
}

/** A thesis with nothing in it but who wrote it and when. */
const blank = (id: string, handle: string, at: number): TokenThesis => ({
  id,
  postId: null,
  at,
  author: { id: `demo-user-${handle}`, handle, name: sampleName(handle), avatarUrl: null, x: null },
  text: "",
  assetClass: "MEME",
  name: "",
  ticker: "",
  imageUrl: null,
  chain: null,
  stance: "LONG",
  leverage: null,
  entryUsd: null,
  entryCapUsd: null,
  targetUsd: null,
  held: null,
  sold: null,
  perp: null,
  hearts: 0,
  comments: 0,
  reposts: 0,
  diamonds: 0,
  liked: false,
  reposted: false,
  mine: false,
  followed: false,
  repostedBy: null,
  market: null,
  marketMint: null,
});

/** A thesis of the reader's own, made on a sample token or on a practice run
 *  and sent nowhere. They are "you" in it, as they are in the market they
 *  seeded (sampleBook). */
export function ownThesis(
  o: Pick<
    TokenThesis,
    "text" | "assetClass" | "name" | "ticker" | "imageUrl" | "chain" | "stance" | "targetUsd" | "entryUsd" | "entryCapUsd" | "market" | "marketMint"
  >,
  now: number
): TokenThesis {
  return { ...blank(`demo-own-${now}`, "you", now), ...o, mine: true };
}

/** What sample holder `i` has said, when the thesis list has nothing by them:
 *  a line about no token in particular (phoneTokenMath.sampleThesis). About
 *  half of them have said something. */
export function sampleWords(mint: string, i: number, handle: string, now: number): TokenThesis | undefined {
  const line = sampleThesis(mint, i);
  if (!line) return undefined;
  const u = unitOf(`${mint}:said${i}`);
  return {
    ...blank(`demo-thesis-${mint}-loose-${i}`, handle, now - line.hoursAgo * HOUR),
    text: line.text,
    hearts: line.hearts,
    comments: Math.floor(u * 9),
    reposts: Math.floor(u * u * 5),
  };
}

/** A round figure near `n`: a target somebody would write down. */
function round(n: number): number {
  const step = Math.pow(10, Math.floor(Math.log10(n)) - 1);
  return Math.round(n / step) * step;
}

/** How long each sample market has been open. It was seeded as its thesis was
 *  posted, so it is the thesis's age too. */
const OPEN_FOR = { yes: 20 * HOUR, no: 3 * DAY + 5 * HOUR } as const;

/** A level to reach: its price, and how a question says it. */
interface Goal {
  usd: number;
  ask: string;
}

function market(mint: string, seed: keyof typeof OPEN_FOR, goal: Goal, yes: number, days: number, volumeUsd: number, traders: number, now: number): LiveThesisMarket {
  const id = `demo-market-${mint}-${seed}`;
  return {
    id,
    slug: id,
    question: `${goal.ask} in ${days} days?`,
    targetUsd: goal.usd,
    closesAt: now - OPEN_FOR[seed] + days * DAY,
    volumeUsd,
    traders,
    sides: [
      { id: `${id}-yes`, label: "Yes", price: yes },
      { id: `${id}-no`, label: "No", price: Math.round((1 - yes) * 1000) / 1000 },
    ],
  };
}
/** What a sample market's odds and trades are drawn from. The two on a token's
 *  own page are the same two on every token. */
const drawnFrom = (id: string) => id.replace(/^demo-market-.+-(yes|no)$/, "demo-market-$1");

/** What the theses in a list of sample markets say. */
const LISTED = [
  "Volume keeps climbing while price goes sideways. That is usually the tell.",
  "Every pullback this week was bought inside the hour.",
  "Too crowded up here. I think it rolls over before it gets there.",
  "Nobody is watching this one yet. That changes when it clears the range.",
  "The last two runs stopped at the same place. Third time it goes through.",
  "Small position for me, sized for the idea being wrong.",
  "The same wallets keep adding every time $BTC dips.",
  "I would rather be early here than chase it later.",
  "Late to it, and still think there is room.",
  "Give it a week of closes above this level.",
] as const;
/** How long each stays open. */
const LISTED_DAYS = [7, 3, 30, 1, 14, 7, 30, 3, 14, 7] as const;

/** A sample market for a list of them, one a token: its own thesis, its own
 *  odds, and the page it opens shows it as the list did. */
export function listedSample(token: SampleToken, i: number, now: number): TokenThesis {
  const u = (k: string) => unitOf(`${token.mint}:listed:${k}`);
  const against = i % 3 === 2;
  const t = sampleTheses(token, now)[against ? 1 : 0];
  const handle = SAMPLE_HANDLES[(4 * i + 2) % SAMPLE_HANDLES.length];
  const id = `demo-list-${token.mint}-${against ? "no" : "yes"}`;
  const yes = Math.round(100 * (against ? 0.19 + 0.27 * u("odds") : 0.54 + 0.29 * u("odds"))) / 100;
  const days = LISTED_DAYS[i % LISTED_DAYS.length];
  const m = t.market as LiveThesisMarket;
  return {
    ...t,
    id,
    author: blank(id, handle, now).author,
    text: LISTED[i % LISTED.length],
    followed: i % 3 === 1,
    market: {
      ...m,
      id,
      slug: id,
      question: m.question.replace(/ in \d+ days\?$/, ` in ${closesWords(days)}?`),
      closesAt: t.at + days * DAY,
      volumeUsd: Math.round((700 + 23_000 * u("volume") * u("volume")) / 10) * 10,
      traders: 11 + Math.floor(60 * u("traders") * u("traders")),
      sides: [
        { id: `${id}-yes`, label: "Yes", price: yes },
        { id: `${id}-no`, label: "No", price: Math.round(100 * (1 - yes)) / 100 },
      ],
    },
  };
}

/** A market the reader has just seeded on a sample thesis, or on a practice
 *  run: level, as the book has it (a seed rests at 50¢ until somebody trades
 *  with it), with their own seed alone in it. */
export function sampleSeed(o: { question: string; side: MarketSide; usd: number; days: number; targetUsd: number }, now: number): LiveThesisMarket {
  const id = `demo-seed-${now}-${o.side}`;
  return {
    id,
    slug: id,
    question: o.question,
    targetUsd: o.targetUsd,
    closesAt: now + o.days * DAY,
    volumeUsd: o.usd,
    traders: 1,
    sides: [
      { id: `${id}-yes`, label: "Yes", price: 0.5 },
      { id: `${id}-no`, label: "No", price: 0.5 },
    ],
  };
}

function seedOf(m: Pick<LiveThesisMarket, "id">): { at: number; side: MarketSide } | null {
  const own = /^demo-seed-(\d+)-(Yes|No)$/.exec(m.id);
  return own ? { at: Number(own[1]), side: own[2] as MarketSide } : null;
}

/** An even wander between -1 and 1, the same for the same seed. */
function wander(seed: string, at: number): number {
  const i = Math.floor(at);
  const f = at - i;
  const a = unitOf(`${seed}:${i}`);
  const b = unitOf(`${seed}:${i + 1}`);
  return 2 * (a + (b - a) * f * f * (3 - 2 * f)) - 1;
}

/** A swell between -1 and 1, a crest for each whole step of `at`, no two of
 *  them the same height or quite as far apart. */
function swell(seed: string, at: number): number {
  const tall = 0.6 + 0.4 * wander(`${seed}:tall`, at * 1.3);
  return tall * Math.sin(2 * Math.PI * (at + 0.3 * wander(`${seed}:pace`, at * 0.6)));
}

/** How a sample market came to stand where it does, oldest first. It opens
 *  level, as every thesis market does (the seed buys at 50¢), spends a while
 *  on the other side, then runs to its odds today. */
export function sampleOdds(m: Pick<LiveThesisMarket, "id" | "sides">, now: number): OddsPoint[] {
  const own = seedOf(m);
  if (own) return [{ t: own.at, yes: 0.5 }];
  const seed = drawnFrom(m.id);
  const span = OPEN_FOR[m.id.endsWith("-no") ? "no" : "yes"];
  const end = m.sides[0].price;
  const start = 0.5 - (end - 0.5) * 0.55;
  const turn = 0.56;
  const at = (ago: number): number => {
    const u = 1 - ago / span;
    const run = u <= turn ? 0 : Math.pow((u - turn) / (1 - turn), 1.5);
    const off = Math.min(1, u / 0.07);
    const early = 0.5 + (start - 0.5) * off * off * (3 - 2 * off);
    // Restless in the middle, settled by the end; the last hours have their
    // own small moves, for the short windows.
    const stir = (0.01 + 0.38 * Math.abs(end - 0.5) * Math.pow(Math.sin(Math.PI * Math.min(1, u / 0.82)), 2)) * Math.min(1, ago / (span * 0.07));
    const late = Math.min(1, ago / (6 * MIN)) * Math.min(1, Math.max(0, 2 - ago / HOUR));
    const v =
      early +
      (end - early) * run +
      stir * Math.min(1, u / 0.12) * (0.8 * swell(`${seed}:a`, u * 18) + 0.5 * swell(`${seed}:d`, u * 7.3)) +
      late * (0.007 * swell(`${seed}:b`, ago / (9 * MIN)) + 0.004 * swell(`${seed}:c`, ago / (2.8 * MIN)));
    return Math.min(0.97, Math.max(0.03, v));
  };
  const out: OddsPoint[] = [];
  for (let ago = span; ago > 0; ago -= ago > HOUR ? span / 320 : ago > 15 * MIN ? 40_000 : 10_000) {
    out.push({ t: now - ago, yes: at(ago) });
  }
  out.push({ t: now, yes: end });
  return out;
}

/** How a sample market is decided, in the words its About tab has. */
export function sampleRule(m: Pick<LiveThesisMarket, "question" | "closesAt">): string | null {
  const said = /^Will (.+?) trade (above|below) (a \S+ market cap|\$\S+) in /.exec(m.question);
  if (!said) return null;
  const when = new Date(m.closesAt);
  const day = when.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const clock = when.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `Yes wins if ${said[1]} is ${said[2]} ${said[3]} on ${day} at ${clock}. No wins if it is not. A share of the winning side pays $1.00.`;
}

/** Who bought what on a sample market and what is left of it: one set of
 *  trades for its chart, its Holders, its Activity and its About. The
 *  thesis's author seeded it: a hundred dollars of Yes at 50¢. */
export function sampleBook(m: LiveThesisMarket, author: string, history: readonly OddsPoint[], now: number): MarketBook {
  const own = seedOf(m);
  if (own) {
    const who = { key: `${m.id}-seed`, handle: "you", avatarUrl: null, side: own.side };
    return {
      trades: [{ ...who, act: "buy", usd: m.volumeUsd, price: 0.5, at: own.at }],
      holds: [{ ...who, shares: thesisShares(m.volumeUsd, 0.5), entry: 0.5, sold: null }],
    };
  }
  const opened = history[0]?.t ?? now;
  const span = now - opened;
  const yesNow = m.sides[0].price;
  const u = (k: string, i: number) => unitOf(`${drawnFrom(m.id)}:${k}:${i}`);
  const costAt = (side: MarketSide, t: number) => Math.min(0.99, Math.max(0.01, Math.round(sideAt(side, yesAt(history, t)) * 100) / 100));
  const names = [author, ...[...SAMPLE_HANDLES, ...CLOSED_HANDLES, "dexter", "mara"].filter((h) => h !== author)].slice(0, m.traders);
  const people = names.map((handle, i) => {
    const side: MarketSide = i === 0 || u("side", i) < yesNow ? "Yes" : "No";
    const at = i === 0 ? opened : opened + span * (0.03 + 0.965 * Math.pow(u("when", i), 0.7));
    // Most put in a little and a few a lot, as people do.
    const size = Math.exp(1.15 * (u("a", i) + u("b", i) + u("c", i) - 1.5) * 2);
    const soldAt = i > 0 && u("out", i) < 0.24 && at < now - span * 0.15 ? at + (now - at) * (0.25 + 0.7 * u("outAt", i)) : null;
    return { handle, side, at, size, price: i === 0 ? 0.5 : costAt(side, at), soldAt, out: soldAt === null ? null : costAt(side, soldAt) };
  });
  const seed = 100;
  const rest = people.slice(1).reduce((sum, o) => sum + o.size * (1 + (o.out === null ? 0 : thesisShares(1, o.price) * o.out)), 0);
  const each = rest > 0 ? (m.volumeUsd - seed) / rest : 0;
  const neat = (usd: number, i: number) => {
    if (u("cents", i) < 0.2) return Math.max(1, Math.round(usd * 100) / 100);
    const to = usd >= 100 ? 10 : usd >= 20 ? 5 : 1;
    return Math.max(1, Math.round(usd / to) * to);
  };
  const trades: MarketTrade[] = [];
  const holds: MarketHold[] = [];
  people.forEach((o, i) => {
    const usd = i === 0 ? seed : neat(o.size * each, i);
    const shares = thesisShares(usd, o.price);
    const who = { handle: o.handle, avatarUrl: null, side: o.side };
    trades.push({ key: `demo-buy-${m.id}-${i}`, ...who, act: "buy", usd, price: o.price, at: o.at });
    if (o.soldAt !== null && o.out !== null) trades.push({ key: `demo-sell-${m.id}-${i}`, ...who, act: "sell", usd: shares * o.out, price: o.out, at: o.soldAt });
    holds.push({ key: `demo-hold-${m.id}-${i}`, ...who, shares, entry: o.price, sold: o.soldAt !== null && o.out !== null ? { price: o.out, at: o.soldAt } : null });
  });
  return { trades: trades.sort((a, b) => b.at - a.at), holds };
}

/** The sample theses: one of each kind the card can be. */
export function sampleTheses(token: SampleToken, now: number): TokenThesis[] {
  const { mint, priceUsd: price, capUsd: cap } = token;
  const priced = token.stock || token.nft || token.perpMax !== undefined;
  const spot = (i: number): Partial<TokenThesis> => {
    if (token.perpMax !== undefined) {
      const { side, leverage, coins, entryUsd } = samplePerp(mint, i, price, token.perpMax);
      const way = side === "long" ? 1 : -1;
      return { stance: way > 0 ? "LONG" : "SHORT", leverage, entryUsd, perp: { positionUsd: coins * price, profitUsd: way * coins * (price - entryUsd) } };
    }
    const h = sampleHolding(mint, i, cap);
    const ratio = token.nft ? sampleFloorEntry(mint, i) : h.entryCapUsd !== null ? h.entryCapUsd / cap : 1;
    return {
      held: { tokens: token.nft ? samplePieces(mint, i) : h.valueUsd / price, entryRatio: ratio, entryUsd: null },
      entryUsd: price * ratio,
      entryCapUsd: token.nft ? null : cap * ratio,
    };
  };
  const row = (id: string, handle: string, ago: number, over: Partial<TokenThesis>): TokenThesis => ({
    ...blank(`demo-thesis-${mint}-${id}`, handle, now - ago),
    assetClass: token.perpMax !== undefined ? "PERP" : token.nft ? "NFT" : token.stock ? "STOCK" : "MEME",
    name: token.name,
    ticker: token.perpMax !== undefined ? `${token.ticker}-PERP` : token.ticker,
    imageUrl: token.imageUrl,
    chain: token.chain,
    marketMint: token.perpMax !== undefined ? `perp:${mint}` : mint,
    ...over,
  });
  /** A round level so many times today's, and the way to it. */
  const goal = (times: number): Goal => {
    const level = round((priced ? price : cap) * times);
    const ask = `Will ${token.nft ? floorNamed(token.name) : token.ticker} trade ${times < 1 ? "below" : "above"}`;
    return priced
      ? { usd: level, ask: `${ask} ${usdPrice(level).replace(/\.00$/, "")}` }
      : { usd: price * (level / cap), ask: `${ask} a ${usdCompact(level, 1)} market cap` };
  };
  const up = goal(1.22);
  // Yes agrees with the thesis: a short's is under its target.
  const second = spot(1);
  const far = goal(second.stance === "SHORT" ? 0.61 : 1.89);
  const perpEntry = price * 0.957;
  const shortEntry = price * 1.142;
  const rows = [
    row("a", SAMPLE_HANDLES[0], OPEN_FOR.yes, {
      ...spot(0),
      text: "Float is tight and the same wallets keep adding on every dip. Holding until that changes.",
      targetUsd: up.usd,
      hearts: 48,
      comments: 12,
      reposts: 5,
      diamonds: 348,
      market: market(mint, "yes", up, 0.64, 7, 4_210, 38, now),
    }),
    row("b", SAMPLE_HANDLES[1], OPEN_FOR.no, {
      ...second,
      text:
        second.stance === "SHORT"
          ? "Sold the retest. If it takes that level back I am out, no questions asked."
          : "Bought the retest. If it loses that level I am out, no questions asked.",
      targetUsd: far.usd,
      hearts: 17,
      comments: 9,
      reposts: 2,
      diamonds: 126,
      market: market(mint, "no", far, 0.42, 30, 1_860, 21, now),
    }),
    row("c", "dexter", 3 * DAY + 9 * HOUR, {
      text: "Funding just flipped and nobody is paying attention.",
      assetClass: "PERP",
      ticker: `${token.ticker}-PERP`,
      chain: null,
      leverage: Math.min(10, token.perpMax ?? 10),
      entryUsd: perpEntry,
      targetUsd: up.usd,
      perp: { positionUsd: 1_412, profitUsd: 1_412 * (price / perpEntry - 1) },
      hearts: 31,
      comments: 6,
      reposts: 3,
      diamonds: 94,
      marketMint: "perp:DEMO",
    }),
    row("d", SAMPLE_HANDLES[5], 4 * DAY, {
      ...spot(5),
      text: "Small position for me, sized for the idea being wrong.",
      hearts: 41,
      comments: 1,
      diamonds: 12,
    }),
    row("e", "rook", 4 * DAY + 11 * HOUR, {
      text: "Took it off here. Will look again lower.",
      ...(token.perpMax !== undefined
        ? { stance: "LONG", leverage: Math.min(5, token.perpMax), entryUsd: price * 0.92, perp: { exitUsd: price * 0.96, sizeUsd: 2_180, profitUsd: 2_180 * (0.96 / 0.92 - 1) } }
        : {
            stance: "SHORT",
            targetUsd: price * 0.78,
            entryUsd: price * 0.96,
            entryCapUsd: token.nft ? null : cap * 0.96,
            sold: { tokens: token.nft ? 3 : 2_180 / (price * 0.96), entryRatio: 0.691, exitRatio: 0.96, at: now - 4 * DAY - 11 * HOUR },
          }),
      hearts: 22,
      comments: 4,
      reposts: 1,
      diamonds: 57,
    }),
    row("f", "mara", 5 * DAY, {
      text: "Shorted the pop into resistance. Covered.",
      assetClass: "PERP",
      ticker: `${token.ticker}-PERP`,
      chain: null,
      stance: "SHORT",
      leverage: Math.min(5, token.perpMax ?? 5),
      entryUsd: shortEntry,
      targetUsd: price * 0.94,
      perp: { exitUsd: price * 1.012, sizeUsd: 860, profitUsd: 860 * (1 - 1.012 / 1.142) },
      hearts: 9,
      comments: 2,
      diamonds: 23,
      marketMint: "perp:DEMO",
    }),
    row("g", SAMPLE_HANDLES[9], 6 * DAY + 8 * HOUR, {
      ...spot(9),
      text: "Came in late, but volume keeps climbing while price goes sideways. That is usually the tell, so I am staying in.",
      hearts: 13,
      comments: 3,
      reposts: 1,
      diamonds: 20,
      repostedBy: { handle: SAMPLE_HANDLES[2], avatarUrl: null, at: now - 6 * DAY },
    }),
  ];
  // There are no perps on a collection.
  return token.nft ? rows.filter((one) => one.assetClass === "NFT") : rows;
}

export interface SampleTrade {
  key: string;
  handle: string;
  side: "buy" | "sell";
  usd: number;
  /** The market cap it was made at. */
  capUsd: number;
  at: number;
}

/** The sample tape: ordinary sizes, newest first, a market cap that drifts
 *  into today's. */
export function sampleTrades(mint: string, capUsd: number, now: number, count = 40): SampleTrade[] {
  const out: SampleTrade[] = [];
  let at = now - 24_000;
  let drift = 0;
  for (let i = 0; i < count; i++) {
    const u = (k: string) => unitOf(`${mint}:tape:${k}${i}`);
    const usd = u("w") > 0.86 ? 400 + 2_600 * u("s") : 5 + 240 * u("s") * u("z");
    out.push({
      key: `demo-trade-${mint}-${i}`,
      handle: SAMPLE_HANDLES[Math.floor(u("h") * SAMPLE_HANDLES.length) % SAMPLE_HANDLES.length],
      side: u("d") < 0.68 ? "buy" : "sell",
      usd: u("r") < 0.42 ? Math.max(5, Math.round(usd / 5) * 5) : Math.round(usd * 100) / 100,
      capUsd: capUsd * (1 + drift),
      at,
    });
    drift += (u("m") - 0.46) * 0.011;
    at -= Math.round((8 + 95 * u("g") * u("g")) * 1000 * (1 + i / 9));
  }
  return out;
}

const CLOSED_HANDLES = ["rook", "zunoxbt", "briefcalm", "wpr272", "halfmoon", "dumb_money", "theunnamed", "tapeworm", "onelastbuy", "redcandle", "sable", "greenlight"] as const;

/** The sample closed book: who sold out, biggest gain first. `ran` is how far
 *  the price went for them, at the least and over that: a token's runs are
 *  far longer than a perp's. */
export function sampleClosed(mint: string, priceUsd: number, now: number, ran: readonly [number, number] = [1.35, 6.2]): ClosedHolder[] {
  let at = now - 2 * HOUR;
  return CLOSED_HANDLES.map((handle, i) => {
    const u = (k: string) => unitOf(`${mint}:closed:${k}${i}`);
    const gain = 5_614.28 * Math.pow(0.66, i) * (0.92 + 0.16 * u("g"));
    // How far the price ran for them: a wide spread, as a real book has.
    const times = ran[0] + ran[1] * u("x") * u("y");
    const exitRatio = 0.72 + 0.26 * u("e");
    const entryRatio = exitRatio / times;
    at -= Math.round((4 + 34 * u("t")) * MIN);
    return {
      key: `demo-closed-${mint}-${i}`,
      owner: null,
      handle,
      name: sampleName(handle),
      avatarUrl: null,
      tokens: gain / (priceUsd * (exitRatio - entryRatio)),
      entryRatio,
      exitRatio,
      closedAt: at,
    };
  }) as ClosedHolder[];
}
