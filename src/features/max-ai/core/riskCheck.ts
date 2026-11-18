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
  detections: Detection[];
  /** Scheduled events for this market, hours from now. MOCK in this pass. */
  events: { label: string; inHours: number }[];
  /** The user's recent closed trades on this market, newest first. MOCK. */
  recent: { side: "buy" | "sell"; pnl: number }[];
}

export interface CheckItem {
  key: string;
  label: string;
  pass: boolean;
  detail: string;
}

export interface CheckResult {
  verdict: "PASS" | "NO TRADE";
  reason: string;
  items: CheckItem[];
}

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
  const zones = detections.flatMap((d) => d.zones.filter((z) => z.role === "entry"));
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
  const news = ctx.events.find((e) => e.inHours <= 24);

  // 7. Revenge trade — the last two closed trades were losses on this side.
  const lastTwo = ctx.recent.slice(0, 2);
  const revenge =
    lastTwo.length === 2 && lastTwo.every((t) => t.side === draft.side && t.pnl < 0);

  const items: CheckItem[] = [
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
      pass: atLevel,
      detail: atLevel ? "Entry sits at a detected zone." : "Entry isn't at a detected level.",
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
      pass: !news,
      detail: news ? `${news.label} in ${news.inHours}h.` : "Nothing scheduled in the next 24 hours.",
    },
    {
      key: "revenge",
      label: "Not a revenge trade",
      pass: !revenge,
      detail: revenge
        ? `Your last two ${long ? "longs" : "shorts"} here closed at a loss.`
        : "No streak of recent losses on this side.",
    },
  ];

  const failed = items
    .filter((i) => !i.pass)
    .sort((a, b) => SEVERITY.indexOf(a.key) - SEVERITY.indexOf(b.key));
  return {
    verdict: failed.length ? "NO TRADE" : "PASS",
    reason: failed[0]?.detail ?? "All seven checks passed.",
    items,
  };
}
