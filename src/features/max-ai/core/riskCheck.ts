// Pre-trade check — seven strict questions asked of the USER'S OWN ticket
// before they confirm it. It is a risk check on a trade the user wrote, not a
// trade call: it never proposes a side, a price or a size. Six checks are
// hard: any one failing returns NO TRADE with the single biggest reason. One
// — size risk — is SOFT: it flags a high-risk ticket and never blocks it.
import type { Bar } from "../types";
import { ema, last as lastValue } from "./indicators";

export interface TradeDraft {
  side: "buy" | "sell";
  type: "limit" | "market";
  price: number | null;
  /** Order size in USD (notional). */
  size: number | null;
  stop: number | null;
  target: number | null;
}

export type EventImpact = "major" | "minor";

export interface MarketEvent {
  label: string;
  /** Hours from now; may be fractional. */
  inHours: number;
  /** major = a market-wide macro decision. Today the only tracked source is
   *  the Fed's calendar, so only an FOMC decision arrives as major. minor =
   *  everything else (a press conference, minutes, an earnings call). */
  impact: EventImpact;
}

export interface BookSnapshot {
  bid: number;
  ask: number;
  /** USD resting on the side this order would take, within
   *  DEPTH_WINDOW_PCT of the touch. */
  depthUsd: number;
}

export interface CheckContext {
  bars: Bar[];
  /** Scheduled events for this market. null = no source, so the news check
   *  is reported as not checked. */
  events: MarketEvent[] | null;
  /** Account equity in USD. null = unknown, so size risk is not checked. */
  equity: number | null;
  /** Top of book for this market. null = no source, so liquidity and spread
   *  are not checked. */
  book: BookSnapshot | null;
}

export interface CheckItem {
  key: string;
  label: string;
  /** null = not checked: there is no data source for it on this surface. An
   *  unchecked item never fails the ticket and never earns its weight. */
  pass: boolean | null;
  /** A soft check warns and never returns NO TRADE. */
  soft?: boolean;
  detail: string;
  /** Share of the passed weight this check carries. The seven sum to 100. */
  weight: number;
}

export interface CheckResult {
  verdict: "PASS" | "NO TRADE";
  reason: string;
  items: CheckItem[];
  /** Soft checks that did not pass. Shown as a disclaimer; the ticket can
   *  still be placed. */
  warnings: CheckItem[];
  /** PASSED WEIGHT, 0–100: the weights of the checks that passed, added up.
   *  It measures how complete the ticket's risk plan is. It is not a win
   *  probability and not a historical hit rate. */
  passedWeight: number;
  /** Reward-to-risk of the ticket, or null without a valid stop and target. */
  ratio: number | null;
  checked: number;
  /** The prices the checks were run on, so a chart can draw the same ones. */
  levels: {
    entry: number | null;
    stop: number | null;
    target: number | null;
    /** The two EMAs the trend check compares, at the latest candle. */
    ema21: number | null;
    ema50: number | null;
  };
}

/** How much each check protects the trade. Sums to 100. */
export const CHECK_WEIGHTS = {
  stop: 20,
  ratio: 20,
  wrong: 15,
  trend: 15,
  news: 10,
  liquidity: 10,
  size: 10,
} as const;

/** Trend: the fast and slow EMA periods whose crossover defines it. */
export const TREND_FAST = 21;
export const TREND_SLOW = 50;
/** Size risk: warn when a stopped-out ticket would lose more than this share
 *  of account equity. A warning, never a block. */
export const RISK_WARN_PCT = 2;
/** Liquidity: fail when the bid/ask spread is wider than this. */
export const SPREAD_MAX_PCT = 0.2;
/** Liquidity: the slice of the book counted as "near the price". */
export const DEPTH_WINDOW_PCT = 0.5;
/** Liquidity: fail when the order is more than this share of that slice. */
export const DEPTH_SHARE_MAX_PCT = 25;
/** News: how far ahead a scheduled event counts. */
export const NEWS_WINDOW_HOURS = 24;

/** How the verdict READS on screen. It states what the checks found and
 *  nothing more: the founder removed every good-or-bad-trade wording
 *  (2026-11-21), so these must never judge the trade itself. The code keeps
 *  "PASS" / "NO TRADE" as the value. The basis line always travels with it:
 *  the seven checks grade the ticket's risk plan, they do not say whether the
 *  trade will work. */
