// A thesis on the phone token page's Thesis tab: the row the server answers
// with, and the figures its card draws. The card is the founder's own (his
// design board, sent again on 2026-12-24: "These are the o[n]ly design that
// you can keep 100%"):
//
//   the bubble        art, name, ticker, then "Position" and "Profit"
//   the row under it  Entry and Target, then the stance ("x10 LONG",
//                     "BULLISH") and the money sign
//
// A plain thesis is the bubble alone. The row is there once it has something
// to say: a perp, a target, or a market.
//
// WITH A MARKET OPEN the Target is what the market is decided on, and never a
// dash (2026-12-24: "Users have to see the target market cap so they understand
// when the market concludes"): the thesis's own, or, where it has none, the one
// picked by whoever seeded the market.
//
// WHERE THE AUTHOR GOT OUT. "ppl can show their exits with thier theses"
// (2026-12-24). It is read from their real trades and never typed in. Once
// they have sold out, the bubble's first figure is what they sold for, under
// "Exit", and Profit is what the sale took (his words of 2026-12-23: "on a
// plain spot sell, the position metric should read exit. The user will still
// see what they took for profits and the target bubble becomes a 're-entry'
// bubble"). The row had an Exit of its own beside the Target, a dash for as
// long as they were in; he had it taken off the same day ("it seem redundant").
//
// Pure and client-safe: tokenTheses.check.ts runs it.

import type { DexChain } from "@/components/launchpad/dexScreenerData";
import type { LiveThesisMarket } from "./market";
import type { ThesisAssetClass, ThesisStance } from "./types";

export interface TokenThesis {
  id: string;
  /** The post behind it: likes, replies and reposts are the post's. Null for
   *  a call made without one, which has hearts only. */
  postId: string | null;
  /** When it was posted, in milliseconds. */
  at: number;
  author: { id: string; handle: string; name: string | null; avatarUrl: string | null; x: string | null };
  text: string;
  assetClass: ThesisAssetClass;
  name: string;
  ticker: string;
  imageUrl: string | null;
  chain: DexChain | null;
  stance: ThesisStance;
  leverage: number | null;
  /** The price, and the market cap, when it was posted. */
  entryUsd: number | null;
  entryCapUsd: number | null;
  targetUsd: number | null;
  /** What the author holds in it on record: whole tokens (a stock's, shares)
   *  and their average entry, a ratio to the latest price or, for what is
   *  bought for dollars (a stock, a coin from outside), dollars. */
  held: { tokens: number; entryRatio: number | null; entryUsd: number | null } | null;
  /** What the author sold, once they hold none: ratios to the latest price, or
   *  dollars where it says so. */
  sold: { tokens: number; entryRatio: number; exitRatio: number; usd?: true; at: number } | null;
  /** A perp, by the venue's own figures: the open position, or how it ended. */
  perp: { positionUsd: number; profitUsd: number } | { exitUsd: number; sizeUsd: number; profitUsd: number } | null;
  hearts: number;
  comments: number | null;
  reposts: number | null;
  diamonds: number;
  liked: boolean;
  reposted: boolean;
  mine: boolean;
  /** By somebody the viewer follows. */
  followed: boolean;
  /** Who last put it on their own timeline, and when. */
  repostedBy: { handle: string; avatarUrl: string | null; at: number } | null;
  market: LiveThesisMarket | null;
  /** The key a market on it is filed under (market.ts), or null when none can
   *  be seeded: an NFT collection has no price to settle on. */
  marketMint: string | null;
}

/** GET /api/theses/by-token */
export interface TokenThesesAnswer {
  theses: TokenThesis[];
}

/** What stands under a post in the phone's timeline: the thesis, or the token
 *  it shares, and what that trades at. */
