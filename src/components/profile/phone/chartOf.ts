import type { DoorAsk } from "@/components/post/phone/ThesisDoor";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import type { CreateThesisBody } from "@/lib/thesis/types";
import type { Held, Position, Trade } from "./book";

/** A row as the door to a chart takes one: a card nobody wrote. */
export function cardOf(on: Held): DoorAsk {
  const thesis: TokenThesis = {
    id: `held:${on.marketMint ?? on.ticker}`,
    postId: null,
    at: 0,
    author: { id: "", handle: "", name: null, avatarUrl: null, x: null },
    text: "",
    assetClass: on.assetClass,
    name: on.name,
    ticker: on.ticker,
    imageUrl: on.imageUrl,
    chain: on.chain,
    stance: "LONG",
    leverage: null,
    entryUsd: null,
    entryCapUsd: null,
    targetUsd: null,
    held: null,
    sold: null,
    perp: null,
    hearts: 0,
    comments: null,
    reposts: null,
    diamonds: 0,
    liked: false,
    reposted: false,
    mine: false,
    followed: false,
    repostedBy: null,
    market: null,
    marketMint: on.marketMint,
  };
  return { to: "chart", card: { thesis, priceUsd: null, capUsd: null } };
}

/** What a thesis on it is filed under (POST /api/theses). Null for what takes none. */
export const thesisOn = (on: Held): CreateThesisBody["asset"] | null => (on.marketMint ? { assetClass: on.assetClass, key: on.marketMint.replace(/^perp:/, "") } : null);

/** The order an open perp was opened with, by the venue's number for it: a thesis has its entry and
 *  leverage from that. Null where it took more than one, or none is on record: the entry of one
 *  of them is not the position's. */
export function openedBy(p: Position, trades: readonly Trade[]): number | null {
  if (!p.perp || !p.at) return null;
  const { side } = p.perp;
  const since = trades.filter((t) => t.side === "buy" && t.on.marketMint === p.on.marketMint && t.perp?.side === side && t.at >= p.at);
  // "perp:BTC:<order>:buy" (lib/profile/bookMath)
  const order = since.length === 1 ? Number(since[0].key.split(":").at(-2)) : NaN;
  return Number.isSafeInteger(order) && order > 0 ? order : null;
}
