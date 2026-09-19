// Alert condition formatting — ONE definition, shared by every surface that
// renders an alert's threshold.
//
// WHY THIS FILE EXISTS: the panel and the bell each formatted the condition
// themselves, and they drifted. AlertsPanel got it right ("Price ≥ $0.05",
// "24h change ≥ 10%"); AlertBellButton's armed-alert list printed a bare
// `{a.threshold}` with no unit at all, so "Price ≥ 0.05" and "24h change ≥ 10"
// rendered identically in form and a dollar threshold was indistinguishable
// from a percentage one.
//
// Two renderers of the same value is how that happens, so there is now one.
// The engine compares against USD columns (lib/alerts.ts:112-118 —
// lastPriceUsd / marketCapUsd), which is what makes "$" the correct unit for
// PRICE and MARKET_CAP rather than a cosmetic choice.

export type AlertMetricName = "PRICE" | "MARKET_CAP" | "CHANGE_24H";
export type AlertDirectionName = "ABOVE" | "BELOW";

export const ALERT_METRIC_LABEL: Record<AlertMetricName, string> = {
  PRICE: "Price",
  MARKET_CAP: "Market cap",
  CHANGE_24H: "24h change",
};

/** Thresholds are Decimal(20,12); printing all twelve places would make
 *  "$0.05" read as "$0.050000000000". */
export function trimAlertZeros(n: number): string {
  return String(Number(n.toFixed(12)));
}

/** "Price ≥ $0.05" / "24h change ≥ 10%" / "Market cap ≤ $3,000".
 *
 *  An unparseable threshold renders "—" rather than NaN — a threshold we
 *  cannot read is not a threshold we should imply is being watched. */
export function formatAlertCondition(a: {
  metric: AlertMetricName;
  direction: AlertDirectionName;
  threshold: unknown;
}): string {
  const arrow = a.direction === "ABOVE" ? "≥" : "≤";
  const label = ALERT_METRIC_LABEL[a.metric];
  const n = Number(a.threshold);
  if (!Number.isFinite(n)) return `${label} ${arrow} —`;
  const shown = trimAlertZeros(n);
  return a.metric === "CHANGE_24H"
    ? `${label} ${arrow} ${shown}%`
    : `${label} ${arrow} $${shown}`;
}
