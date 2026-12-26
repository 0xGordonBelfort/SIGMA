// A thesis and the market somebody has seeded on it.
//
// Founder, 2026-12-07 (docs/thesis-redesign-followups-2026-12-07.md, item 1):
// "Anyone can click a blue add-market icon on any thesis later". And
// 2026-12-24, of the same icon: "The money sign for the market creation flow
// is supposed to be blue or greyed out until someone seeds a market."
//
// So a market has to say which thesis it is about. PredictionMarket keeps the
// author's thesis in `description` (LivePredictionCard's own words for the
// field), and a thesis market has left it empty; a market seeded on a thesis
// names the thesis there. It names the row and never copies the words: a
// deleted post takes its text with it.
//
// AND WHAT IT IS DECIDED ON (founder, 2026-12-24: "Users have to see the target
// market cap so they understand when the market concludes"; 2026-12-11: "Every
// thesis market needs a target price field"). That is the thesis's own target;
// where the thesis has none, the one picked by whoever seeds the market. The
// note keeps it after the thesis's id, as a price, so a market stands on the
// target it opened with. (`thresholdUsd` is there for a market the oracle
// settles, and its six decimals are too few for a meme's price.)
//
// Pure and client-safe.

/** The least a market is seeded with, in dollars. Founder, 2026-12-24:
 *  "Anything below 100$ when it comes to seeding a market should be greyed
 *  out. 100$ is the minimum." One floor: the screens that seed one and the
 *  route that opens it all read it here. Buying a side of a market that is
 *  already open is another thing, with a lower floor of its own. */
export const THESIS_SEED_MIN_USD = 100;

const NOTE = /^thesis:([a-z0-9]{8,40})(?:@(\d[\d.e+-]*))?$/i;

/** What the market's `description` holds: the thesis row it was seeded on, and
 *  the price it is decided on. Without the price it is how the note of every
 *  market on that thesis starts. */
export const thesisMarketNote = (thesisId: string, targetUsd?: number): string =>
  `thesis:${thesisId}${targetUsd === undefined ? "" : `@${targetUsd}`}`;

/** The thesis a market's `description` names, and the price the market is
 *  decided on (null for one opened before a market kept it). Null for any
 *  other description. */
export function readMarketNote(description: string | null | undefined): { thesis: string; targetUsd: number | null } | null {
  const said = NOTE.exec(description ?? "");
  if (!said) return null;
  const price = Number(said[2]);
  return { thesis: said[1], targetUsd: Number.isFinite(price) && price > 0 ? price : null };
}

/** The key a thesis's markets are filed under (PredictionMarket.tokenMint),
 *  from the subject the thesis is stored under: a launch by its mint, a stock
 *  and any other token by `chain:address`, a perp by `perp:<COIN>`, a call on a
 *  board token by the key it already has. An NFT collection has no price to
 *  settle on: null. */
export function thesisMarketMint(subjectId: string): string | null {
  if (subjectId.startsWith("nft:")) return null;
  if (subjectId.startsWith("meme:")) return subjectId.slice(5) || null;
  if (subjectId.startsWith("stock:")) return subjectId.slice(6) || null;
  return subjectId || null;
}

/** The lists of open thesis markets (GET /api/theses/markets). `saved`: the
 *  viewer's own, by the star on a market's page. */
export const MARKET_LISTS = ["trending", "newest", "volume", "following", "ending", "saved"] as const;
export type MarketList = (typeof MARKET_LISTS)[number];

/** A market that is open on a thesis, as the token page draws it. */
export interface LiveThesisMarket {
  id: string;
  slug: string;
  question: string;
  /** The price it is decided on, in dollars (a stock's, per share). Null for
   *  one opened before a market kept its own. */
  targetUsd: number | null;
  /** When it stops taking trades, in milliseconds. */
  closesAt: number;
  /** Dollars traded in it, and by how many people. */
  volumeUsd: number;
  traders: number;
  /** Its two sides, Yes first, each at the price of one share (0 to 1). */
  sides: { id: string; label: "Yes" | "No"; price: number }[];
}

// ── The market's page ──

export type MarketSide = "Yes" | "No";

/** A moment of its odds. One history draws both lines: No is the rest of the
 *  dollar. */
export interface OddsPoint {
  /** The moment of the trade, in milliseconds. */
  t: number;
  /** What a share of Yes has cost from then on, 0 to 1. */
  yes: number;
}

/** One buy or sale of a side. */
export interface MarketTrade {
  key: string;
  handle: string;
  avatarUrl: string | null;
  side: MarketSide;
  act: "buy" | "sell";
  usd: number;
  /** What a share cost, 0 to 1. */
  price: number;
  at: number;
}

/** What somebody holds of a side, or held until they sold it. */
export interface MarketHold {
  key: string;
  handle: string;
  avatarUrl: string | null;
  side: MarketSide;
  shares: number;
  /** What a share cost them on average, 0 to 1. */
  entry: number;
  /** What they sold at and when; null while they hold. */
  sold: { price: number; at: number } | null;
}

export interface MarketBook {
  /** Newest first. */
  trades: MarketTrade[];
  holds: MarketHold[];
}

/** GET /api/prediction-markets/[slug]/book */
export interface MarketBookAnswer extends MarketBook {
  market: LiveThesisMarket;
  openedAt: number;
  history: OddsPoint[];
  /** The handles in it that the viewer follows. */
  following: string[];
  /** The viewer keeps it on their list; null for a signed-out one. */
  starred: boolean | null;
  /** Which of its trades are the viewer's own. */
  mine: string[];
}