export const VERDICT_LABEL: Record<CheckResult["verdict"], string> = {
  PASS: "All checks passed",
  "NO TRADE": "A check failed",
};
export const verdictLabel = (v: CheckResult["verdict"]) => VERDICT_LABEL[v];
export const VERDICT_BASIS = "By the seven risk checks. Not a prediction.";
/** The basis line for one result: it says "seven" only when all seven ran. */
export const verdictBasis = (r: Pick<CheckResult, "checked" | "items">) =>
  r.checked >= r.items.length
    ? VERDICT_BASIS
    : `By the ${r.checked} of ${r.items.length} risk checks that could be run. Not a prediction.`;

export const PASSED_WEIGHT_DEFINITION =
  "Share of the seven checks passed, weighted by how much each one protects the trade. Not a win probability.";

// Biggest-reason order when several hard checks fail.
const SEVERITY = ["stop", "ratio", "wrong", "trend", "liquidity", "news"];

const inHoursText = (h: number) => (h < 1 ? "in under 1h" : `in ${Math.round(h)}h`);
const pct = (n: number) => `${n >= 10 ? n.toFixed(0) : n.toFixed(1)}%`;

export function runPreTradeCheck(draft: TradeDraft, ctx: CheckContext): CheckResult {
  const { bars } = ctx;
  const long = draft.side === "buy";
  const last = bars[bars.length - 1]?.close ?? null;
  const entry = draft.type === "market" ? last : draft.price;

  // 1. With or against the trend — the 21 EMA against the 50 EMA. The trend
  // is up while the fast average is above the slow one and down while it is
  // below; the crossover is where it flips.
  const closes = bars.map((b) => b.close);
  const ema21 = lastValue(ema(closes, TREND_FAST));
  const ema50 = lastValue(ema(closes, TREND_SLOW));
  // Two averages within a millionth of each other are level, not a trend —
  // a dead-flat market must not read as an uptrend.
  const level =
    ema21 != null && ema50 != null && Math.abs(ema21 - ema50) <= Math.abs(ema50) * 1e-6;
  const trendKnown = ema21 != null && ema50 != null && !level;
  const up = trendKnown && ema21! > ema50!;
  const withTrend = long === up;

  // 2. Where I would be wrong — the stop is on the losing side of the entry.
  const stopSet = draft.stop != null && draft.stop > 0;
  const wrongSide =
    stopSet && entry != null && (long ? draft.stop! < entry : draft.stop! > entry);

  // 4. At least 2:1.
  const risk = wrongSide && entry != null ? Math.abs(entry - draft.stop!) : null;
  const reward =
    draft.target != null && entry != null
      ? (draft.target - entry) * (long ? 1 : -1)
      : null;
  const ratio = risk && reward != null && reward > 0 ? reward / risk : null;

  // 5. Size risk (soft) — what a stop-out costs, as a share of the account.
  const riskUsd =
    risk != null && entry != null && entry > 0 && draft.size != null
      ? (draft.size * risk) / entry
      : null;
  const riskPct =
    riskUsd != null && ctx.equity != null && ctx.equity > 0
      ? (riskUsd / ctx.equity) * 100
      : null;

  // 6. Liquidity and spread — a wide spread or a thin book near the price.
  const book = ctx.book && ctx.book.bid > 0 && ctx.book.ask > 0 ? ctx.book : null;
  const spreadPct = book ? ((book.ask - book.bid) / ((book.ask + book.bid) / 2)) * 100 : null;
  const depthShare =
    book && draft.size != null ? (draft.size / Math.max(book.depthUsd, 1e-9)) * 100 : null;
  const wideSpread = spreadPct != null && spreadPct > SPREAD_MAX_PCT;
  const thinBook = depthShare != null && depthShare > DEPTH_SHARE_MAX_PCT;

  // 7. News — only a MAJOR event inside the window fails the ticket. A minor
  // one is named in the detail and does not.
  const soon = (ctx.events ?? [])
    .filter((e) => e.inHours <= NEWS_WINDOW_HOURS)
    .sort((a, b) => a.inHours - b.inHours);
  const major = soon.find((e) => e.impact === "major");
  const minor = soon.find((e) => e.impact === "minor");

  const items: CheckItem[] = (
    [
      {
        key: "trend",
        label: "With the trend",
        pass: trendKnown ? withTrend : null,
        detail: level
          ? `Not checked — the ${TREND_FAST} and ${TREND_SLOW} EMA are level, so there is no trend to compare.`
          : !trendKnown
          ? `Not checked — needs ${TREND_SLOW} candles.`
          : withTrend
            ? `The ${TREND_FAST} EMA is ${up ? "above" : "below"} the ${TREND_SLOW} EMA.`
            : // The ticket's sides are Long and Short on every surface.
              `A ${long ? "long" : "short"} goes against the trend: the ${TREND_FAST} EMA is ${up ? "above" : "below"} the ${TREND_SLOW} EMA.`,
      },
      {
        key: "wrong",
        label: "Where I would be wrong",
        pass: !!wrongSide,
        detail: wrongSide
          ? "The stop marks where the idea fails."
          : stopSet
            ? "The Stop Loss is on the wrong side of the entry."
            : "No invalidation point set.",
      },
      {
        key: "stop",
        label: "Stop Loss",
        pass: stopSet,
        detail: stopSet ? "Stop Loss set." : "No Stop Loss set.",
      },
      {
        key: "ratio",
        label: "At least 2:1",
        pass: ratio != null && ratio >= 2,
        detail:
          ratio == null
            ? reward != null && reward <= 0 && risk != null
              ? "The Take Profit is on the wrong side of the entry."
              : stopSet && !wrongSide
                ? "Cannot be measured: the Stop Loss is on the wrong side of the entry."
                : "Needs a Stop Loss and a Take Profit to measure."
            : `Reward to risk is ${ratio.toFixed(1)}:1.`,
      },
      {
        key: "size",
        label: "Size risk",
        soft: true,
        pass: riskPct == null ? null : riskPct <= RISK_WARN_PCT,
        detail:
          riskPct == null
            ? ctx.equity == null
              ? "Not checked — account balance unknown."
              : ctx.equity <= 0
                ? "Not checked — the account balance is zero."
                : "Not checked — needs a size and a Stop Loss to measure."
            : riskPct <= RISK_WARN_PCT
              ? `A stop-out costs ${pct(riskPct)} of your account.`
              : `High risk: a stop-out costs ${pct(riskPct)} of your account, above ${RISK_WARN_PCT}%.`,
      },
      {
        key: "liquidity",
        label: "Liquidity and spread",
        pass: book == null ? null : !wideSpread && !thinBook,
        detail:
          book == null
            ? "Not checked — no order book for this market."
            : wideSpread
              ? `Thin market: the spread is ${spreadPct!.toFixed(2)}%, above ${SPREAD_MAX_PCT}%.`
              : thinBook
                ? `Thin market: your size is ${pct(depthShare!)} of the orders near the price.`
                : `Spread is ${spreadPct!.toFixed(2)}% and the book covers your size.`,
      },
      {
        key: "news",
        // Named for what is actually tracked. The only scheduled events with
        // a verified source are the Fed's; a green tick must not imply that
        // CPI, jobs data or any other news was looked at.
        label: `No Fed decision in ${NEWS_WINDOW_HOURS}h`,
        pass: ctx.events == null ? null : !major,
        detail:
          ctx.events == null
            ? "Not checked — the events feed is not connected."
            : major
              ? `Major event: ${major.label} ${inHoursText(major.inHours)}.`
              : minor
                ? `No Fed decision. Minor: ${minor.label} ${inHoursText(minor.inHours)}. CPI, jobs data and other news are not tracked.`
                : `No Fed decision in the next ${NEWS_WINDOW_HOURS} hours. CPI, jobs data and other news are not tracked.`,
      },
    ] as Omit<CheckItem, "weight">[]
  ).map((i) => ({ ...i, weight: CHECK_WEIGHTS[i.key as keyof typeof CHECK_WEIGHTS] }));

  const failed = items
    .filter((i) => i.pass === false && !i.soft)
    .sort((a, b) => SEVERITY.indexOf(a.key) - SEVERITY.indexOf(b.key));
  const warnings = items.filter((i) => i.pass === false && i.soft);
  const checked = items.filter((i) => i.pass != null).length;
  return {
    verdict: failed.length ? "NO TRADE" : "PASS",
    reason:
      failed[0]?.detail ??
      (warnings.length
        ? "No check failed. One high-risk warning."
        : checked === items.length
          ? "All seven checks passed."
          : `All ${checked} checks that could be run passed.`),
    items,
    warnings,
    passedWeight: items.reduce((sum, i) => sum + (i.pass ? i.weight : 0), 0),
    ratio,
    checked,
    levels: {
      entry,
      stop: stopSet ? draft.stop : null,
      target: draft.target != null && draft.target > 0 ? draft.target : null,
      ema21,
      ema50,
    },
  };
}
