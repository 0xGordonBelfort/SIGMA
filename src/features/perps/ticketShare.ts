// The order ticket's size as a share of what is available to trade: what the
// slider under the Size field and its percent box show, and what either
// writes back into that field (PerpsTicket.tsx). Pure, so the self-check runs
// it (ticketShare.check.ts).
// It is arithmetic on two numbers the ticket already shows — the size typed
// and the Available balance in the header strip — and has nothing to do with
// leverage: 25% of an Available of $400 is a size of $100, at any multiple.
// It decides nothing about an order: it only fills the Size field, and the
// number in that field is the one that is sent.

/** The size as a percent of what is available: 0 with no size, above 100
 *  for a size larger than the balance. Null when nothing is available. */
export function shareOfAvailable(sizeUsd: number | null, available: number): number | null {
  if (!Number.isFinite(available) || !(available > 0)) return null;
  if (sizeUsd == null || !Number.isFinite(sizeUsd) || !(sizeUsd > 0)) return 0;
  return (sizeUsd / available) * 100;
}

/** The text the Size field is given for a share of what is available: the
 *  size to the cent, as plain decimals ("103.39", "50"); "" for a share that
 *  comes to nothing. The share is held to 0 … 100. */
export function sizeForShare(pct: number, available: number): string {
  if (!Number.isFinite(pct) || !Number.isFinite(available) || !(available > 0)) return "";
  const held = Math.min(100, Math.max(0, pct));
  const size = Math.round(available * held) / 100;
  return size > 0 ? String(size) : "";
}
