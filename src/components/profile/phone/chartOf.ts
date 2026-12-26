import type { DoorAsk } from "@/components/post/phone/ThesisDoor";
import type { TokenThesis } from "@/lib/thesis/tokenTheses";
import type { Held } from "./book";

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
