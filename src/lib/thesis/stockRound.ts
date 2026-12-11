import "server-only";
// The last round of the Chainlink feed a stock market settles on, for the
// thesis resolution spec's "thresholds at least 0.5% from the last round"
// (decision 5, a default the founder accepted on 2026-12-11): POST
// /api/theses refuses a stock market whose exit price sits closer than
// STOCK_EXIT_MIN_DISTANCE to it, and refuses one when it cannot be read.
//
// The same keyless reads as the Max AI macro panel: a plain eth_call of
// latestRoundData() to one of its RPCs, only ever to a feed address in its
// FEEDS table (the market's priceSourceRef is matched against that table,
// never used as an address on its own).

import { FEEDS, RPC_URLS, decodeRound, toPrice } from "@/features/max-ai/macro/chainlink";

/** latestRoundData() */
const SEL_LATEST = "0xfeaf968c";
const TIMEOUT_MS = 6_000;

/** The USD price of a stock market's feed's last round, or null. `ref` is
 *  the market's price-source reference, "ethereum:<feed proxy>". */
export async function lastStockRoundUsd(ref: string): Promise<number | null> {
  if (!ref.startsWith("ethereum:")) return null;
  const address = ref.slice("ethereum:".length).toLowerCase();
  const feed = FEEDS.find((f) => f.address.toLowerCase() === address);
  if (!feed) return null;
  for (const url of RPC_URLS) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: feed.address, data: SEL_LATEST }, "latest"] }),
        signal: ac.signal,
        cache: "no-store",
      });
      if (!res.ok) continue;
      const body = (await res.json()) as { result?: unknown };
      const round = decodeRound(body.result);
      const price = round ? toPrice(round.answer, feed.decimals) : null;
      if (price != null && price > 0) return price;
    } catch {
      // The next RPC.
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
