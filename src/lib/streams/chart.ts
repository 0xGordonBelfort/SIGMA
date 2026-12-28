// The chart that is linked to a live room, as the room keeps it (Stream.pinnedState.tradeToken): for
// whoever comes in later, and for everybody else's screen. A room that was started from a coin's
// own page has that coin there from the beginning (api/streams, tagMint), with no more than its
// ticker, its name and its address. Pure.
//
// It is there because somebody on stage put it there, so nothing in it is taken as read: whoever
// opens the chart has the token from their own lists first (liveroom/phone/RoomChart).

export interface KeptChart {
  ticker: string;
  name: string;
  imageUrl: string | null;
  /** The market feed's name for it. */
  chain: string;
  /** Empty for a perp, which has its coin. */
  address: string;
  coin?: string;
  /** Launched on Sigma. */
  launch: boolean;
  /** What it stood at when it was linked; 0 is not known. */
  priceUsd: number;
  change24h: number;
  marketCapUsd: number;
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");
export const figure = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function chartOf(state: unknown): KeptChart | null {
  const kept = (state as { tradeToken?: Partial<Record<keyof KeptChart, unknown>> | null } | null | undefined)?.tradeToken;
  const ticker = text(kept?.ticker);
  const address = text(kept?.address);
  const coin = text(kept?.coin);
  if (!kept || !ticker || (!address && !coin)) return null;
  const picture = text(kept.imageUrl);
  return {
    ticker,
    name: text(kept.name) || ticker,
    imageUrl: picture.startsWith("https://") ? picture : null,
    chain: text(kept.chain) || "solana",
    address,
    ...(coin ? { coin } : {}),
    launch: kept.launch !== false,
    priceUsd: figure(kept.priceUsd),
    change24h: figure(kept.change24h),
    marketCapUsd: figure(kept.marketCapUsd),
  };
}