export interface PostThesis {
  thesis: TokenThesis;
  priceUsd: number | null;
  capUsd: number | null;
  /** A token its poster has said nothing about: it takes no side. */
  shared?: true;
  /** Its market is open and still being read. */
  waiting?: true;
  /** An NFT collection's page. It has no chart to open. */
  href?: string;
}

/** GET /api/theses/by-post, by post id. */
export interface PostThesesAnswer {
  posts: Record<string, PostThesis>;
}

export interface ThesisFigures {
  /** The bubble's first figure and its name. */
  label: "Position" | "Exit";
  firstUsd: number | null;
  profitUsd: number | null;
  entry: number | null;
  target: number | null;
  targetLabel: "Target" | "Re-entry";
  /** What the two are in: a meme's are market caps, everything else prices. */
  unit: "usd" | "cap";
  /** The row under the bubble has something to say. */
  row: boolean;
}

/** A sale this close to the post is the one it was posted from. */
const SAME_MOMENT_MS = 2 * 60_000;

const pos = (n: number | null | undefined): n is number => n != null && Number.isFinite(n) && n > 0;

/** The figures of one thesis at today's price and market cap. */
export function thesisFigures(t: TokenThesis, priceUsd: number | null, capUsd: number | null): ThesisFigures {
  const market = t.market !== null;
  const goal = t.market?.targetUsd ?? t.targetUsd;
  if (t.assetClass === "PERP") {
    const p = t.perp;
    const out = p !== null && "exitUsd" in p;
    return {
      label: out ? "Exit" : "Position",
      firstUsd: p === null ? null : out ? p.sizeUsd : (p as { positionUsd: number }).positionUsd,
      profitUsd: p?.profitUsd ?? null,
      entry: t.entryUsd,
      target: goal,
      targetLabel: "Target",
      unit: "usd",
      row: true,
    };
  }
  const price = pos(priceUsd) ? priceUsd : null;
  // A meme is read by its market cap everywhere on this page. A price becomes
  // one in the ratio today's two stand in.
  const cap = t.assetClass === "MEME" && price !== null && pos(capUsd) ? capUsd : null;
  const show = (usd: number | null): number | null => (usd === null ? null : cap !== null && price !== null ? usd * (cap / price) : usd);
  const at = (ratio: number): number | null => (cap !== null ? cap * ratio : price !== null ? price * ratio : null);

  const held = t.held && t.held.tokens > 0 ? t.held : null;
  const sold = held ? null : t.sold;
  const heldEntryUsd = held ? (held.entryUsd ?? (held.entryRatio !== null && price !== null ? held.entryRatio * price : null)) : null;
  // From the price it was posted at, so it is counted the way today's cap is.
  const posted = show(t.entryUsd) ?? (cap !== null && pos(t.entryCapUsd) ? t.entryCapUsd : null);
  const entry = held
    ? held.entryUsd !== null
      ? show(held.entryUsd)
      : held.entryRatio !== null
        ? at(held.entryRatio)
        : posted
    : sold
      ? sold.usd
        ? show(sold.entryRatio)
        : at(sold.entryRatio)
      : posted;
  const target = show(goal);
  // What was sold for dollars came to them, whatever it costs now.
  const per = sold?.usd ? 1 : price;
  return {
    label: sold ? "Exit" : "Position",
    firstUsd: held ? (price !== null ? held.tokens * price : null) : sold && per !== null ? sold.tokens * per * sold.exitRatio : null,
    profitUsd: held
      ? price !== null && heldEntryUsd !== null
        ? held.tokens * (price - heldEntryUsd)
        : null
      : sold && per !== null
        ? sold.tokens * per * (sold.exitRatio - sold.entryRatio)
        : null,
    entry,
    target,
    // Posted off a sale: the price to reach is where they would buy back.
    targetLabel: t.targetUsd !== null && sold !== null && sold.at <= t.at + SAME_MOMENT_MS ? "Re-entry" : "Target",
    unit: cap !== null ? "cap" : "usd",
    row: market || target !== null,
  };
}
