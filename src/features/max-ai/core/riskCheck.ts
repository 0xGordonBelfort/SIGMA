// Pre-trade check — seven strict questions asked of the USER'S OWN ticket
// before they confirm it. It is a risk check on a trade the user wrote, not a
// trade call: it never proposes a side, a price or a size. Any failed check
// returns NO TRADE with the single biggest reason.
import type { Bar, Detection } from "../types";

export interface TradeDraft {
  side: "buy" | "sell";
  type: "limit" | "market";
  price: number | null;
  size: number | null;
  stop: number | null;
  target: number | null;
}

export interface CheckContext {
  bars: Bar[];
  /** null = no detection source on this surface, so "a clear level" is
   *  reported as not checked. */
  detections: Detection[] | null;
  /** Scheduled events for this market, hours from now. null = no source, so
   *  the news check is reported as not checked. */
  events: { label: string; inHours: number }[] | null;
  /** The user's recent closed trades on this market, newest first. null = no
   *  source, so the revenge-trade check is reported as not checked. */
  recent: { side: "buy" | "sell"; pnl: number }[] | null;
}

export interface CheckItem {
  key: string;
  label: string;
  /** null = not checked: there is no data source for it on this surface. An
   *  unchecked item never fails the ticket and never earns its weight. */
  pass: boolean | null;
  detail: string;
  /** Share of the confidence figure this check carries. The seven sum to 100. */
  weight: number;
}

export interface CheckResult {
  verdict: "PASS" | "NO TRADE";
  reason: string;
  items: CheckItem[];
  /** CONFIDENCE, 0–100: the weights of the checks that passed, added up.
   *  It measures how complete the ticket's risk plan is. It is not a win
   *  probability and not a historical hit rate. */
  confidence: number;
  /** Reward-to-risk of the ticket, or null without a valid stop and target. */
  ratio: number | null;
  checked: number;
}

/** How much each check protects the trade. Sums to 100. */
export const CHECK_WEIGHTS = {
  stop: 20,
  ratio: 20,
  wrong: 15,
  trend: 15,
  news: 10,
  revenge: 10,
  level: 10,
} as const;

export const CONFIDENCE_DEFINITION =
  "Share of the seven checks passed, weighted by how much each one protects the trade. Not a win probability.";

// Biggest-reason order when several checks fail.
const SEVERITY = ["stop", "ratio", "wrong", "trend", "news", "revenge", "level"];

export function runPreTradeCheck(draft: TradeDraft, ctx: CheckContext): CheckResult {
  const { bars, detections } = ctx;
  const long = draft.side === "buy";
  const last = bars[bars.length - 1]?.close ?? null;
  const entry = draft.type === "market" ? last : draft.price;

  // 1. With or against the trend — last close against the 50-candle average.
  const window = bars.slice(-50);
  const avg = window.reduce((s, b) => s + b.close, 0) / Math.max(1, window.length);
  const up = last != null && last >= avg;
  const withTrend = long === up;

  // 2. A clear level — the entry sits in (or within 0.3% of) a detected zone.
  const zones = (detections ?? []).flatMap((d) => d.zones.filter((z) => z.role === "entry"));
  const atLevel =
    entry != null && zones.some((z) => entry >= z.low * 0.997 && entry <= z.high * 1.003);

  // 3. Where I would be wrong — the stop is on the losing side of the entry.
  const stopSet = draft.stop != null && draft.stop > 0;
  const wrongSide =
    stopSet && entry != null && (long ? draft.stop! < entry : draft.stop! > entry);

  // 5. At least 2:1.
  const risk = wrongSide && entry != null ? Math.abs(entry - draft.stop!) : null;
  const reward =
    draft.target != null && entry != null
      ? (draft.target - entry) * (long ? 1 : -1)
      : null;
  const ratio = risk && reward != null && reward > 0 ? reward / risk : null;

  // 6. Major news in the next 24 hours.
  const news = ctx.events?.find((e) => e.inHours <= 24);

  // 7. Revenge trade — the last two closed trades were losses on this side.
  const lastTwo = ctx.recent?.slice(0, 2) ?? [];
  const revenge =
    lastTwo.length === 2 && lastTwo.every((t) => t.side === draft.side && t.pnl < 0);

  const items: CheckItem[] = (
    [
    {
      key: "trend",
      label: "With the trend",
      pass: withTrend,
      detail: withTrend
        ? `Price is ${up ? "above" : "below"} its 50-candle average.`
        : `A ${long ? "buy" : "sell"} goes against the 50-candle trend.`,
    },
    {
      key: "level",
      label: "A clear level",
      pass: detections == null ? null : atLevel,
      detail:
        detections == null
          ? "Not checked — detections are off on live markets."
          : atLevel
            ? "Entry sits at a detected zone."
            : "Entry isn't at a detected level.",
    },
    {
      key: "wrong",
      label: "Where I would be wrong",
      pass: !!wrongSide,
      detail: wrongSide
        ? "The stop marks where the idea fails."
        : stopSet
          ? "The stop is on the wrong side of the entry."
          : "No invalidation point set.",
    },
    {
      key: "stop",
      label: "Stop loss",
      pass: stopSet,
      detail: stopSet ? "Stop loss set." : "No stop loss set.",
    },
    {
      key: "ratio",
      label: "At least 2:1",
      pass: ratio != null && ratio >= 2,
      detail:
        ratio == null
          ? "Needs a stop and a target to measure."
          : `Reward to risk is ${ratio.toFixed(1)}:1.`,
    },
    {
      key: "news",
      label: "No major news in 24h",
      pass: ctx.events == null ? null : !news,
      detail:
        ctx.events == null
          ? "Not checked — no events feed yet."
          : news
            ? `${news.label} in ${news.inHours}h.`
            : "Nothing scheduled in the next 24 hours.",
    },
    {
      key: "revenge",
      label: "Not a revenge trade",
      pass: ctx.recent == null ? null : !revenge,
      detail:
        ctx.recent == null
          ? "Not checked — no trade history yet."
          : revenge
            ? `Your last two ${long ? "longs" : "shorts"} here closed at a loss.`
            : "No streak of recent losses on this side.",
    },
    ] as Omit<CheckItem, "weight">[]
  ).map((i) => ({ ...i, weight: CHECK_WEIGHTS[i.key as keyof typeof CHECK_WEIGHTS] }));

  const failed = items
    .filter((i) => i.pass === false)
    .sort((a, b) => SEVERITY.indexOf(a.key) - SEVERITY.indexOf(b.key));
  const checked = items.filter((i) => i.pass != null).length;
  return {
    verdict: failed.length ? "NO TRADE" : "PASS",
    reason:
      failed[0]?.detail ??
      (checked === items.length
        ? "All seven checks passed."
        : `All ${checked} checks that could be run passed.`),
    items,
    confidence: items.reduce((sum, i) => sum + (i.pass ? i.weight : 0), 0),
    ratio,
    checked,
  };
}
