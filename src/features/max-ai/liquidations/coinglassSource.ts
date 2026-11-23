// CoinGlass as one source in the chain: the existing client (coinglass.ts)
// behind the LiquidationSource contract. Server-only, like the client; the
// key never leaves that file.
//
// WHAT ITS TOTALS ARE. The client reads CoinGlass's liquidation HEAT MAP and
// nothing else, so the two totals are that map's standing long and short
// INTENSITY — CoinGlass's model output, which it says is not a dollar amount.
// They are returned with unit "intensity" and must be printed without "$".
// CoinGlass also documents a recorded-liquidations-by-exchange endpoint in
// US dollars; it is NOT wired, because no reply from it has been seen (no key
// exists yet). With a key in hand that is one more function here.
import "server-only";
import {
  REASON_BUDGET,
  REASON_NO_ANSWER,
  REASON_RATE_LIMIT,
  REASON_REFUSED,
  REASON_REJECTED,
  REASON_UNREADABLE,
  getLiquidations,
  type LiquidationsReply,
} from "./coinglass";
import type { LiquidationSource, SourceHeatmap, SourceQuery, SourceResult, SourceTotals } from "./source";

/** The client's reasons that mean "the attempt failed" (so a kept value may
 *  stand in, marked stale). Any other reason — no data for this selection, no
 *  key, a plan that does not include the heatmap (REASON_NOT_IN_PLAN) — means
 *  CoinGlass has nothing for it, and nothing is stale. */
const FAILURES = new Set([REASON_REFUSED, REASON_REJECTED, REASON_BUDGET, REASON_RATE_LIMIT, REASON_NO_ANSWER, REASON_UNREADABLE]);

function miss(reply: LiquidationsReply): SourceResult<never> {
  const reason = reply.source.fallbackReason ?? REASON_NO_ANSWER;
  return FAILURES.has(reason) ? { kind: "failed", error: reason } : { kind: "none", reason };
}

/** `ask` is the client; a parameter only so the self-check can stand in for
 *  it without a key or a network. */
export function coinglassSource(ask: (q: SourceQuery) => Promise<LiquidationsReply> = getLiquidations): LiquidationSource {
  return {
    id: "coinglass",
    label: "CoinGlass",
    url: "https://www.coinglass.com",
    perExchange: true,
    // The client answers inside 13 s start to finish (OVERALL_MS there); the
    // chain must not cut a slow but working reply short.
    timeoutMs: 14_000,
    // Both calls go through the client's own cache, so the pair costs one
    // upstream heat-map request, not two.
    async fetchTotals(q): Promise<SourceResult<SourceTotals>> {
      const reply = await ask(q);
      if (reply.heat === null || reply.fetchedAt === undefined) return miss(reply);
      return {
        kind: "ok",
        value: {
          longUsd: reply.heat.longUsd,
          shortUsd: reply.heat.shortUsd,
          unit: "intensity",
          // CoinGlass does not say how many venues its map covers.
          venues: null,
          asOf: reply.fetchedAt,
          asOfFrom: "fetch",
          window: reply.heat.range,
        },
      };
    },
    async fetchHeatmap(q): Promise<SourceResult<SourceHeatmap>> {
      const reply = await ask(q);
      if (reply.heat === null || reply.fetchedAt === undefined) return miss(reply);
      return {
        kind: "ok",
        value: { heat: reply.heat, extras: reply.extras, source: reply.source, asOf: reply.fetchedAt, asOfFrom: "fetch" },
      };
    },
  };
}
