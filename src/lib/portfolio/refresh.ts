"use client";

// notifyPortfolioChanged — "something the portfolio shows just changed".
//
// The portfolio reads its token holdings once per mount (PortfolioView's
// load effect). A buy made elsewhere — a stock row on the Trenches board, a
// DEX row — therefore never reached a /portfolio page that was already open,
// and invalidatePositions()/invalidateLedgerBalance() only clear caches: they
// notify no mounted reader. This is the notification, answered by the
// portfolio exactly like its own Refresh button.
//
// ── TWO TRANSPORTS, BECAUSE THE BUY AND THE PAGE ARE RARELY IN ONE TAB ──
// The buy surfaces (feed Trenches board, Terminal DEX) and /portfolio are
// different routes, so the page that needs telling is usually ANOTHER tab.
// A window Event reaches only this document; a BroadcastChannel reaches every
// other same-origin tab (it does not echo to the sender). Both are sent.
//
// Fire it AFTER the trade is confirmed on chain, not at submit — a refresh
// before the fill reads the wallet as it was and re-renders the old figure.

export const PORTFOLIO_CHANGED_EVENT = "sigma:portfolio-changed";
const CHANNEL = "sigma:portfolio";

export function notifyPortfolioChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(PORTFOLIO_CHANGED_EVENT));
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage("changed");
    ch.close();
  } catch {
    // No BroadcastChannel (very old browser): the same-tab event still went.
  }
}

/** Subscribe to portfolio-changed from THIS tab and every other one.
 *  Returns the unsubscribe. */
export function onPortfolioChanged(handler: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(PORTFOLIO_CHANGED_EVENT, handler);
  let ch: BroadcastChannel | null = null;
  try {
    ch = new BroadcastChannel(CHANNEL);
    ch.onmessage = () => handler();
  } catch {
    ch = null;
  }
  return () => {
    window.removeEventListener(PORTFOLIO_CHANGED_EVENT, handler);
    ch?.close();
  };
}
