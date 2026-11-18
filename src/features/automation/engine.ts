// The automation engine — a pure function. Given the rules, the latest market
// read and the caps, it decides which rules fire and what happens to each.
// It cannot place anything itself: placing is the venue adapter's job, and
// with no adapter wired the outcome is always a dry run.
import { KIND_LABEL } from "@/features/max-ai/copy";
import { fmtPrice } from "@/features/max-ai/format";
import type { Detection } from "@/features/max-ai/types";
import type { AutomationState, LogEntry, Rule } from "./types";
import { VENUES } from "./venues";

export interface MarketRead {
  /** Latest price per symbol, for price triggers. */
  prices: Record<string, number>;
  /** Detections on the chart being viewed, for pattern triggers. */
  detections?: { symbol: string; list: Detection[] };
}

const DAY = 86_400_000;

export const spentToday = (log: LogEntry[], now: number) =>
  log.filter((l) => l.outcome === "dry-run" && now - l.at < DAY).reduce((s, l) => s + l.sizeUsd, 0);

function triggered(rule: Rule, read: MarketRead): boolean {
  const t = rule.trigger;
  if (t.kind === "price") {
    const px = read.prices[rule.symbol];
    if (px == null) return false;
    return t.when === "at-or-below" ? px <= t.price : px >= t.price;
  }
  if (read.detections?.symbol !== rule.symbol) return false;
  return read.detections.list.some((d) => d.kind === t.pattern && d.confidence >= t.minConfidence);
}

export function describe(rule: Rule): string {
  const t = rule.trigger;
  const when =
    t.kind === "price"
      ? `price is ${t.when === "at-or-below" ? "at or below" : "at or above"} ${fmtPrice(t.price)}`
      : `${KIND_LABEL[t.pattern]} is detected at ${Math.round(t.minConfidence * 100)}% or more`;
  return `${rule.side === "buy" ? "Buy" : "Sell"} $${rule.sizeUsd} ${rule.symbol} at a ${fmtPrice(rule.limitPrice)} limit when ${when}`;
}

/** Returns the next state. Unchanged input → the same object back. */
export function evaluate(state: AutomationState, read: MarketRead, now: number): AutomationState {
  if (!state.optedIn || state.killed) return state;
  let rules = state.rules;
  let log = state.log;
  for (const rule of state.rules) {
    if (!rule.armed || !triggered(rule, read)) continue;
    const venue = VENUES[rule.assetClass];
    const overOrder = rule.sizeUsd > state.caps.perOrderUsd;
    const overDay = spentToday(log, now) + rule.sizeUsd > state.caps.dailyUsd;
    const entry: LogEntry = {
      id: `${rule.id}:${now}`,
      at: now,
      ruleId: rule.id,
      sizeUsd: rule.sizeUsd,
      outcome: overOrder || overDay ? "blocked" : "dry-run",
      text: overOrder
        ? `Blocked by the per-order cap: ${describe(rule)}.`
        : overDay
          ? `Blocked by the daily cap: ${describe(rule)}.`
          : `Dry run — would place on ${venue.venue} ${venue.network}: ${describe(rule)}. Nothing was sent.`,
    };
    log = [entry, ...log].slice(0, 50);
    rules = rules.map((r) => (r.id === rule.id ? { ...r, armed: false } : r));
  }
  return rules === state.rules ? state : { ...state, rules, log };
}
