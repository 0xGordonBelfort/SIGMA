// CoinGlass as one source in the chain: the existing client (coinglass.ts)
// behind the LiquidationSource contract. Server-only, like the client; the
// key never leaves that file.
//
// WHAT ITS TOTALS ARE. CoinGlass's RECORDED liquidations in US dollars —
// positions that were liquidated inside the asked window — read from the
// endpoints the Hobbyist plan serves (seen live 2026-11-23), whether or not
// the plan includes the heatmap. They carry basis "recorded": they are past
// liquidations, never the map's standing levels, and the hook and the card
// keep them apart from those. The heatmap (Professional and above) and its
// extras come through getLiquidations as before; the extras also come on
// their own (fetchExtras) when the map is refused.
import "server-only";
import type { LiqExtras } from "../core/analysisTypes";
import {
  REASON_BUDGET,
  REASON_NO_ANSWER,
  REASON_RATE_LIMIT,
  REASON_REFUSED,
  REASON_REJECTED,
  REASON_UNREADABLE,
  getLiquidations,
  getRecordedLiquidations,
  type LiquidationsReply,
  type RecordedReply,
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

/** The week's and the month's figures are stamped with the end of CoinGlass's
 *  newest COMPLETE four-hour period, so a correct figure can be up to four
 *  hours old on arrival; anything older than that (and a little slack) is a
 *  history that has stopped updating. */
export const COINGLASS_MAX_SOURCE_AGE_MS = 4 * 3_600_000 + 15 * 60_000;

/** `ask` and `recorded` are the client; parameters only so the self-check can
 *  stand in for them without a key or a network. */
export function coinglassSource(
  ask: (q: SourceQuery) => Promise<LiquidationsReply> = getLiquidations,
  recorded: (q: SourceQuery) => Promise<RecordedReply> = getRecordedLiquidations
): LiquidationSource {
  return {
    id: "coinglass",
    label: "CoinGlass",
    url: "https://www.coinglass.com",
    perExchange: true,
    // The client answers inside 13 s start to finish (OVERALL_MS there); the
    // chain must not cut a slow but working reply short.
    timeoutMs: 14_000,
    maxSourceAgeMs: COINGLASS_MAX_SOURCE_AGE_MS,
    async fetchTotals(q): Promise<SourceResult<SourceTotals>> {
      const r = await recorded(q);
      if (r.kind === "none") return { kind: "none", reason: r.reason };
      if (r.kind === "failed") return { kind: "failed", error: r.reason };
      const v = r.value;
      return {
        kind: "ok",
        value: {
          longUsd: v.longUsd,
          shortUsd: v.shortUsd,
          unit: "usd",
          basis: "recorded",
          venues: v.venues,
          asOf: v.asOf,
          asOfFrom: v.asOfFrom,
          window: v.window,
          what: v.what,
        },
      };
    },
    // Both map calls go through the client's own cache, so they cost one
    // upstream heat-map request between them, not two.
    async fetchHeatmap(q): Promise<SourceResult<SourceHeatmap>> {
      const reply = await ask(q);
      if (reply.heat === null || reply.fetchedAt === undefined) return miss(reply);
      return {
        kind: "ok",
        value: { heat: reply.heat, extras: reply.extras, source: reply.source, asOf: reply.fetchedAt, asOfFrom: "fetch" },
      };
    },
    async fetchExtras(q): Promise<SourceResult<LiqExtras>> {
      const reply = await ask(q);
      const x = reply.extras;
      if (x !== null && (x.accountRatio !== null || x.openInterestUsd !== null)) return { kind: "ok", value: x };
      return reply.heat === null ? miss(reply) : { kind: "none", reason: "CoinGlass sent no figures beside its map" };
    },
  };
}
